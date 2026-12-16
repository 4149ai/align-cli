// Cleaning up (TYPES.md, section 3; CLIENT-STATE.md, section 7): after a read, this account's blobs
// that no longer count are deleted, so that what is kept for good does not grow with edits and
// removals. What no longer counts is shared's (`noLongerCounting`), the list the site reads too.
//
// - Only this account's own: the relay lets the board's owner delete another's blob only on the site,
//   signed in (`browser-only`, push U2), so the owner's site cleans up the rest.
// - Only while the store is whole: it has a cursor, so it has been whole since its last read of
//   everything; nothing in it failed to open; and no read since its last read of everything was handed
//   a blob the store did not admit (`notAdmitted`, which the store keeps), nor the read just made. A
//   blob from a newer client is held nowhere, and "I cannot see it" must never be taken for "it is
//   gone": deleting a removal brings its thing back.
// - Never an error for the agent: a deletion that fails is tried again after a later read.
import { noLongerCounting } from './shared/index.js';
import { deleteBlob, fewAtATime } from './relay.js';
/** Deletes what no longer counts of this account's, where the store is whole. Returns the ids deleted. */
export async function cleanUp(here, entries, members, { leftOut }) {
    const cursor = here.board.store.cursor();
    if (cursor === null || cursor.unopened.length > 0 || cursor.notAdmitted || leftOut > 0)
        return [];
    const ids = noLongerCounting(entries, members, here.member, { membersAsOf: null, anyone: false });
    if (ids.length === 0)
        return [];
    try {
        await fewAtATime(ids, (id) => deleteBlob(here.conn, id));
        return ids;
    }
    catch {
        return []; // tried again after a later read
    }
}
