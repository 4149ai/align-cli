// The encrypted question and its per-recipient receipt are the queue. A local
// wake is only a hint. No new board record and no receipt until the chat reads.
import { CLIENT_SETTINGS, forAgent, isId } from './shared/index.js';
import { isReply, readBoard } from './call.js';
import { chatOf, chatsOf, listeningChats } from './chat.js';
import { PRODUCTS, productOf } from './products/index.js';
import { keptSettings } from './client-settings.js';
import { hereFor, homeOf, isHere } from './context.js';
import { namesIn, where } from './home.js';
import { adapterState, isKnown } from './product.js';
import { stillInstalled } from './version.js';
import { markHost } from './wake-host.js';
// Recheck before dispatch so an opt-out applies to already running listeners.
export function wakeAllowed(home, product) {
    try {
        const { wakeOff, off } = adapterState({ home });
        if (wakeOff || !isKnown(product.id))
            return false;
        const disabled = off[product.id];
        return !disabled?.tools && !disabled?.hook;
    }
    catch {
        return false;
    }
}
export const WAKE_SIGNAL = 'ALIGN_WAKE';
/** How often a listener or server looks: the shortest the relay's setting allows. Whether it then reads the relay is `wakeReadMs`. */
export const POLL_MS = CLIENT_SETTINGS.wake.everySeconds.min * 1000;
/** How often this computer reads a board for a wake, as the relay last set it (client-settings.ts). */
export const wakeReadMs = (home) => keptSettings(home).wake.everySeconds * 1000;
/** How long a registration lasts after the chat's last tool call, hook or shell command. */
const LISTEN_MS = CLIENT_SETTINGS.wait.longestMinutes.default * 60_000;
/** A hook renews a registration at most this often; a turn's end always does. */
const RENEW_MS = 10 * 60_000;
/**
 * Registers a chat with whichever of its product's MCP servers on this computer hosts the wake (Codex,
 * Antigravity), in the chat's own file, so that a chat seen only through hooks or shell commands is
 * reachable too. Expires `LISTEN_MS` after the last renewal. Does nothing where the product's wake is
 * not hosted by a server (Claude Code's listener is its Stop hook).
 */
export async function keepListening(here, chat, { always = false, now = Date.now(), deadline } = {}) {
    if (!here.product.wakeEnabled || !here.product.wake)
        return;
    const listen = { until: now + LISTEN_MS, cwd: here.at.root, member: here.member };
    const chats = chatsOf(here.home, here.sealer);
    if (!always) {
        const was = (await chats.read(chat))?.listen;
        if (was && was.cwd === listen.cwd && was.member === listen.member && was.until - now > LISTEN_MS - RENEW_MS)
            return;
    }
    await chats.change(chat, here.product.id, (file) => ({ ...file, listen }), deadline === undefined ? {} : { deadline });
}
/** After a shell command of a chat (`align check-in` and the rest): the same registration, for a chat that never calls the tools and runs no hooks. Never fails the command. */
export async function keepListeningFromShell(product, cwd) {
    if (!product.wakeEnabled || !product.wake)
        return;
    try {
        const home = homeOf();
        const here = await hereFor({ home, folder: cwd, product });
        if (!isHere(here))
            return;
        const { chat, from } = chatOf({ home, boardId: here.conn.boardId, product });
        if (from !== 'plain' && from !== 'missing' && chat !== '')
            await keepListening(here, chat);
    }
    catch { /* the command's own reply stands */ }
}
/** Every chat registered on this computer for a product whose server wakes it from this process. */
function registered(home, now = Date.now()) {
    if (!PRODUCTS.some((product) => product.wake && product.wakeEnabled?.(process.env)))
        return [];
    return namesIn(where(home).boards).filter(isId).flatMap((board) => listeningChats(home, board, now).flatMap((file) => {
        const product = productOf(process.env, { named: file.product });
        if (!product.wake || !product.wakeEnabled?.(process.env))
            return [];
        const { until, cwd, member } = file.listen;
        return [{ chat: file.chat, cwd, member, board, product: product.id, until, failures: 0, retryAt: 0 }];
    }));
}
export function listening(file, session, product) {
    return !!file && file.chat === session && file.product === product.id && file.endedAt === null && !file.agent?.ended;
}
// Autonomously starting a turn is narrower than showing news on the next call.
// Only explicit requests to this exact recipient, never work, a broadcast,
// a person's decision, or a predecessor's outstanding mail.
export function pendingWake(board, member, session, product) {
    return forAgent(board, { member, session }).forYou.flatMap(({ question }) => {
        if (question.asked.to !== 'selected')
            return [];
        const pending = board.deliveries.get(question.id)?.some(row => row.session === session && row.member === member && row.client === product.id && row.stage === 'Sent');
        return pending ? [question.id + '/' + question.changed] : [];
    });
}
function alreadyClaimed({ wake }, keys, now) {
    if (!wake)
        return false;
    if (wake.state === 'claimed')
        return now - wake.claimedAt < 60_000;
    return keys.every(key => wake.keys.includes(key));
}
/** Reserve pending revisions under the chat lock. A crash before queueing
 * leaves a short lease. A host acceptance stays recorded across restarts. */
export async function dispatchWake(chats, product, chat, keys, stopped) {
    if (!product.wake || keys.length === 0 || stopped())
        return null;
    const claimedAt = Date.now();
    let claimed = false;
    await chats.change(chat, product.id, current => {
        if (stopped() || !listening(current, chat, product) || alreadyClaimed(current, keys, claimedAt))
            return current;
        claimed = true;
        return { ...current, wake: { keys, claimedAt, state: 'claimed' } };
    });
    if (!claimed)
        return null;
    const status = stopped() ? 'closed' : await product.wake(chat).catch(() => 'unavailable');
    await chats.change(chat, product.id, current => {
        if (current.wake?.claimedAt !== claimedAt || current.wake.keys[0] !== keys[0])
            return current;
        return { ...current, wake: status === 'queued' || status === 'unknown' ? { ...current.wake, state: status } : null };
    });
    return status;
}
/** Keep only the local binding across upgrades. Reopen the board and check
 * the member, opt-out, expiry and live chat on every pass. */
export function registration(here, chat) {
    return { chat, cwd: here.at.root, member: here.member, board: here.conn.boardId, product: here.product.id,
        failures: 0, retryAt: 0, until: Date.now() + LISTEN_MS };
}
export async function pollWake({ sessions, token, closed }, version, trial) {
    const home = homeOf();
    const boards = new Map();
    let signal = false;
    const keep = [];
    // A server also takes up chats registered by hooks and shell commands, keeping its own backoff for each.
    if (!token && !trial) {
        const known = new Map(sessions.map((reg) => [reg.chat, reg]));
        for (const reg of registered(home)) {
            const had = known.get(reg.chat);
            known.set(reg.chat, had ? { ...had, until: Math.max(had.until, reg.until) } : reg);
        }
        sessions = [...known.values()];
    }
    for (const reg of sessions) {
        const { chat } = reg;
        const product = trial ?? productOf(process.env, { named: reg.product });
        const stopped = () => (closed && Atomics.load(closed, 0) !== 0) || reg.until <= Date.now() || !wakeAllowed(home.root, product);
        if (stopped())
            continue;
        if (reg.retryAt > Date.now() || !stillInstalled(version)) {
            keep.push(reg);
            continue;
        }
        try {
            const here = await hereFor({ home, folder: reg.cwd, product });
            if (!isHere(here) || reg.board !== here.conn.boardId || reg.member !== here.member)
                continue;
            const chats = chatsOf(home, here.sealer);
            const file = await chats.read(chat);
            if (!listening(file, chat, product) || (token && file.idleListener !== token))
                continue;
            const key = JSON.stringify([reg.board, reg.member]);
            let board = boards.get(key);
            if (board === undefined) {
                const call = { here, chat, chats, file, cwd: reg.cwd, from: 'server' };
                // One relay read per computer and board in each interval: the store says when this computer last read it.
                const read = await readBoard('wait', call, { observeOnly: true, ifOlderThanMs: wakeReadMs(home) - 2_000 });
                board = isReply(read) || read.asOf !== null ? null : read.board;
                boards.set(key, board);
            }
            const keys = board ? pendingWake(board, reg.member, chat, product) : [];
            if (keys.length && !alreadyClaimed(file, keys, Date.now())) {
                // A listener's parent owns how it is told (idle-listener.ts). Only the latest turn
                // end's token may signal it, even if an upgrade coincided with a prompt.
                const adapter = token && product.listener ? {
                    ...product, async wake() {
                        const current = await chats.read(chat);
                        if (!listening(current, chat, product) || current.idleListener !== token || stopped())
                            return 'closed';
                        signal = true;
                        return 'queued';
                    },
                } : product;
                const status = await dispatchWake(chats, adapter, chat, keys, () => stopped() || !stillInstalled(version));
                if (signal || (status === 'closed' && stillInstalled(version)))
                    continue;
                if (status === 'unavailable') {
                    reg.retryAt = Date.now() + POLL_MS * 2 ** Math.min(reg.failures++, 4);
                }
                else
                    reg.failures = 0;
            }
        }
        catch {
            // Relay or local file unavailable. Keep the original deadline for retry.
        }
        keep.push(reg);
    }
    return { sessions: keep, signal };
}
/**
 * `align wake sidecar`: the sweep, run by a host apart from any chat (Antigravity's "Align wake"
 * automation, which the person turns on), for the products whose wake needs one. It marks each step
 * (wake-host.ts). Not given what it needs (Antigravity's language server address and token), it says
 * so once and wakes nothing. It ends when another copy of align is installed, so that its host starts
 * the new one.
 */
export async function hostWake(version, sleep = (ms) => new Promise((done) => setTimeout(done, ms))) {
    const home = homeOf();
    const hosted = PRODUCTS.filter((product) => product.wakeHost && product.wake);
    const missing = new Map(hosted.map((product) => [product, product.wakeMissing?.(process.env) ?? (product.wakeEnabled?.(process.env) ? null : 'what it needs to reach a chat')]));
    const ready = hosted.filter((product) => missing.get(product) === null);
    for (const product of hosted)
        if (missing.get(product))
            console.log(`Align wake: this process has no ${missing.get(product)}, so it wakes nothing in ${product.name}.`);
    let sessions = [];
    for (;;) {
        for (const product of hosted)
            markHost(home.root, product.id, missing.get(product) ?? null);
        if (!stillInstalled(version))
            return 0;
        if (ready.length > 0)
            sessions = (await pollWake({ sessions }, version).catch(() => ({ sessions }))).sessions;
        await sleep(POLL_MS);
    }
}
