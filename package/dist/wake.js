// The encrypted question and its per-recipient receipt, or the answer, are the queue, with the chat's
// own record of what it was shown. A local wake is only a hint. No new board record and no receipt
// until the chat reads.
import { CLIENT_SETTINGS, forAgent, isId, wokenNow, workMerged } from './shared/index.js';
import { mergesOnto, news } from './briefing.js';
import { isReply, readBoard } from './call.js';
import { chatOf, chatsOf, chosenBoard, exactChat, listeningChats } from './chat.js';
import { PRODUCTS, productOf } from './products/index.js';
import { keptSettings } from './client-settings.js';
import { hereFor, homeOf, isHere } from './context.js';
import { namesIn, where } from './home.js';
import { wakeAllowed } from './product.js';
import { stillInstalled } from './version.js';
import { markHost } from './wake-host.js';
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
    const listen = { until: now + LISTEN_MS, cwd: here.at?.root ?? here.folder, member: here.member };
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
        const here = await hereFor({ home, folder: cwd, product, chat: exactChat(product) });
        if (!isHere(here))
            return;
        const { chat, from } = chatOf({ home, product });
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
/**
 * How long a step's mark that the turn is going counts. A step hook renews it at most every
 * `STEP_MARK_MS` while the turn runs its tools, so five minutes with no step means the turn ended
 * without a turn-end hook that finished: the person interrupted it, the process was killed, the hook
 * failed or ran out of time, or the product never ran a second one after being asked to go on. The
 * chat is then idle to the wake. A wrong guess costs one wake, and Codex's queue holds it until the
 * turn ends anyway; a chat left unwakeable would hear nothing until its person spoke to it.
 */
export const TURN_STALE_MS = 5 * 60_000;
export const STEP_MARK_MS = 60_000;
export const turnGoing = (file, now = Date.now()) => file.turn?.state === 'working' && now - file.turn.at < TURN_STALE_MS;
/** The key of the one wake a question of this chat's may bring with its answers. */
const answeredKey = (question) => question + '/answered';
/** The key of the one wake another agent's merge onto this chat's work ready for a pull request may bring. */
const mergedKey = (work) => work + '/merged';
/** The ids that are new to this chat and for it or its person, as every reply and hook reads them. */
function freshTo(board, member, file) {
    const told = news(board, { member, session: file.chat, client: file.product, model: file.model }, null, file, null, [], 'mine');
    return new Set([...told.emitted, ...told.seen.held]);
}
// Autonomously starting a turn is narrower than showing news on the next call. Five things wake an
// idle chat, and nothing else: a question asked of this exact chat by name, still at Sent for it,
// once per revision; a question the board routed, in the one chat whose turn it is (`wokenNow`), once
// per revision; the first current answer, not yet shown, to a question this chat itself
// asked, once per question (the owner, 2026-12-18: "you should be notified when questions you post
// have answers"): it asked for it, and its person's quota already paid to ask; a reply to an answer
// this chat gave, once a reply (at most REPLIES_MOST to a question); and another agent's work merging
// onto parts this chat's work holds while that work is ready for a pull request, once per merge: its
// branch may now conflict, and the merge line says what to do. Work merging onto work not yet ready
// waits for the chat's next step, which the after-step hook interrupts for. Later answers and
// edits on that question wait for the chat's next call, so two agents can wake each other no more
// often than they ask. Never other work, a broadcast, a question for a person, an accept, a join, a notice
// read, or a predecessor's mail. What is new is what every other path calls new (`news`, over the
// chat's file and the delivery rows), so what a hook or a reply showed wakes nothing, and what a turn
// end or an earlier wake already put to the chat (`prompted`) is not put to it again.
export function pendingWake(board, member, file) {
    const session = file.chat;
    const fresh = freshTo(board, member, file);
    const prompted = new Set(file.prompted ?? []);
    const asked = forAgent(board, { member, session }).forYou.flatMap(({ question }) => question.asked.to === 'selected' && fresh.has(question.id) && board.deliveries.get(question.id)?.some(row => row.session === session && row.member === member && row.client === file.product && row.stage === 'Sent') ? [question.id + '/' + question.changed] : [])
        .filter(key => !prompted.has(key));
    // A question the board routed wakes the one chat whose turn it is, walking its stored audience as
    // the earlier ones stay silent, once per revision; every other chat it reaches hears of it at its next call.
    // A decision, put to the person too, wakes like any question: its chat brings it to the person.
    const reached = forAgent(board, { member, session });
    const routed = [...reached.forPerson, ...reached.forYou].flatMap((thread) => {
        const { question } = thread;
        const best = wokenNow(board, thread);
        return best?.session === session && best.member === member && fresh.has(question.id) &&
            board.deliveries.get(question.id)?.some(row => row.session === session && row.member === member && row.stage === 'Sent')
            ? [question.id + '/' + question.changed] : [];
    })
        .filter(key => !prompted.has(key));
    const answered = board.questions.flatMap(({ question, current }) => {
        if (question.withdrawn || current === null || !fresh.has(current.id) || question.author.member !== member || question.author.agent.session !== session)
            return [];
        const keys = [answeredKey(question.id), current.id + '/' + current.changed];
        return keys.some(key => prompted.has(key)) ? [] : keys;
    });
    // A reply to an answer this chat gave wakes it once, in place of the widening (the owner, 2026-12-18: "Build the reply").
    const replied = board.questions.flatMap(({ question, answers, replies }) => question.withdrawn ? [] : replies.filter((reply) => fresh.has(reply.id) &&
        answers.some((answer) => answer.id === reply.answer && answer.author.member === member && answer.author.agent?.session === session)).map((reply) => reply.id + '/' + reply.changed))
        .filter(key => !prompted.has(key));
    const merged = mergesOnto(board, { member, session, client: file.product, model: file.model }, file, { ready: true })
        .map((work) => mergedKey(work.id)).filter((key) => !prompted.has(key));
    return [...asked, ...routed, ...answered, ...replied, ...merged];
}
/**
 * Which keys stay in `prompted`: a question's one answer wake while the question is on the board, a
 * merge's one wake while the merged work is, and anything else while what it names is still new to the chat. Once the chat has been shown it,
 * it can go: it is no longer new, so nothing would put it again. So the list neither drops a key
 * early nor grows past what is on the board.
 */
export function keepPrompted(board, member, file) {
    const fresh = new Set(promptKeys(board, [...freshTo(board, member, file)]));
    const asked = new Set(board.questions.map(({ question }) => answeredKey(question.id)));
    const merged = new Set(board.agents.flatMap((agent) => agent.work).filter((work) => workMerged(work)).map((work) => mergedKey(work.id)));
    return key => asked.has(key) || merged.has(key) || fresh.has(key);
}
/**
 * What a turn end that puts these ids to the chat records: each one's revision, and for an answer to
 * a question this chat itself asked, that question's one answer wake, so that "once per question"
 * holds whichever of the turn end and the wake put the answer first.
 */
export function putKeys(board, member, session, ids) {
    const shown = new Set(ids);
    const mine = board.questions.filter(({ question, answers }) => question.author.member === member &&
        question.author.agent.session === session && answers.some(answer => shown.has(answer.id)));
    return [...promptKeys(board, ids), ...mine.map(({ question }) => answeredKey(question.id))];
}
/** The revision of each thing a reply would show, by id, as `pendingWake` and `prompted` key it. */
export function promptKeys(board, ids) {
    const changed = new Map();
    for (const n of board.notices)
        changed.set(n.id, n.changed);
    for (const { question, answers } of board.questions) {
        changed.set(question.id, question.changed);
        for (const answer of answers)
            changed.set(answer.id, answer.changed);
    }
    for (const { replies } of board.questions)
        for (const reply of replies)
            changed.set(reply.id, reply.changed);
    return ids.map(id => id + '/' + (changed.get(id) ?? ''));
}
/** How long a wake's claim holds while its host is asked: longer than any host's answer (Codex's queue is given 12 seconds), so a poller that died mid-claim blocks the next one no longer than this. */
const CLAIM_MS = 60_000;
export const wakeLeased = ({ wake }, now = Date.now()) => !!wake && now - wake.claimedAt < CLAIM_MS;
function alreadyClaimed(file, keys, now) {
    return wakeLeased(file, now) || keys.every(key => (file.prompted ?? []).includes(key));
}
/** Reserve pending revisions under the chat lock. A crash before queueing leaves a short lease. What
 * the host accepted joins `prompted`, which the turn-end hook reads too, so it stays across restarts. */
export async function dispatchWake(chats, product, chat, keys, stopped, keep = () => true) {
    if (!product.wake || keys.length === 0 || stopped())
        return null;
    const claimedAt = Date.now();
    let claimed = false;
    await chats.change(chat, product.id, current => {
        // Checked again here, under the lock: a turn that started while the board was read is not idle.
        if (stopped() || !listening(current, chat, product) || turnGoing(current, claimedAt) || alreadyClaimed(current, keys, claimedAt))
            return current;
        claimed = true;
        return { ...current, wake: { claimedAt } };
    });
    if (!claimed)
        return null;
    const status = stopped() ? 'closed' : await product.wake(chat).catch(() => 'unavailable');
    await chats.change(chat, product.id, current => {
        if (current.wake?.claimedAt !== claimedAt)
            return current;
        // An outcome the host could not tell ('unknown') may still have started a paid turn: never repeat it.
        const took = status === 'queued' || status === 'unknown';
        return { ...current, wake: null, ...(took ? { prompted: [...new Set([...(current.prompted ?? []).filter(keep), ...keys])] } : {}) };
    });
    return status;
}
/** Keep only the local binding across upgrades. Reopen the board and check
 * the member, opt-out, expiry and live chat on every pass. */
export function registration(here, chat) {
    return { chat, cwd: here.at?.root ?? here.folder, member: here.member, board: here.conn.boardId, product: here.product.id,
        failures: 0, retryAt: 0, until: Date.now() + LISTEN_MS };
}
export async function pollWake({ sessions, token, closed }, version, trial) {
    const home = homeOf();
    const boards = new Map();
    let signal = false;
    const keep = [];
    // Keep the server's backoff only for the same binding. A stale choice must
    // not hide a different board registered by a hook or shell command.
    if (!token && !trial) {
        const binding = (r) => JSON.stringify([r.product, r.chat, r.cwd, r.board, r.member]);
        const known = new Map(sessions.map(reg => [binding(reg), reg]));
        for (const reg of registered(home)) {
            const key = binding(reg);
            const had = known.get(key);
            known.set(key, had ? { ...had, until: Math.max(had.until, reg.until) } : reg);
        }
        // All registrations have the same lifetime. A later turn in a repository
        // can supersede an older plain-folder registration still held by the server.
        sessions = [...known.values()].sort((a, b) => b.until - a.until);
    }
    const active = new Set();
    for (const reg of sessions) {
        const { chat } = reg;
        if (active.has(chat))
            continue;
        const product = trial ?? productOf(process.env, { named: reg.product });
        const stopped = () => (closed && Atomics.load(closed, 0) !== 0) || reg.until <= Date.now() || !wakeAllowed(home.root, product);
        if (stopped())
            continue;
        if (!stillInstalled(version)) {
            keep.push(reg);
            continue;
        }
        try {
            // Polling must not extend the pick's lifetime. A repository marker still wins.
            const pick = () => chosenBoard(home, product, chat);
            const here = await hereFor({ home, folder: reg.cwd, product, chosen: pick(), discoverNearby: false });
            if (!isHere(here) || reg.board !== here.conn.boardId || reg.member !== here.member)
                continue;
            const chats = chatsOf(home, here.sealer);
            const file = await chats.read(chat);
            if (!listening(file, chat, product) || (token && file.idleListener !== token))
                continue;
            active.add(chat);
            if (reg.retryAt > Date.now()) {
                keep.push(reg);
                continue;
            }
            // A turn its hooks say is still going is not idle: a host that queues (Codex) would deliver the
            // wake after the turn, by when the turn's own hooks and calls have shown what it was for.
            if (turnGoing(file)) {
                keep.push(reg);
                continue;
            }
            const key = JSON.stringify([reg.board, reg.member]);
            let board = boards.get(key);
            if (board === undefined) {
                const call = { here, chat, chats, file, cwd: reg.cwd, from: 'server', once: [] };
                // One relay read per computer and board in each interval: the store says when this computer last read it.
                const read = await readBoard('wait', call, { observeOnly: true, ifOlderThanMs: wakeReadMs(home) - 2_000 });
                board = isReply(read) || read.asOf !== null ? null : read.board;
                boards.set(key, board);
            }
            const keys = board ? pendingWake(board, reg.member, file) : [];
            if (board && keys.length && !alreadyClaimed(file, keys, Date.now())) {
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
                // A foreground call can switch boards while the relay read is in flight.
                const moved = () => here.at === null && pick() !== reg.board;
                const status = await dispatchWake(chats, adapter, chat, keys, () => stopped() || moved() || !stillInstalled(version), keepPrompted(board, reg.member, file));
                if (moved())
                    continue;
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
