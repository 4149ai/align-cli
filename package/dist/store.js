// A board's blobs on this computer, as the relay gave them: ciphertext, never opened on disk
// (CLIENT-STATE.md, sections 5 and 7). Every chat on the computer shares one store a board, so a new
// chat starts from what is there and asks only for what changed.
//
//   store/{kind}.json     { blobs }      one file a kind, so a hook opens only what it needs
//   store/cursor.json     { epoch, since, window, retentionDays, now, here, read, newest, unopened, notAdmitted }
//   store/members.json    { readAt, members }   the member list as the relay gives it: account ids, names, levels
//                                               and email addresses, in the clear; account data the relay holds, no board content
//
// How two processes (two chats, a hook and a tool call) share it without losing a blob:
//
// - Every file is replaced whole (home.ts), and every write is made under the store's one lock, for
//   the file work only: what arrived from the relay is merged, under the lock, into what is on disk
//   at that moment, never into what this process read before it called the relay. So no write takes
//   back another's, and merging by id and the later `updatedAt` (`merge`, from shared) makes the order
//   of two catch-ups not matter.
// - A read of everything starts an `epoch`, a random id. A catch-up remembers the epoch it read from;
//   if a read of everything replaced the store meanwhile, the catch-up writes nothing (what it
//   carries may hold a copy of a blob that read found deleted, with its marker already past). Losing
//   that race costs a read again, never a wrong store.
// - The cursor is written last. A catch-up writes the kinds it changed and then the cursor, so a
//   reader that comes between holds more than its cursor says, which merges to nothing. A read of
//   everything removes the cursor first, so a write that stops halfway leaves no cursor, and the next
//   read is of everything.
// - Reading needs no lock, for the same two reasons.
// - What has expired is dropped by the relay's time: the cursor keeps the relay's `now` at the last
//   read and this computer's time then (`here`), and this computer's clock only measures how long ago
//   that was.
// - Nothing arrives on disk unchecked: every blob passes the check a blob read back passes (`admit`),
//   of one of the six kinds, before anything is written. One that does not (a newer `v`, a kind this
//   client does not know, a field missing) is left out and counted, never written: written, it would be
//   read back as broken, dropped, and read whole again, for good. A kind from the relay never names a
//   file unchecked.
// - A catch-up writes a kind's file only when something that arrived replaced or added to what was
//   held: the overlap of the last five minutes, already held, writes only the cursor.
// - A home that cannot be written (read-only, not this user's, full: a sandboxed shell's) is treated as
//   a lock not had: nothing is written, and what was read is still the reply.
import { join } from 'node:path';
import { RELAY_KINDS, merge, newId } from './shared/index.js';
import { BROKEN, Busy, MISSING, isUnwritable, readJson, where, withLock, writeJson } from './home.js';
const isText = (value) => typeof value === 'string';
function readCursor(value) {
    const c = value;
    if (typeof c !== 'object' || c === null)
        return null;
    const ok = isText(c.epoch) && isText(c.since) && Number.isSafeInteger(c.window) && (c.retentionDays === null || Number.isSafeInteger(c.retentionDays))
        && isText(c.now) && isText(c.here) && Array.isArray(c.unopened) && c.unopened.every(isText);
    // A cursor from before `read` and `newest` reads them as unknown.
    return ok ? { ...c, read: isText(c.read) ? c.read : null, newest: isText(c.newest) ? c.newest : null, notAdmitted: c.notAdmitted === true } : null;
}
/** A blob as a list hands it back, or null: a file that holds anything else is not trusted. */
function readBlob(value, kind) {
    const b = value;
    if (typeof b !== 'object' || b === null)
        return null;
    const ok = isText(b.id) && b.kind === kind && b.v === 1 && isText(b.ciphertext) && isText(b.writerUid) && (b.via === 'browser' || b.via === 'device')
        && typeof b.gone === 'boolean' && isText(b.createdAt) && isText(b.updatedAt) && (b.expiresAt === null || isText(b.expiresAt));
    return ok ? b : null;
}
/** The later of two of the relay's times, either of which may be unknown. */
const later = (a, b) => (a !== null && a > b ? a : b);
/** The relay's time now, worked out from the cursor: the relay's time then, and how long ago that was by this computer's clock. */
export const relayNow = (cursor, here = Date.now()) => new Date(Date.parse(cursor.now) + Math.max(0, here - Date.parse(cursor.here))).toISOString();
const KINDS = RELAY_KINDS;
const isKind = (kind) => typeof kind === 'string' && KINDS.includes(kind);
/**
 * What of a read may be written: each blob that passes the check a blob read back from disk passes,
 * and is of one of the six kinds. The rest is left out and counted (CLIENT-STATE.md, section 7: "left
 * out and counted, never an error").
 */
export function admit(blobs) {
    const kept = [];
    for (const each of blobs) {
        const kind = each?.kind;
        const blob = isKind(kind) ? readBlob(each, kind) : null;
        if (blob !== null)
            kept.push(blob);
    }
    return { blobs: kept, leftOut: blobs.length - kept.length };
}
/** Whether a copy differs from the one held, as the store keeps it. */
const differs = (a, b) => a === undefined || b === undefined || a.updatedAt !== b.updatedAt || a.gone !== b.gone || a.ciphertext !== b.ciphertext || a.expiresAt !== b.expiresAt;
export function storeOf(home, boardId) {
    const dir = where(home).store(boardId);
    const cursorPath = join(dir, 'cursor.json');
    const kindPath = (kind) => {
        if (!isKind(kind))
            throw new Error('not a kind the store keeps');
        return join(dir, `${kind}.json`);
    };
    const membersPath = join(dir, 'members.json');
    const lockPath = join(dir, 'store');
    /** The cursor, or null: none, or one that does not parse, which is dropped and read again. */
    const cursor = () => readCursor(readJson(cursorPath));
    /** One kind as on disk, every copy and marker; null where the file is missing or does not parse. */
    function kindOnDisk(kind) {
        const value = readJson(kindPath(kind));
        if (value === MISSING || value === BROKEN)
            return null;
        const list = value?.blobs;
        if (!Array.isArray(list))
            return null;
        const held = new Map();
        for (const each of list) {
            const blob = readBlob(each, kind);
            if (blob === null)
                return null;
            held.set(blob.id, blob);
        }
        return held;
    }
    /**
     * `unopened` cut down to the ids still held and not deleted, whenever the cursor is written. The
     * kinds' files are read for it only while something is listed, which is seldom.
     */
    function stillHeld(ids, known) {
        if (ids.length === 0)
            return [];
        const present = new Set();
        for (const kind of RELAY_KINDS) {
            for (const blob of (known.get(kind) ?? kindOnDisk(kind) ?? new Map()).values())
                if (!blob.gone)
                    present.add(blob.id);
        }
        return [...new Set(ids)].filter((id) => present.has(id)).sort();
    }
    /** Runs file work under the store's lock. Busy, or a home that cannot be written, gives `fallback`. */
    function locked(work, fallback, options = {}) {
        try {
            return withLock(lockPath, work, options);
        }
        catch (error) {
            if (error instanceof Busy)
                return fallback(false);
            if (isUnwritable(error))
                return fallback(true);
            throw error;
        }
    }
    return {
        dir,
        cursor,
        /**
         * One kind as held, what has expired by the relay's time taken out. Null when the store is not
         * whole (no cursor, or a file that will not parse): the caller reads everything.
         */
        kind(kind, options = {}) {
            const at = cursor();
            if (at === null)
                return null;
            const held = kindOnDisk(kind);
            if (held !== null)
                return merge(held, [], relayNow(at));
            // A kind's file is missing or will not parse: the store is dropped, so the next read is of everything.
            locked((lock) => {
                if (cursor()?.epoch === at.epoch && kindOnDisk(kind) === null)
                    lock.remove(cursorPath);
            }, () => undefined, options);
            return null;
        },
        /**
         * Writes what a read brought, under the lock, into what is on disk now. Returns whether it wrote:
         * false when a read of everything replaced the store since this catch-up began, when the store on
         * disk is already from a later read of everything with the same window, when the lock could not be
         * had in time, or when this home cannot be written. Either way, what this process read is still
         * right for its own reply.
         */
        apply(arrived, options = {}) {
            const { blobs, leftOut } = admit(arrived.blobs);
            return locked((lock) => {
                const disk = cursor();
                const here = new Date().toISOString();
                const done = (wrote, written) => ({ wrote, cursor: written, leftOut, unwritable: false });
                if (!arrived.whole) {
                    if (disk === null || disk.epoch !== arrived.base || disk.window !== arrived.window)
                        return done(false, disk);
                    const byKind = new Map();
                    for (const blob of blobs)
                        byKind.set(blob.kind, [...(byKind.get(blob.kind) ?? []), blob]);
                    const known = new Map();
                    let took = false;
                    for (const [kind, came] of byKind) {
                        const held = kindOnDisk(kind);
                        if (held === null) {
                            lock.remove(cursorPath);
                            return done(false, null);
                        }
                        const merged = merge(held, came, arrived.now);
                        known.set(kind, merged);
                        // Written only if something that arrived replaced or added to what was held.
                        if (came.some((blob) => merged.has(blob.id) && differs(held.get(blob.id), merged.get(blob.id)))) {
                            lock.writeJson(kindPath(kind), { blobs: [...merged.values()] });
                            took = true;
                        }
                    }
                    const came = new Set(blobs.map(({ id }) => id));
                    const written = {
                        ...disk,
                        since: arrived.since > disk.since ? arrived.since : disk.since,
                        retentionDays: arrived.retentionDays,
                        now: arrived.now > disk.now ? arrived.now : disk.now,
                        here,
                        read: arrived.wrote ? disk.read : later(disk.read, arrived.now),
                        newest: took ? later(disk.newest, arrived.now) : disk.newest,
                        unopened: stillHeld(disk.unopened.filter((id) => !came.has(id)), known), // a new copy is tried again
                        notAdmitted: disk.notAdmitted || leftOut + (arrived.refused ?? 0) > 0,
                    };
                    lock.writeJson(cursorPath, written);
                    return done(true, written);
                }
                // A read of everything. One that began before a later one already written is not needed.
                if (disk !== null && disk.window === arrived.window && disk.since >= arrived.since)
                    return done(false, disk);
                lock.remove(cursorPath);
                const all = merge(new Map(), blobs, arrived.now, true);
                for (const kind of RELAY_KINDS)
                    lock.writeJson(kindPath(kind), { blobs: [...all.values()].filter((blob) => blob.kind === kind) });
                const written = { epoch: newId(), since: arrived.since, window: arrived.window, retentionDays: arrived.retentionDays, now: arrived.now, here, read: arrived.now, newest: arrived.now, unopened: [], notAdmitted: leftOut + (arrived.refused ?? 0) > 0 };
                lock.writeJson(cursorPath, written);
                return done(true, written);
            }, (unwritable) => ({ wrote: false, cursor: cursor(), leftOut, unwritable }), options);
        },
        /** Notes the blobs this process could not open, and those it now could, in the cursor: only ids still held. */
        noteUnopened(failed, opened, options = {}) {
            locked((lock) => {
                const disk = cursor();
                if (disk === null)
                    return;
                const unopened = stillHeld([...disk.unopened.filter((id) => !opened.has(id)), ...failed], new Map());
                if (unopened.join() !== disk.unopened.join())
                    lock.writeJson(cursorPath, { ...disk, unopened });
            }, () => undefined, options);
        },
        /** The member list as last read, or null. */
        members() {
            const value = readJson(membersPath);
            if (typeof value !== 'object' || value === null || !isText(value.readAt) || !Array.isArray(value.members))
                return null;
            return value;
        },
        /** Saves the member list; a home that cannot be written keeps none, and the list is still the reply. */
        saveMembers(members) {
            try {
                writeJson(membersPath, { readAt: new Date().toISOString(), members });
            }
            catch (error) {
                if (!isUnwritable(error))
                    throw error;
            }
        },
    };
}
