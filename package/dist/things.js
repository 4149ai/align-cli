// Changing and removing things (TYPES.md, section 3, "A thing that can be changed", "Removing"):
// what `rule`, `resource` and `map` share. A thing's first entry is never rewritten, by anyone, its
// writer included: a change is an `edit`, which carries only the words that can change, and a member
// has one edit of a thing at most and rewrites it. So a thing is its own blob and at most one more a
// member, however often it is changed. Removing is the deleting of its blob by its writer; anyone
// else who may writes a `removed`. The board's owner deletes someone else's blob only on the site
// (the relay's `browser-only`, push U2), so from a computer the owner, too, writes a `removed`.
import { boardOf, newId, ownEdit } from './shared/index.js';
import { deleteBlob } from './relay.js';
import { put, withWritten } from './write.js';
/** A member's edit of a thing, with the id of the one they already have, so that it is rewritten and not added to. */
export const editOf = (entries, author, of, words) => ({ t: 'edit', id: ownEdit(entries, author.member, of)?.id ?? newId(), author, of, ...words });
export const noChanges = () => ({ written: [], deleted: new Set() });
/** The board after a call's changes, as every reader will read it: no read again. */
export const boardAfter = (got, changes) => boardOf(withWritten(got.entries.filter((entry) => !changes.deleted.has(entry.id)), changes.written), got.members, got.board.now);
/**
 * Takes a place or a resource away: its blob deleted where this account wrote it; otherwise
 * a `removed`, once (a second from this account is not written). Says which it did.
 */
export async function removeThing(here, got, author, thing, what, changes) {
    if (thing.author.member === here.member) {
        await deleteBlob(here.conn, thing.id);
        changes.deleted.add(thing.id);
        return 'deleted';
    }
    if (got.entries.some((entry) => entry.t === 'removed' && entry.of === thing.id && entry.author.member === here.member))
        return 'already';
    changes.written.push(await put(here, { t: 'removed', id: newId(), author, of: thing.id, what }));
    return 'removed';
}
/** The words for a call that cannot reach the relay: nothing is queued. */
export const unreached = (tool, what) => ({
    text: `ALIGN COULD NOT BE REACHED\n${what} NOT SAVED: nothing is queued. Go on with your work, and call ${tool} again later.`,
    ok: false,
});
/** Two texts that say the same, but for spaces and line breaks. */
export const sameWords = (a, b) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
