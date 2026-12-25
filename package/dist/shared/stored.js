// What the relay stores of a board, checked before it is stored: the board's
// document, a blob, and what a client sends to write one. Only the relay calls these.
import { checkObject, count, matching, nullOr, oneOf, optional, required, text } from './check.js';
import { isBytes32 } from './ids.js';
import { RETENTION_DAYS, uid } from './accounts.js';
import { BLOBS_ON_BOARD, BLOB_CHARS, KEPT, LIMITS } from './limits.js';
import { ENTRY_VERSION, RELAY_KINDS } from './types.js';
/** The most characters one blob of a kind may hold, as base64url. */
export const blobChars = (kind) => BLOB_CHARS[kind];
/** How many blobs of a kind a board holds, and what happens then. */
export const blobsOfKind = (kind) => BLOBS_ON_BOARD[kind];
/** How long a kind is kept. */
export const keptFor = (kind) => KEPT[kind];
/** Only the name is readable. Screen out pasted keys and join URLs before transport. */
export const isBoardName = (value) => typeof value === 'string' && !!value.trim() && value.length <= LIMITS.boardName &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]|[A-Za-z0-9_-]{43,}|\/j\/\S*#/u.test(value);
const boardName = optional(matching(isBoardName, 'a board name without a private link or key'));
const time = (value) => {
    const toMillis = value?.toMillis;
    if (typeof toMillis !== 'function')
        return 'must be a stored time';
    return Number.isFinite(toMillis.call(value)) ? null : 'must be a stored time';
};
const kind = oneOf(...RELAY_KINDS);
/** base64url long enough to hold a nonce and a tag. Its size is checked against its kind's, below. */
const sealed = (value) => {
    if (typeof value !== 'string')
        return 'must be text';
    const wellFormed = /^[A-Za-z0-9_-]+$/.test(value) && value.length % 4 !== 1;
    return wellFormed && value.length >= 38 ? null : 'must be an encrypted entry as base64url';
};
/** Why this ciphertext may not be stored under this kind, or null. A marker's is empty, and only a marker's. */
function ciphertextOf(blob) {
    if (blob.gone)
        return blob.ciphertext === '' ? null : 'ciphertext must be empty once the blob is gone';
    const most = blobChars(blob.kind);
    if (blob.ciphertext.length > most)
        return `ciphertext must be at most ${most} characters for kind ${blob.kind}`;
    return null;
}
export function validateBoardDoc(value) {
    return checkObject({
        boardName,
        ownerUid: required(nullOr(uid)),
        accessTokenHash: required(matching(isBytes32, '32 bytes as base64url')),
        retentionDays: required(oneOf(...RETENTION_DAYS)),
        window: required(count),
        recapThrough: optional(count),
        recapMailAt: optional(count),
        restamping: required(oneOf(true, false)),
        createdAt: required(time),
        lastActivityAt: required(time),
    }, value, 'refuse');
}
export function validateBlobDoc(value) {
    const checked = checkObject({
        kind: required(kind),
        v: required(oneOf(1, ENTRY_VERSION)),
        ciphertext: required((given) => (typeof given === 'string' ? null : 'must be text')),
        writerUid: required(uid),
        via: required(oneOf('browser', 'device')),
        gone: required(oneOf(true, false)),
        createdAt: required(time),
        updatedAt: required(time),
        expiresAt: required(nullOr(time)),
    }, value, 'refuse');
    if (!checked.ok)
        return checked;
    const blob = checked.value;
    const malformed = blob.gone ? null : sealed(blob.ciphertext);
    if (malformed)
        return { ok: false, error: `ciphertext ${malformed}` };
    const problem = ciphertextOf(blob);
    if (problem)
        return { ok: false, error: problem };
    if (blob.updatedAt.toMillis() < blob.createdAt.toMillis())
        return { ok: false, error: 'updatedAt must not be before createdAt' };
    return checked;
}
/**
 * What a client sends. `tooLarge` is set when the ciphertext is well formed but larger than its kind
 * allows, so that the relay can answer that in words of its own.
 */
export function validatePutBlob(value) {
    const checked = checkObject({ boardName, kind: required(kind), v: required((v) => v === ENTRY_VERSION ? null : 'requires a newer entry format. Update Align or refresh the page.'), ciphertext: required((given) => text(Number.MAX_SAFE_INTEGER)(given) ?? sealed(given)) }, value, 'drop');
    if (!checked.ok)
        return checked;
    if (checked.value.boardName !== undefined && checked.value.kind !== 'board')
        return { ok: false, error: 'Unexpected board name.' };
    const problem = ciphertextOf(checked.value);
    if (problem)
        return { ok: false, error: problem, tooLarge: { kind: checked.value.kind, most: blobChars(checked.value.kind), length: checked.value.ciphertext.length } };
    return checked;
}
