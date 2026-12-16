// Keys and encryption, as PLAN.md section 6 specifies. Standard WebCrypto calls
// only, so the same file runs in Node and in a browser.
//
//   board secret (32 random bytes, carried in the join link, never sent)
//     |-- HKDF "align/v1/access"  -> access token. Sent to the relay, which keeps its hash.
//     |-- HKDF "align/v1/content" -> content key. Never leaves the machine or browser.
//     `-- HKDF "align/v1/ids"     -> the key ids are made with (ids.ts). Never leaves either.
import { fromBase64url, toBase64url } from './base64url.js';
import { isBytes32, isId } from './ids.js';
import { RELAY_KINDS } from './types.js';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const utf8 = (text) => new TextEncoder().encode(text);
const randomBytes = (length) => globalThis.crypto.getRandomValues(new Uint8Array(length));
/** A new board id or blob id. */
export const newId = () => toBase64url(randomBytes(16));
/** A new board secret. */
export const newSecret = () => toBase64url(randomBytes(32));
async function derive(secret, boardId, info) {
    if (!isBytes32(secret))
        throw new Error('the board secret is not 32 bytes as base64url');
    if (!isId(boardId))
        throw new Error('the board id is not 16 bytes as base64url');
    const { subtle } = globalThis.crypto;
    const input = await subtle.importKey('raw', fromBase64url(secret), 'HKDF', false, ['deriveBits']);
    const bits = await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8(boardId), info: utf8(info) }, input, 256);
    return new Uint8Array(bits);
}
/** The token sent to the relay in `X-Align-Access`, as base64url. */
export async function deriveAccessToken(secret, boardId) {
    return toBase64url(await derive(secret, boardId, 'align/v1/access'));
}
/** What the relay stores: SHA-256 of the token's 32 bytes, as base64url. */
export async function hashAccessToken(accessToken) {
    if (!isBytes32(accessToken))
        throw new Error('the access token is not 32 bytes as base64url');
    return toBase64url(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', fromBase64url(accessToken))));
}
/** A new token for one computer, kept on that computer. */
export const newDeviceToken = () => toBase64url(randomBytes(32));
/** What the relay stores for a computer: SHA-256 of its token's 32 bytes, as base64url. */
export const hashDeviceToken = (deviceToken) => hashAccessToken(deviceToken);
/** The key ids are made with: HMAC-SHA-256, for the `agent` blob's id. It cannot be exported either. */
export async function deriveIdKey(secret, boardId) {
    const bytes = await derive(secret, boardId, 'align/v1/ids');
    return globalThis.crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}
/** The key that reads and writes entries. It cannot be exported from the CryptoKey. */
export async function deriveContentKey(secret, boardId) {
    const bytes = await derive(secret, boardId, 'align/v1/content');
    return globalThis.crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
function additionalData({ boardId, blobId, kind }) {
    if (!isId(boardId))
        throw new Error('the board id is not 16 bytes as base64url');
    if (!isId(blobId))
        throw new Error('the blob id is not 16 bytes as base64url');
    if (!RELAY_KINDS.includes(kind))
        throw new Error('not a relay kind');
    return utf8(`v1|${boardId}|${blobId}|${kind}`);
}
/**
 * Returns base64url(nonce || ciphertext || tag). A fresh nonce is made on every call. `most` is the
 * most it may write, which its caller knows and this does not guess: `sealEntry` passes its kind's
 * own size (`BLOB_CHARS`).
 */
export async function encryptText(key, place, plaintext, most) {
    const nonce = randomBytes(NONCE_BYTES);
    const sealed = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: additionalData(place), tagLength: TAG_BYTES * 8 }, key, utf8(plaintext));
    const wire = new Uint8Array(NONCE_BYTES + sealed.byteLength);
    wire.set(nonce);
    wire.set(new Uint8Array(sealed), NONCE_BYTES);
    const text = toBase64url(wire);
    if (text.length > most)
        throw new Error('the entry is too large for one blob');
    return text;
}
/** Throws if the key or the place is wrong, or if anything was changed. */
export async function decryptText(key, place, wire) {
    const bytes = fromBase64url(wire);
    if (bytes.length < NONCE_BYTES + TAG_BYTES)
        throw new Error('too short to be an encrypted entry');
    const plain = await globalThis.crypto.subtle.decrypt({
        name: 'AES-GCM',
        iv: bytes.subarray(0, NONCE_BYTES),
        additionalData: additionalData(place),
        tagLength: TAG_BYTES * 8,
    }, key, bytes.subarray(NONCE_BYTES));
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(plain);
}
