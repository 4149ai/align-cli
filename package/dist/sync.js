// Reading what changed on a board, and holding it.
// One direction: the relay's pages come in, merge into the store, and the entries are
// opened from what is held, once a process each.
//
// - A read asks for what changed since the time the relay last gave, with the board's window, page
//   by page, following `more` and sending `next` back as `after` without looking inside.
// - It reads everything when the store holds nothing (or will not parse), and when the relay answers
//   `read-again`: the window changed, the place it asks from is older than a marker is kept, or the
//   window changed while it paged. What a read of everything brings replaces what is held. Never on a
//   clock.
// - A catch-up when nothing changed is one call, a file of a few lines read and written, and nothing
//   decrypted. The kinds' files are read only when an entry is wanted, or when something arrived for
//   that kind.
// - A blob the store does not admit (store.ts, `admit`) is left out of what is held and counted.
// - A caller with little time (a hook) may forbid a read of everything: it is answered from the store
//   and told that one is owed, so the next call with time makes it.
// - A home that cannot be written keeps what was read in this process's memory, and that is the reply.
// - Cleaning up is not here.
import { formEdition, BLOBS_ON_BOARD, BLOB_CHARS, LIMITS, RELAY_KINDS, merge, present } from './shared/index.js';
import { Refused, Unreachable, listPage, memberList, publishRecap } from './relay.js';
import { noteLatest } from './notices.js';
import { keepSettings } from './client-settings.js';
import { admit, relayNow, storeOf } from './store.js';
/** How old the member list may be before it is read again. */
const MEMBERS_FOR_MS = 5 * 60_000;
/** How many times a read of everything starts again when the window changes under it. */
const WHOLE_TRIES = 3;
/**
 * The most pages one read can take: a board at every limit (each kind at its most, each blob at its
 * largest, and as many markers again), cut at whichever of the page's two limits comes first. A relay
 * that says `more` past this is not one this client knows, and the read stops as unreachable.
 */
export const MOST_PAGES = (() => {
    const kinds = RELAY_KINDS;
    const blobs = kinds.reduce((sum, kind) => sum + BLOBS_ON_BOARD[kind].most, 0);
    const chars = kinds.reduce((sum, kind) => sum + BLOBS_ON_BOARD[kind].most * BLOB_CHARS[kind], 0);
    return Math.ceil((2 * blobs) / LIMITS.pageBlobs) + Math.ceil(chars / LIMITS.pageBytes) + 1;
})();
/** An age that is fresh: under `most`, and not negative, since a clock set back must not stop the client asking. */
const youngerThan = (since, most) => {
    const age = Date.now() - Date.parse(since);
    return age >= 0 && age < most;
};
const sameCursor = (a, b) => (a === null ? b === null : b !== null && a.epoch === b.epoch && a.here === b.here && a.since === b.since);
/** A board as this process holds it: the store on disk, and in memory what it read of it. */
export function boardOf({ home, conn, sealer }) {
    if (sealer.boardId !== conn.boardId)
        throw new Error('the sealer and the connection are for different boards');
    const store = storeOf(home, conn.boardId);
    /** Kinds read from disk or from the relay, in memory. Good while the store's cursor is `seen`. */
    const memory = new Map();
    /** What arrived and could not be written (this home cannot be written), held over what is read from disk while the disk's epoch stays. */
    const unwritten = new Map();
    let seen = null;
    /** The relay's time, worked out, when nothing on disk says it. */
    let lastNow = null;
    /** Forgets what is in memory when another process wrote the store since this one last looked. */
    function freshen() {
        const now = store.cursor();
        if (!sameCursor(now, seen) && !(now === null && memory.size > 0 && seen === null)) {
            memory.clear();
            if (now?.epoch !== seen?.epoch)
                unwritten.clear();
            seen = now;
        }
        return now;
    }
    async function pagesFrom(from, options) {
        const blobs = [];
        let page = await listPage(conn, from, options);
        let pages = 1;
        blobs.push(...page.blobs);
        while (page.more) {
            if (pages >= MOST_PAGES)
                throw new Unreachable(`Align at ${conn.relay} sent more pages than a board can fill, so the read was stopped.`);
            page = await listPage(conn, { after: page.next }, options);
            pages++;
            blobs.push(...page.blobs);
        }
        noteLatest(home, page.settings, conn.relay);
        keepSettings(home, page.settings);
        return { blobs, last: page, pages };
    }
    async function everything(options) {
        for (let tries = 1;; tries++) {
            try {
                return await pagesFrom({}, options);
            }
            catch (error) {
                if (!(error instanceof Refused && error.code === 'read-again') || tries === WHOLE_TRIES)
                    throw error;
            }
        }
    }
    /** The relay's time now, as near as this computer can tell; null when nothing was ever read. */
    function now() {
        const cursor = store.cursor();
        if (cursor !== null)
            return relayNow(cursor);
        return lastNow && new Date(Date.parse(lastNow.relay) + Math.max(0, Date.now() - lastNow.here)).toISOString();
    }
    /** The blobs of a kind held, markers included, what has expired taken out. Null when nothing is held: catch up first. */
    function held(kind, options = {}) {
        freshen();
        let kept = memory.get(kind);
        if (kept === undefined) {
            const read = store.kind(kind, options);
            if (read === null)
                return null;
            memory.set(kind, (kept = read));
        }
        const at = now();
        const extra = [...unwritten.values()].filter((blob) => blob.kind === kind);
        return at === null ? kept : merge(kept, extra, at);
    }
    let publishing = false;
    return {
        boardId: conn.boardId,
        store,
        /**
         * Asks the relay for what changed and merges it in. `ifOlderThanMs`: the relay is asked only when
         * the store was last read longer ago than that (a hook's minute). `deadline`: as a hook's, past
         * which no call runs and no lock is waited for. `noWhole`: a hook's, which has no time for a read of
         * everything; where one is needed, what the store holds is the answer and `wholeOwed` says so.
         * Throws what the relay throws: `Unreachable`, `WontSend`, or `Refused` in the relay's words.
         */
        async catchUp(options = {}) {
            const cursor = freshen();
            const quiet = (wholeOwed) => ({ asked: false, whole: false, pages: 0, arrived: [], leftOut: 0, wrote: false, wholeOwed, now: now() });
            if (cursor !== null && options.ifOlderThanMs !== undefined && youngerThan(cursor.here, options.ifOlderThanMs))
                return quiet(false);
            if (cursor === null && options.noWhole)
                return quiet(true);
            let read = null;
            if (cursor !== null) {
                try {
                    read = await pagesFrom({ since: cursor.since, window: cursor.window }, options);
                }
                catch (error) {
                    if (!(error instanceof Refused && error.code === 'read-again'))
                        throw error;
                    if (options.noWhole)
                        return { ...quiet(true), asked: true };
                }
            }
            const whole = read === null;
            if (read === null)
                read = await everything(options);
            const { last, pages } = read;
            const { blobs, leftOut } = admit(read.blobs);
            const at = last.now;
            lastNow = { relay: at, here: Date.now() };
            const applied = store.apply({
                whole, base: whole ? null : cursor.epoch, blobs, since: last.since, window: last.window, retentionDays: last.retentionDays, now: at, refused: leftOut,
            }, { deadline: options.deadline });
            const { wrote, cursor: after } = applied;
            // What this process holds now. A read of everything is all there is; a catch-up is merged into
            // what memory holds, if memory is still what the store was when this catch-up began.
            if (whole) {
                memory.clear();
                unwritten.clear();
                const all = merge(new Map(), blobs, at, true);
                for (const kind of RELAY_KINDS)
                    memory.set(kind, new Map([...all].filter(([, blob]) => blob.kind === kind)));
                seen = wrote ? after : null;
            }
            else if (wrote && sameCursor(seen, cursor)) {
                for (const [kind, kept] of memory)
                    memory.set(kind, merge(kept, blobs.filter((blob) => blob.kind === kind), at));
                seen = after;
            }
            else if (!wrote && sameCursor(store.cursor(), cursor)) {
                // Nothing could be written here: what arrived is held in memory, over the store, and is the reply.
                for (const blob of blobs) {
                    const before = unwritten.get(blob.id);
                    if (before === undefined || before.updatedAt <= blob.updatedAt)
                        unwritten.set(blob.id, blob);
                }
            }
            else {
                memory.clear();
                unwritten.clear();
                seen = store.cursor();
            }
            // Hooks stay on their short path. On ordinary sync, use the existing
            // cache once when due. Never delay the tool reply for publication.
            const end = last.recapDue;
            if (end && !publishing && !options.noWhole && !options.deadline && wrote && after && !after.notAdmitted && !leftOut) {
                publishing = true;
                const publish = async () => {
                    const deadline = Date.now() + 5000;
                    const snapshot = await this.entries(RELAY_KINDS, { deadline });
                    if (!snapshot || snapshot.leftOut)
                        return;
                    const list = await memberList(conn, { deadline });
                    if (list.window !== last.window || Date.now() >= deadline)
                        return;
                    const report = formEdition(conn.boardId, snapshot.entries, list.members, at, last.retentionDays, end);
                    if (report)
                        await publishRecap(conn, report.day, last.window, await sealer.sealReport(report), { deadline }, list.recapMail && list.recapDue === end ? report.email.summary : undefined);
                };
                void publish().catch(() => { }).finally(() => { publishing = false; });
            }
            return { asked: true, whole, pages, arrived: blobs, leftOut, wrote, wholeOwed: false, now: at };
        },
        now,
        held,
        /**
         * The entries of these kinds, opened (once a process each), checked and held to what the relay
         * says of each blob; and how many were left out because they did not open or did not pass. Null
         * when nothing is held. Those left out are noted in the store's `unopened`.
         */
        async entries(kinds = RELAY_KINDS, options = {}) {
            const entries = [];
            const failed = new Set();
            const opened = new Set();
            for (const kind of kinds) {
                const kept = held(kind, options);
                if (kept === null)
                    return null;
                for (const blob of present(kept)) {
                    const result = await sealer.open(blob);
                    if (result.ok) {
                        entries.push(result.value);
                        opened.add(blob.id);
                    }
                    else
                        failed.add(blob.id);
                }
            }
            const listed = new Set(store.cursor()?.unopened ?? []);
            if ([...failed].some((id) => !listed.has(id)) || [...opened].some((id) => listed.has(id)))
                store.noteUnopened(failed, opened, options);
            return { entries, leftOut: failed.size };
        },
        /**
         * The member list: as saved, unless there is none, it is five minutes old (or from a time ahead of
         * this computer's clock), or one of `writers` is not in it; then read from the relay and saved. When
         * the relay cannot be reached, or asks this account to wait, the list as saved, or null.
         */
        /** The member list: as held while it is young and names every writer given, else read again. `afresh`: read again whatever its age. */
        async members(options = {}) {
            const saved = store.members();
            const fresh = saved !== null && options.afresh !== true && youngerThan(saved.readAt, MEMBERS_FOR_MS)
                && (options.writers ?? []).every((uid) => saved.members.some((member) => member.uid === uid));
            if (fresh)
                return saved.members;
            try {
                const list = await memberList(conn, options);
                store.saveMembers(list.members);
                return list.members;
            }
            catch (error) {
                if (error instanceof Unreachable || (error instanceof Refused && error.code === 'too-many-calls'))
                    return saved?.members ?? null;
                throw error;
            }
        },
    };
}
