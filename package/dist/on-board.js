// A chat on the board: its `agent`
// entry, written when the chat starts, rewritten as "still here" at most once every five minutes by
// the time the chat's file says it last wrote it, from the after-step hook and from any Align call,
// never on a timer, and marked ended when the product says the chat closed. A chat nobody uses writes
// nothing after its first entry.
import { LIMITS, RELAY_KINDS, agentKey, boardOf, lineOf, oneLine } from './shared/index.js';
import { hereOnBoard, isHere } from './context.js';
import { Refused, Unreachable } from './relay.js';
import { chatsOf, handoffTarget, noteOpenWork, openWorkBoards, plainHandedTo } from './chat.js';
import { Busy } from './home.js';
import { isOpen, workState } from './work-state.js';
import { withWorkLock } from './work-lock.js';
import { joinWhere, withoutRecord } from './handoff.js';
import { copyKey, copyOfWork, handCopies, stillOn } from './git-facts.js';
import { put } from './write.js';
import { wakeAllowed } from './product.js';
/** How often "still here" is written at most. */
export const STILL_HERE_MS = 5 * 60_000;
/** A member's name as the entry keeps it, for when they have left: the member list's, else their email, else "A member". */
export function nameIn(members, uid) {
    const listed = members?.find((each) => each.uid === uid);
    return oneLine(listed?.name ?? listed?.email ?? '').slice(0, LIMITS.memberName) || 'A member';
}
/** Who this chat writes as. `held`: the member list as this computer holds it, whatever its age, so that a call with little time (the session-end hook's) makes no other call. */
export async function authorFor(here, chat, { held = false, ...options } = {}) {
    const members = held ? here.board.store.members()?.members ?? null : await here.board.members({ ...options, writers: [here.member] });
    const line = await lineFor(here, chat);
    return { member: here.member, name: nameIn(members, here.member), agent: { client: here.product.id, session: chat, ...(line === chat ? {} : { line }) } };
}
/**
 * The first chat this one carries on from: the chat files' `after` followed back on this computer, and
 * where a predecessor's file is gone, that predecessor's line as its own entries on the board say it;
 * the chat itself where it carries on from none. Every entry it writes says so (`AgentRef.line`), so
 * readers keep the line after the `agent` entries that said `after` are gone.
 */
async function lineFor(here, chat) {
    const chats = chatsOf(here.home, here.sealer);
    const seen = new Set([chat]);
    let at = chat;
    for (;;) {
        const file = await chats.read(at);
        if (file === null && at !== chat)
            return (await boardLineOf(here, at)) ?? at;
        const next = file?.after ?? null;
        if (next === null || seen.has(next))
            return at;
        seen.add(next);
        at = next;
    }
}
/** A chat's line as the board reads it from its own entries, by session; null where the board holds nothing of it. */
async function boardLineOf(here, session) {
    const got = await here.board.entries(RELAY_KINDS);
    if (got === null)
        return null;
    const board = boardOf(got.entries, [], here.board.now() ?? new Date().toISOString());
    const key = agentKey(here.member, session);
    if (!board.agents.some((each) => each.key === key))
        return null;
    return JSON.parse(lineOf(board, key))[1];
}
/** The chat's `agent` entry as held, opened; null where there is none, or the store holds nothing yet. */
export async function heldAgent(here, chat, options = {}) {
    const blob = here.board.held('agent', options)?.get(await here.sealer.agentId(here.member, chat));
    if (blob === undefined || blob.gone)
        return null;
    const opened = await here.sealer.open(blob);
    return opened.ok && opened.value.t === 'agent' ? opened.value : null;
}
/**
 * How long ago an entry was written, as near as this computer can tell: by its own clock since the
 * write, where the chat's file says when that was, and by the relay's time as the store says it now.
 * The larger counts, so that a relay clock moved on is seen; a time this computer's clock went back
 * past counts as due.
 */
function ageOf(here, written) {
    const sinceHere = written.here === null ? null : Date.now() - Date.parse(written.here);
    if (sinceHere !== null && !(sinceHere >= 0))
        return Infinity;
    const relay = here.board.now();
    const byRelay = relay === null ? null : Date.parse(relay) - Date.parse(written.at);
    const age = Math.max(sinceHere ?? -Infinity, byRelay ?? -Infinity);
    return Number.isNaN(age) || age === -Infinity ? Infinity : age;
}
/**
 * Puts the chat on the board, or says it is still here. Writes its `agent` entry when there is none,
 * when what it says changes (the model, the chat it carries on from, ended, whether it may be woken), or when it was last
 * written five minutes ago or more. What was last written is what the chat's file says this chat
 * wrote, and only where it says nothing, the entry the store holds: so a store with no cursor, or a
 * kind file that will not parse, costs no extra write, and the kinds' files are not opened. Returns
 * the entry written, or null when nothing was due. `membersHeld`: the session end's, which names the
 * author from the member list held, whatever its age.
 */
export async function keepOnBoard(here, chat, { model = null, after = null, ended = false, membersHeld = false, ...options } = {}) {
    const chats = chatsOf(here.home, here.sealer);
    let before = (await chats.read(chat))?.agent ?? null;
    if (before === null) {
        const held = await heldAgent(here, chat, options);
        before = held === null ? null : { at: held.changed, here: null, model: held.model ?? null, after: held.after ?? null, ended: held.ended === true,
            wakeOffSince: held.wakeOff === true ? held.wakeOffSince ?? held.changed : null };
    }
    const wanted = {
        model: (model ?? before?.model ?? null)?.slice(0, LIMITS.model) || null,
        after: after ?? before?.after ?? null,
        // Said on the board, so that every computer passes this chat over for a routed question whose turn
        // for it had not begun by then (wokenNow): since the relay's time of the write that first said so.
        wakeOff: !wakeAllowed(here.home.root, here.product),
    };
    const wasOff = before?.wakeOffSince ?? null;
    const due = before === null || before.ended !== ended || before.model !== wanted.model || before.after !== wanted.after || (wasOff !== null) !== wanted.wakeOff || !(ageOf(here, before) < STILL_HERE_MS);
    if (!due || (before === null && ended))
        return null; // a chat never seen is not put on the board to say it ended
    const said = wanted.after === null || wanted.after === chat ? null : wanted.after;
    const entry = {
        t: 'agent',
        id: await here.sealer.agentId(here.member, chat),
        author: await authorFor(here, chat, { ...options, held: membersHeld }),
        ...(wanted.model === null ? {} : { model: wanted.model }),
        ...(said === null ? {} : { after: said }),
        ...(ended ? { ended: true } : {}),
        ...(!wanted.wakeOff ? {} : { wakeOff: true, ...(wasOff === null ? {} : { wakeOffSince: wasOff }) }),
    };
    const saved = (await put(here, entry, options));
    const wakeOffSince = !wanted.wakeOff ? null : wasOff ?? saved.changed;
    await chats.change(chat, here.product.id, (was) => ({ ...was, agent: { at: saved.changed, here: new Date().toISOString(), model: wanted.model, after: said, ended, wakeOffSince } }), options);
    return saved;
}
/** Said once, by the call or hook that took a plain id's calls over. */
export const HANDED_OVER = "This chat's earlier calls were filed by its process; they are this chat's now.";
/**
 * A plain id is a chat not yet named (chat.ts `chatOf`). The named chat its process was handed to
 * (`plainHandedTo`) takes it over whole, at its first call or hook: on this board and on every other
 * board the plain id holds work open on, so nothing is left under it. Returns what to say, once: that
 * it was handed, and what of the plain id's work could not be joined whole. Empty where nothing was handed.
 */
export async function takeOverPlain(here, chat, options = {}) {
    const plain = plainHandedTo(here.home, here.product, chat);
    // A restart changes the process id. The board-local record of a verified
    // transfer outlives the process index. Never override a conflicting mapping.
    const file = await chatsOf(here.home, here.sealer).read(chat);
    const prior = file?.product === here.product.id ? file.pendingSources ?? [] : [];
    const sources = new Set(prior.filter(id => (handoffTarget(here.home, here.product, id) ?? chat) === chat));
    if (plain !== null)
        sources.add(plain);
    if (!sources.size)
        return [];
    const said = [];
    let transferred = false;
    const collect = (result) => {
        if (result === null)
            return;
        if ('deferred' in result)
            said.push(result.deferred);
        else {
            transferred = true;
            said.push(...result);
        }
    };
    for (const id of sources)
        collect(await handOnBoard(here, id, chat, options));
    if (plain === null)
        return transferred ? [HANDED_OVER, ...said] : said;
    for (const board of Object.keys(openWorkBoards(here.home, here.product, plain))) {
        if (board === here.conn.boardId)
            continue;
        const there = await hereOnBoard({ home: here.home, product: here.product, board, deadline: options.deadline }).catch(() => null);
        if (there === null || !isHere(there))
            continue; // handed at a later call, when that board can be reached
        collect(await handOnBoard(there, plain, chat, options).catch((error) => (error instanceof Unreachable || error instanceof Refused ? null : Promise.reject(error))));
    }
    return transferred ? [HANDED_OVER, ...said] : said;
}
/**
 * Write the combined work before its redirects, then transfer the chat file
 * and complete the handoff last. On retry the target is already the chat's,
 * with the union of all paths and meetings. Only remaining sources need redirects.
 */
export async function handOnBoard(here, plain, chat, options) {
    const chats = chatsOf(here.home, here.sealer);
    if ((await chats.read(plain))?.handedTo !== undefined)
        return null;
    return withWorkLock(here, [chat, plain], async () => {
        const was = await chats.read(plain);
        if (was === null || was.product !== here.product.id || was.handedTo !== undefined)
            return null;
        // Read before anything is marked: a call that cannot reach the board hands it at a later one.
        await here.board.catchUp(options);
        const got = await here.board.entries(['work', 'agent', 'board'], options);
        if (got === null)
            throw new Busy('Could not read work for handoff');
        const works = got.entries.filter((entry) => entry.t === 'work' && entry.author.member === here.member);
        const by = (session) => works.filter((work) => work.author.agent?.session === session);
        const plainOpen = by(plain).filter(isOpen);
        const latest = (list) => [...list].sort((a, b) => b.changed.localeCompare(a.changed))[0];
        const namedOpen = by(chat).filter(isOpen);
        const own = latest(namedOpen);
        const target = own ?? latest(plainOpen);
        const sources = [...namedOpen, ...plainOpen].filter((work) => work !== target);
        const mine = await chats.read(chat);
        // Record the source before any relay writes. An interrupted redirect or a
        // capacity deferral must survive replacement of the host process.
        if (plainOpen.length && !mine?.pendingSources?.includes(plain)) {
            await chats.change(chat, here.product.id, now => ({ ...now, pendingSources: [...(now.pendingSources ?? []), plain] }), options);
        }
        const author = await authorFor(here, chat, options);
        const strip = ({ at: _at, changed: _changed, ...stored }) => stored;
        const carriedOn = (work, into) => ({
            ...strip(work), author, state: 'finished', finishedAt: new Date().toISOString(), joinedInto: into, summary: "Carried on in this chat's own work.",
            where: work.where.map((touch) => (touch.repository === undefined ? touch : { ...touch, repository: withoutRecord(touch.repository) })),
        });
        const said = [];
        const workId = target?.id ?? null;
        const copies = {};
        if (target !== undefined && (own === undefined || sources.length > 0)) {
            const kept = strip(target);
            const titled = (resource) => {
                const found = got.entries.find((entry) => entry.t === 'resource' && entry.id === resource);
                return found?.t === 'resource' ? JSON.stringify(found.title) : 'one repository';
            };
            const rootOf = (resource) => [chat, plain].flatMap((session) => [target, ...sources].map((work) => copyOfWork(here.home, here.product.id, session, copyKey(work.id, resource))))
                .find((root) => root !== null && stillOn(here.home, root, here.conn.boardId, resource)) ?? (resource === here.repo && here.at !== null ? here.at.root : null);
            let where = target.where;
            const earliest = new Map(where.map(touch => [touch.resource, target.at]));
            for (const work of [...sources].sort((a, b) => a.changed.localeCompare(b.changed))) {
                const joined = joinWhere(where, work.where, { earliest, at: work.at, rootOf, titled });
                // A permanent limit cannot be fixed by retrying the same input. Keep both records
                // open. The next call after checkout can adopt the other one intact.
                if ('blocked' in joined)
                    return {
                        deferred: "Work still separate on board " + here.conn.boardId + ": " + JSON.stringify(work.intent)
                            + " (" + joined.blocked + "). This checkout covers only " + JSON.stringify(target.intent)
                            + ". After check_out, run check_out with preview true in this chat to recover the remaining work.",
                    };
                where = joined.where;
            }
            // A failed ready cannot silently turn into a claim when a process acquires a name.
            // Keep valid claims. The agent can claim additional commits explicitly after joining.
            const joined = [target, ...sources];
            const state = workState(latest(joined)?.state === 'ready', where);
            if (state === 'working' && sources.length > 0 && where.some((touch) => touch.repository && !touch.repository.readySha)) {
                said.push('For a pull request, check in with state ready after committing the joined work.');
            }
            const meetings = [...joined.flatMap((work) => work.met ?? []), ...(mine?.met ?? []), ...was.met];
            const seen = new Set(joined.map((work) => work.id));
            const met = meetings.sort((a, b) => a.at.localeCompare(b.at)).filter(({ work }) => {
                if (seen.has(work))
                    return false;
                seen.add(work);
                return true;
            }).slice(0, LIMITS.met);
            // Save the new copy keys before the first relay write. After interruption a retry
            // might see only the target, with the original source ids already retired.
            for (const touch of where) {
                const root = touch.repository && rootOf(touch.resource);
                if (root)
                    copies[copyKey(target.id, touch.resource)] = root;
            }
            handCopies(here.home, here.product.id, plain, chat, copies);
            const { met: _old, ...body } = kept;
            await put(here, { ...body, author, state, where, ...(met.length ? { met } : {}) }, options);
            for (const work of sources)
                await put(here, carriedOn(work, target.id), options);
        }
        const { handedTo: _handed, ...file } = was;
        const takes = workId !== null ? was.work === workId : mine?.work == null;
        const next = await chats.change(chat, here.product.id, (now) => {
            const since = { ...was.since, ...now.since };
            if (workId !== null && was.work !== null && was.since[was.work] !== undefined) {
                since[workId] = Math.min(since[workId] ?? Infinity, was.since[was.work]);
            }
            const combined = takes
                ? { ...file, chat, product: now.product, model: now.model ?? was.model, heardAt: now.heardAt, endedAt: null, agent: now.agent,
                    listen: now.listen ?? null, turn: now.turn ?? null, idleListener: now.idleListener ?? null, owed: { rules: was.owed.rules || now.owed.rules, team: was.owed.team || now.owed.team } }
                : now;
            return { ...combined, pendingSources: (now.pendingSources ?? []).filter(id => id !== plain), work: workId, checkedIn: combined.checkedIn || workId !== null, after: now.after ?? plain, since };
        }, options);
        if (workId !== null)
            noteOpenWork(here.home, here.product, chat, here.conn.boardId, workId);
        await keepOnBoard(here, plain, { ...options, ended: true });
        await keepOnBoard(here, chat, { ...options, after: next.after });
        await chats.change(plain, here.product.id, (file) => ({ ...file, handedTo: chat }), options);
        noteOpenWork(here.home, here.product, plain, here.conn.boardId, null);
        return said;
    }, options.deadline);
}
