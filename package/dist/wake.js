// The encrypted question and its per-recipient receipt are the queue. A local
// wake is only a hint. No new board record and no receipt until the chat reads.
import { CLIENT_SETTINGS, forAgent } from './shared/index.js';
import { isReply, readBoard } from './call.js';
import { chatsOf } from './chat.js';
import { hereFor, homeOf, isHere } from './context.js';
import { adapterState, isKnown } from './product.js';
import { stillInstalled } from './version.js';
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
export const POLL_MS = CLIENT_SETTINGS.wait.everySeconds.min * 1000;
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
/** One timer per MCP process. A product must opt in and supply an exact chat
 * identifier in a local tool call. Never discover targets from the board. */
export function wakeListener(cwd, version, { keepAlive = false, token } = {}) {
    const sessions = new Map();
    let timer;
    let stopped = false;
    const schedule = () => {
        if (stopped || !sessions.size || timer)
            return;
        timer = setTimeout(tick, POLL_MS);
        if (!keepAlive)
            timer.unref();
    };
    async function tick() {
        try {
            if (!stillInstalled(version)) {
                stopped = true;
                return;
            }
            const home = homeOf();
            const boards = new Map();
            for (const [chat, reg] of sessions) {
                if (stopped)
                    return;
                if (reg.until <= Date.now() || !wakeAllowed(home.root, reg.product)) {
                    sessions.delete(chat);
                    continue;
                }
                if (reg.retryAt > Date.now())
                    continue;
                const here = await hereFor({ home, folder: reg.cwd, product: reg.product });
                if (!isHere(here) || reg.board !== here.conn.boardId || reg.member !== here.member) {
                    sessions.delete(chat);
                    continue;
                }
                const chats = chatsOf(home, here.sealer);
                const file = await chats.read(chat);
                if (!listening(file, chat, reg.product) || (token && file.idleListener !== token)) {
                    sessions.delete(chat);
                    continue;
                }
                const key = `${reg.board}/${reg.member}`;
                let board = boards.get(key);
                if (board === undefined) {
                    const call = { here, chat, chats, file, cwd: reg.cwd, from: 'server' };
                    const read = await readBoard('wait', call, { observeOnly: true });
                    board = isReply(read) || read.asOf !== null ? null : read.board;
                    boards.set(key, board);
                }
                if (!board)
                    continue;
                const keys = pendingWake(board, here.member, chat, reg.product);
                if (!keys.length || alreadyClaimed(file, keys, Date.now()))
                    continue;
                const status = await dispatchWake(chats, reg.product, chat, keys, () => stopped || reg.until <= Date.now() || !stillInstalled(version) || !wakeAllowed(here.home.root, reg.product));
                if (status === 'closed')
                    sessions.delete(chat);
                if (status === 'unavailable') {
                    reg.retryAt = Date.now() + POLL_MS * 2 ** Math.min(reg.failures++, 4);
                }
                else
                    reg.failures = 0;
            }
        }
        catch {
            // Relay or local file unavailable. Leave requests on the board for retry.
        }
        finally {
            timer = undefined;
            schedule();
        }
    }
    return {
        register(here, session) {
            const product = here.product;
            if (stopped || !product.wake || !wakeAllowed(here.home.root, product))
                return;
            const until = Date.now() + CLIENT_SETTINGS.wait.longestMinutes.default * 60_000;
            sessions.set(session, { cwd: here.at.root || cwd, member: here.member, board: here.conn.boardId, product, failures: 0, retryAt: 0, until });
            schedule();
        },
        close() {
            stopped = true;
            clearTimeout(timer);
            sessions.clear();
        },
    };
}
