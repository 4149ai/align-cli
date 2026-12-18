// Writing one entry: sealed by seal.ts, sent by relay.ts, and the relay's
// answer, the blob as stored, merged into the store at once (rule 1: a write's own result is merged
// in), so that the next read in any process holds it without waiting for a catch-up. The time the
// store asks from next is not moved: a write is not a read.
import { isBoardName } from './shared/index.js';
import { putBlob } from './relay.js';
/** Writes the entry and returns it as every reader holds it, with the relay's times. Throws what the relay throws. */
export async function put(here, entry, options = {}) {
    const sealed = await here.sealer.seal(entry);
    if (entry.t === 'board-name' && isBoardName(entry.text))
        sealed.boardName = entry.text;
    const blob = await putBlob(here.conn, entry.id, sealed, options);
    const cursor = here.board.store.cursor();
    if (cursor !== null) {
        here.board.store.apply({
            whole: false, wrote: true, base: cursor.epoch, blobs: [blob], since: cursor.since, window: cursor.window, retentionDays: cursor.retentionDays, now: blob.updatedAt,
        }, { deadline: options.deadline });
    }
    return { ...entry, at: blob.createdAt, changed: blob.updatedAt };
}
/** The entries held, with what this call wrote in place of the copies it replaced: a store that could not take a write still answers with it. */
export function withWritten(entries, written) {
    const ids = new Set(written.map((entry) => entry.id));
    return [...entries.filter((entry) => !ids.has(entry.id)), ...written];
}
