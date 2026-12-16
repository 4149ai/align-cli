// base64url without padding, written so it runs in Node and in a browser.
export function toBase64url(bytes) {
    let binary = '';
    for (const byte of bytes)
        binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}
/** Throws unless the text is the one exact spelling of some bytes. */
export function fromBase64url(text) {
    if (!/^[A-Za-z0-9_-]*$/.test(text))
        throw new Error('not base64url');
    const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++)
        bytes[i] = binary.charCodeAt(i);
    if (toBase64url(bytes) !== text)
        throw new Error('not base64url');
    return bytes;
}
