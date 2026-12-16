import { toBase64url } from './base64url.js';
// Ids and hashes are raw bytes written as base64url without padding.
// The last character is limited so that each value has exactly one spelling.
const ID = /^[A-Za-z0-9_-]{21}[AQgw]$/; // 16 bytes
const BYTES_32 = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/; // 32 bytes
/** A board id or a blob id: 16 random bytes. */
export function isId(value) {
    return typeof value === 'string' && ID.test(value);
}
/** A SHA-256 hash, a board secret or an access token: 32 bytes. */
export function isBytes32(value) {
    return typeof value === 'string' && BYTES_32.test(value);
}
// The `agent` blob's id, made from the member and the chat's id (TYPES.md, section 3, "Agents and
// work"): the first 16 bytes of HMAC-SHA-256, under the key `deriveIdKey` makes from the join link's
// secret, over the UTF-8 of the JSON array [member, session]. The array keeps the two apart, so no
// pair of strings can be read as another. So the server and the hook, writing first at the same
// moment, write one blob; a member cannot take a teammate's chat's id; and the relay never holds a
// product's own id for a chat.
export async function agentBlobId(idKey, member, session) {
    const message = new TextEncoder().encode(JSON.stringify([member, session]));
    const mac = await globalThis.crypto.subtle.sign('HMAC', idKey, message);
    return toBase64url(new Uint8Array(mac).subarray(0, 16));
}
