// An entry into what the relay stores, and a blob back into an entry, through the encryption of
// crypto.ts as it is.
import { decryptText, encryptText } from './crypto.js';
import { BLOB_CHARS } from './limits.js';
import { read } from './read.js';
import { kindOf, validate } from './validate.js';
/** Throws if the entry is not valid or is larger than its kind's blob (`BLOB_CHARS`). Its id is the blob's id. */
export async function sealEntry(key, boardId, entry) {
    const checked = validate(entry);
    if (!checked.ok)
        throw new Error(`not a valid entry: ${checked.error}`);
    const kind = kindOf(entry);
    return encryptText(key, { boardId, blobId: entry.id, kind }, JSON.stringify(checked.value), BLOB_CHARS[kind]);
}
/** Opens one blob. A blob that fails any check is left out by the caller and counted, never thrown. */
export async function openBlob(key, boardId, blob) {
    if (blob.gone)
        return { ok: false, error: 'a deleted blob holds no entry' };
    let value;
    try {
        value = JSON.parse(await decryptText(key, { boardId, blobId: blob.id, kind: blob.kind }, blob.ciphertext));
    }
    catch {
        return { ok: false, error: 'it does not decrypt' };
    }
    return read(value, blob);
}
