// The only file of the client that holds a board's keys. It
// reads the join link's secret (and writes it after the # of the welcome page's link), makes the content key and the key for ids from it, and never lets
// either out: what leaves is ciphertext, an id made with a keyed hash, or an entry it opened, in
// memory only. The access token it makes is not a key: it lets the relay know a member, and opens
// nothing.
//
// Encryption, validation and `read` are shared's (`sealEntry`, `openBlob`), the same the
// site uses. A blob is opened once in a process: the same copy (its id and `updatedAt`) asked for
// again is answered from memory. Nothing opened is ever written to disk.
import { sealRecap, ENTRY_VERSION, agentBlobId, deriveAccessToken, deriveContentKey, deriveIdKey, isBytes32, isId, kindOf, newId, newSecret, openBlob, readCode, sealEntry, showCode } from './shared/index.js';
/** Where an account goes in the keyed id that names a chat's file. */
const CHAT_FILE = 'align/v1/chat-file';
/** Where an account goes in the keyed hash of a chat's last call. */
const LAST_CALL = 'align/v1/last-call';
/** Where an account goes in the id of an `intro` blob: one blob a chat and a step (and a repository, for `places`), rewritten when the step is said again. */
const INTRO = 'align/v1/intro';
/** The join link was not one, or not for this relay. Its words never repeat the link: it holds the key. */
export class NotAJoinLink extends Error {
}
/** The board's id and secret from a join link, `{relay}/j/{boardId}#{secret}`, held to the relay this computer uses. */
function readJoinLink(relay, text) {
    let url;
    try {
        url = new URL(text.trim());
    }
    catch {
        throw new NotAJoinLink('That is not a join link.');
    }
    const boardId = /^\/j\/([^/]+)$/.exec(url.pathname)?.[1];
    const secret = url.hash.slice(1);
    if (!isId(boardId) || !isBytes32(secret) || url.search !== '')
        throw new NotAJoinLink('That is not a whole join link.');
    // Otherwise a link could send this computer's token to someone else's server.
    if (url.origin !== relay)
        throw new NotAJoinLink(`That join link is for ${url.origin}, but this computer uses ${relay}.`);
    return { boardId, secret };
}
/**
 * The board's welcome page, where the person signs in, links the computer, and watches their agent
 * come on board: `{relay}/b/{board}/welcome#{key}`, then
 * `/link` or `/link:{code}`. The key and the code are after the #, which a browser never sends; the
 * origin is always the relay this computer links with. Throws rather than build anything else.
 */
export function welcomeLink(relay, joinLink, linking = null) {
    const { boardId, secret } = readJoinLink(relay, joinLink);
    if (linking === null)
        return `${relay}/b/${boardId}/welcome#${secret}`;
    if (linking === 'type')
        return `${relay}/b/${boardId}/welcome#${secret}/link`;
    const code = readCode(linking.code);
    if (code === null)
        throw new Error('not a linking code');
    return `${relay}/b/${boardId}/welcome#${secret}/link:${showCode(code)}`;
}
/** A return link for the browser used at setup. Never include a key or a linking code. */
export const boardPage = (relay, boardId) => {
    if (!isId(boardId))
        throw new Error('not a board id');
    return `${new URL(relay).origin}/b/${boardId}`;
};
/** The welcome page with nothing after the #: it opens in a browser that keeps the board's key, and is locked in one that does not. */
export const welcomePage = (relay, boardId) => {
    return `${boardPage(relay, boardId)}/welcome`;
};
/** The board a join link names, or null where it is not a whole join link. Its key is not read out. */
export function boardOfJoinLink(text) {
    try {
        return readJoinLink(new URL(text.trim()).origin, text).boardId;
    }
    catch {
        return null;
    }
}
/** A new board's join link, its id and key made here: `{relay}/j/{board}#{key}`. */
export const newJoinLink = (relay) => `${new URL(relay).origin}/j/${newId()}#${newSecret()}`;
/**
 * The sealer for the board a join link names. `relay` is the relay's origin; a link for another is
 * refused, as it would carry this computer's token elsewhere.
 */
export async function sealerFor(relay, joinLink) {
    const { boardId, secret } = readJoinLink(relay, joinLink);
    const [content, ids, accessToken] = await Promise.all([deriveContentKey(secret, boardId), deriveIdKey(secret, boardId), deriveAccessToken(secret, boardId)]);
    const opened = new Map();
    return {
        boardId,
        accessToken,
        sealReport: (report) => sealRecap(content, boardId, report),
        seal: async (entry) => ({ kind: kindOf(entry), v: ENTRY_VERSION, ciphertext: await sealEntry(content, boardId, entry) }),
        open: async (blob) => {
            const known = opened.get(blob.id);
            if (known !== undefined && known.updatedAt === blob.updatedAt)
                return known.result;
            const result = await openBlob(content, boardId, blob);
            opened.set(blob.id, { updatedAt: blob.updatedAt, result });
            return result;
        },
        agentId: (member, session) => agentBlobId(ids, member, session),
        // The chat file's name: shared's keyed id under the board's id key, with a label where an account
        // goes, so it is never an id the board uses (no account is called that) and gives no session id away.
        chatName: (session) => agentBlobId(ids, CHAT_FILE, session),
        callKey: (call) => agentBlobId(ids, LAST_CALL, call),
        introId: (member, session, step, repo) => agentBlobId(ids, INTRO, JSON.stringify([member, session, step, repo ?? null])),
    };
}
