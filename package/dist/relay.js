// Every call the client makes to the relay, and nothing else calls it.
// It is given the computer's token and the board's access token, which is made from the join link's
// secret and opens nothing; never the join link, the secret or the content key. What it sends of a
// board is ciphertext that seal.ts made and its optional display name. Feedback is built and sent by
// feedback-call.ts, through `feedbackCall` below.
//
// The relay counts an account's calls and refuses with `too-many-calls` and a `retryAfter` in seconds.
// A refusal of up to thirty seconds is waited out here and
// the call made again, once, without the agent being told; a longer one, or one that would run past
// the caller's own time, is handed back in the relay's words.
//
// The computer's token goes only to the relay that issued it (`deviceRelay`, kept in ~/.align beside the
// token when the computer is linked): ALIGN_RELAY can be set by a repository's committed agent settings,
// and must not send the account's token to a host of the repository's choosing. And only over https,
// but to this computer's own addresses, as today's config.ts has it.
//
// The client's other network calls are here too, so that this file is the one to read: public npm's
// latest version, and Antigravity's language server on this computer for the idle wake.
import { ENTRY_VERSION, isBoardName, isId, oneLine, versionOf } from './shared/index.js';
import { REGISTRY } from './npmrc.js';
import { PACKAGE } from './version.js';
/**
 * Antigravity's own language server, on this computer only (`products/antigravity.ts`): one
 * conversation's state, for the idle wake. It is sent the conversation's id and the token Antigravity
 * gave the server, nothing of a board, and only to a loopback `host:port`; redirects are refused.
 * Null when it cannot be read.
 */
export async function antigravityConversation(address, token, id) {
    if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/i.test(address))
        return null;
    try {
        const response = await fetch(`http://${address}/product.v1.ConversationService/GetConversation`, {
            method: 'POST',
            redirect: 'error',
            headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-antigravity-csrf-token': token },
            body: JSON.stringify({ conversationId: id }),
            signal: AbortSignal.timeout(5_000),
        });
        return { status: response.status, body: await response.json().catch(() => null) };
    }
    catch {
        return null;
    }
}
/** Shared by align update and the private release script. No caller-supplied arguments,
 * no relay credentials and no board or local version in the request. With the version, the worker
 * protocol the release declares in its package.json (`alignWorkerProtocol`): absent means 1, as in
 * every release before the field; a value that is not a whole number is null. */
export async function publishedClientVersion() {
    try {
        const response = await fetch(`${REGISTRY}/${PACKAGE.replace('/', '%2f')}/latest`, {
            redirect: 'error', signal: AbortSignal.timeout(10_000), cache: 'no-store',
        });
        if (response.ok) {
            const data = await response.json();
            const version = versionOf(data.version);
            const declared = data.alignWorkerProtocol;
            const protocol = declared === undefined ? 1 : Number.isSafeInteger(declared) ? declared : null;
            if (data.name === PACKAGE && version)
                return { version, protocol };
        }
    }
    catch { /* Same action for an unavailable registry and an unreadable response. */ }
    return null;
}
/** The relay said no. `code` is stable, `message` is the relay's words for a person or an agent. */
export class Refused extends Error {
    status;
    code;
    retryAfter;
    constructor(status, code, message, retryAfter = null) {
        super(message);
        this.status = status;
        this.code = code;
        this.retryAfter = retryAfter;
    }
}
/** The relay could not be reached, or answered in a shape this client does not know. */
export class Unreachable extends Error {
}
/** The client will not send the computer's token there. Its words say why, for a person. */
export class WontSend extends Error {
}
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
/** Where a call may go with this computer's token: the relay that issued it, over https unless it is this computer. */
function checkWhere(relay, deviceRelay) {
    let url;
    let issued;
    try {
        url = new URL(relay);
        issued = new URL(deviceRelay);
    }
    catch {
        throw new WontSend(`${relay} is not an address Align can call.`);
    }
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.includes(url.hostname))) {
        throw new WontSend(`Align calls its relay only over https, and ${url.origin} is not.`);
    }
    if (url.origin !== issued.origin) {
        throw new WontSend(`This computer was linked through ${issued.origin}, so its token is not sent to ${url.origin}. `
            + 'If ALIGN_RELAY is set, by you or by this repository\'s agent settings, unset it, or link this computer again through that relay.');
    }
}
/** The longest refusal of `too-many-calls` that is waited out, in seconds. */
export const WAIT_OUT_S = 30;
/** How many writes or deletions setup and cleaning up send at once, so that an honest run never meets the count of 120 calls in ten seconds. */
export const AT_ONCE = 4;
const NOT_JSON = Symbol('not JSON');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function once({ relay, deviceToken, deviceRelay, accessToken, agent }, asked, deadline) {
    checkWhere(relay, deviceRelay);
    const left = deadline === undefined ? 30_000 : Math.max(1, Math.min(30_000, deadline - Date.now()));
    let response;
    try {
        response = await fetch(`${relay}/api/${asked.path}${asked.query ? `?${asked.query}` : ''}`, {
            method: asked.method,
            redirect: 'error', // never carry the token to another address
            signal: AbortSignal.timeout(left),
            headers: {
                ...(deviceToken ? { authorization: `Bearer ${deviceToken}` } : {}),
                ...(accessToken ? { 'x-align-access': accessToken } : {}),
                ...(agent ? { 'x-align-agent': encodeURIComponent(agent) } : {}),
                ...(asked.body !== undefined ? { 'content-type': 'application/json' } : {}),
            },
            ...(asked.body !== undefined ? { body: JSON.stringify(asked.body) } : {}),
        });
    }
    catch {
        throw new Unreachable(`Align could not be reached at ${relay}.`);
    }
    const parsed = await response.json().catch(() => NOT_JSON);
    // A success that is not JSON is not the relay this client knows: as good as not reached.
    if (response.ok) {
        if (parsed === NOT_JSON)
            throw new Unreachable(`Align at ${relay} answered in a way this client does not understand.`);
        return parsed;
    }
    const answer = (typeof parsed === 'object' && parsed !== null ? parsed : {});
    const retryAfter = typeof answer.retryAfter === 'number' ? answer.retryAfter : Number(response.headers.get('retry-after')) || null;
    const code = typeof answer.error === 'string' && CODE.test(answer.error) ? answer.error : 'relay-failed';
    throw new Refused(response.status, code, serverSaid(answer.message, code), retryAfter);
}
/** A refusal's code, as the client acts on it. */
const CODE = /^[a-z][a-z-]{0,39}$/;
/** What a relay's words may hold to be passed on: the alphabet the app config's words keep (shared, `AGENT_PUNCTUATION`), on one line. */
const SERVER_WORDS = /^[A-Za-z0-9 .,;:?!'()-]+$/;
/**
 * The one place a relay's words become a reply's: one line, cut to 300 characters, in plain ASCII
 * letters, digits and punctuation with no quote mark but the apostrophe, and said as the server's,
 * never as the client's own instruction. Words that break that are not passed on: the reply names the
 * refusal's code instead (docs/THREAT-MODEL.md, "What setup is asked").
 */
export function serverSaid(message, code) {
    const line = typeof message === 'string' ? oneLine(message) : '';
    if (!SERVER_WORDS.test(line))
        return `Align's server refused it (${code}), in words this client does not pass on.`;
    return `Align's server said: ${line.length <= 300 ? line : `${line.slice(0, 297).trimEnd()}...`}`;
}
/**
 * One call. A refusal of `too-many-calls` that asks for thirty seconds or less, and that the caller's
 * deadline leaves room for, is waited out and the call made once more. A failure of the relay itself
 * (500 and above) on a call that gives the same result twice (a read, or a write of the same blob) is
 * tried once more: two writes to one board at once can make the relay fail one. Feedback is not: its
 * first try may have been stored.
 */
async function call(conn, asked, { deadline } = {}) {
    try {
        return await once(conn, asked, deadline);
    }
    catch (error) {
        if (!(error instanceof Refused))
            throw error;
        if (error.code === 'too-many-calls') {
            const waitMs = (error.retryAfter ?? Infinity) * 1000;
            const room = deadline === undefined || Date.now() + waitMs < deadline;
            if (waitMs > WAIT_OUT_S * 1000 || !room)
                throw error;
            await sleep(waitMs);
            return once(conn, asked, deadline);
        }
        if (error.status >= 500 && asked.method !== 'DELETE' && asked.once !== true)
            return once(conn, asked, deadline);
        throw error;
    }
}
/**
 * The account's two calls about feedback, for `feedback-call.ts` alone: the one file that sends words
 * Align can read. The paths are fixed here, and the privacy test
 * (test/feedback.test.ts) holds that no other file imports this.
 */
export const feedbackCall = (account, asked, options) => call(account, asked.path === 'feedback' ? { ...asked, once: true } : asked, options);
const boardPath = (conn, rest = '') => `b/${encodeURIComponent(conn.boardId)}${rest}`;
const isText = (value) => typeof value === 'string';
const isDays = (value) => value === null || Number.isSafeInteger(value);
const misshapen = (conn, what) => new Unreachable(`Align at ${conn.relay} sent ${what} in a shape this client does not know.`);
/**
 * One page of the board's blobs. The page's own shape is checked here, and one that is wrong is the
 * relay being unreachable; each blob is checked by the store (store.ts, `admit`), which leaves out one
 * it does not know and counts it.
 */
export async function listPage(conn, from, options) {
    const query = new URLSearchParams();
    if ('after' in from)
        query.set('after', from.after);
    else if (from.since !== undefined) {
        query.set('since', from.since);
        query.set('window', String(from.window));
    }
    const page = (await call(conn, { method: 'GET', path: boardPath(conn, '/blobs'), query: query.toString() }, options));
    const ok = typeof page === 'object' && page !== null && Array.isArray(page.blobs) && typeof page.more === 'boolean'
        && (page.more ? isText(page.next) : isText(page.since)) && isText(page.now) && Number.isSafeInteger(page.window) && isDays(page.retentionDays);
    if (!ok)
        throw misshapen(conn, 'a page of the board');
    return page;
}
/** The member list, with the relay's time and the board's window. */
export async function memberList(conn, options) {
    const list = (await call(conn, { method: 'GET', path: boardPath(conn, '/members') }, options));
    const member = (m) => typeof m === 'object' && m !== null && isText(m.uid) && isText(m.level) && isText(m.joinedAt)
        && (m.name === null || isText(m.name)) && (m.email === null || isText(m.email));
    const ok = typeof list === 'object' && list !== null && Array.isArray(list.members) && list.members.every(member) && isText(list.now);
    if (!ok)
        throw misshapen(conn, 'the member list');
    return list;
}
export async function publishRecap(conn, day, window, sealed, options, mail) {
    await call(conn, { method: 'PUT', path: boardPath(conn, '/recaps/' + encodeURIComponent(day)),
        body: { window, blobId: sealed.blobId, ciphertext: sealed.ciphertext, ...(mail && { mail }) }, once: true }, options);
}
/** Writes one blob with its optional board name metadata. The relay answers with the blob as stored. */
export const putBlob = (conn, id, blob, options) => call(conn, { method: 'PUT', path: boardPath(conn, `/blobs/${encodeURIComponent(id)}`), body: { kind: blob.kind, v: blob.v, ciphertext: blob.ciphertext, ...(blob.boardName && { boardName: blob.boardName }) } }, options);
/** Deletes one blob; the relay leaves a marker. */
export const deleteBlob = async (conn, id, options) => {
    await call(conn, { method: 'DELETE', path: boardPath(conn, `/blobs/${encodeURIComponent(id)}`), query: 'v=' + ENTRY_VERSION }, options);
};
/**
 * Runs `work` on each item, `AT_ONCE` at a time, for setup's map and cleaning up, which can each send
 * more than sixty writes. Every item is tried; the first failure is thrown once all have run.
 */
export async function fewAtATime(items, work, atOnce = AT_ONCE) {
    const results = new Array(items.length);
    let failure = null;
    let next = 0;
    const worker = async () => {
        for (let i = next++; i < items.length; i = next++) {
            try {
                results[i] = await work(items[i]);
            }
            catch (error) {
                failure ??= { error };
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, worker));
    if (failure !== null)
        throw failure.error;
    return results;
}
// ---- The account's calls: linking a computer, who it is, making and joining a board
/** A computer asks to be linked: the hash of the token it made, its name and its agent. No token is sent: it has none yet. */
export async function startLinking(relay, body, options) {
    const said = (await call({ relay, deviceToken: '', deviceRelay: relay }, { method: 'POST', path: 'devices/pending', body }, options));
    if (!isText(said?.code) || !isText(said?.expiresAt))
        throw new Unreachable(`Align at ${relay} sent a linking code in a shape this client does not know.`);
    return { code: said.code, expiresAt: said.expiresAt };
}
const myBoards = (value) => (Array.isArray(value) ? value : []).flatMap((each) => typeof each === 'object' && each !== null && isText(each.boardId) && isText(each.level)
    ? [{ boardId: each.boardId, ...(isBoardName(each.boardName) && { boardName: each.boardName }), level: each.level, members: Number.isSafeInteger(each.members) ? each.members : null, lastActivityAt: isText(each.lastActivityAt) ? each.lastActivityAt : null }]
    : []);
export async function me(account, options) {
    const said = (await call(account, { method: 'GET', path: 'me' }, options));
    if (said?.linked === false)
        return { linked: false };
    const textOrNull = (value) => value === null || value === undefined || isText(value);
    if (said?.linked !== true || !isText(said.uid) || !textOrNull(said.name) || !textOrNull(said.email) || !textOrNull(said.thisDevice))
        throw misshapen(account, 'who this computer is');
    return { linked: true, uid: said.uid, ...(said.feedback === 'on' || said.feedback === 'off' ? { feedback: said.feedback } : {}), name: said.name ?? null, email: said.email ?? null, thisDevice: said.thisDevice ?? null, boards: myBoards(said.boards) };
}
/** Unlinks this computer: the relay forgets its token. */
export async function unlink(account, deviceId, options) {
    await call(account, { method: 'DELETE', path: `devices/${encodeURIComponent(deviceId)}` }, options);
}
/** Populate name metadata without overwriting a later rename. */
export async function fillBoardName(conn, name) {
    if (isBoardName(name))
        await call(conn, { method: 'POST', path: boardPath(conn, '/name'), body: { name } });
}
/** Asks a board's admin for access. Unknown replies read as the neutral `sent`. */
export async function requestAccess(account, boardId) {
    const said = (await call(account, { method: 'POST', path: 'requests', body: { boardId } }));
    if (said?.outcome === 'member')
        return { outcome: 'member' };
    if (said?.outcome === 'approved' && Number.isSafeInteger(said.until))
        return { outcome: 'approved', until: said.until };
    return { outcome: 'sent' };
}
/** Only names and IDs the person may choose. No directory or invitation access. */
export async function boardSpaces(account) {
    const result = await call(account, { method: 'GET', path: 'board-spaces' });
    if (!Array.isArray(result?.spaces) || !result.spaces.every(s => isId(s?.id) && typeof s.name === 'string')) {
        throw new Unreachable('Could not list Spaces.');
    }
    return result.spaces;
}
/** Makes a board: its id, the hash of its access token and how long it keeps things. The relay never sees the secret. */
export async function createBoard(account, body, options) {
    await call(account, { method: 'POST', path: 'boards', body }, options);
}
/** Joins a board with its access token. */
export async function joinBoard(conn, options) {
    await call(conn, { method: 'POST', path: boardPath(conn, '/members') }, options);
}
/**
 * Asks the relay for the app config, the same for everyone: no token, no access token, no agent, no
 * query and no body, so nothing in the request says which computer, account, board or repository asks
 * (docs/THREAT-MODEL.md, "What setup is asked"). It reads no more than `most` bytes: a longer answer is
 * `too long`, and what came of it is dropped. The body is handed back as it came, for its hash; the
 * caller reads it with shared's `readAppConfigAnswer`. `ms` is how long it waits, short: setup goes on
 * with the client's own steps when the answer is late.
 */
export async function appConfigOf(relay, ms, most) {
    checkWhere(relay, relay);
    try {
        const response = await fetch(`${relay}/api/app-config`, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(ms), headers: {} });
        if (!response.ok)
            return { failed: 'unreachable' };
        if (Number(response.headers.get('content-length') ?? 0) > most) {
            await response.body?.cancel();
            return { failed: 'too long' };
        }
        const chunks = [];
        let size = 0;
        const reader = response.body?.getReader();
        for (;;) {
            const read = reader === undefined ? { done: true } : await reader.read();
            if (read.done)
                break;
            size += read.value.byteLength;
            if (size > most) {
                await reader.cancel();
                return { failed: 'too long' };
            }
            chunks.push(read.value);
        }
        return { body: new TextDecoder().decode(Buffer.concat(chunks)) };
    }
    catch (error) {
        return { failed: error instanceof Error && error.name === 'TimeoutError' ? 'late' : 'unreachable' };
    }
}
