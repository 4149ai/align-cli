// Who this chat is: the product's own id for it, read the same way by the
// server, the hooks and the shell commands; the small file the session-start hook writes for the
// product's own process; and the chat's file under the board.
//
// The product's own process is the nearest ancestor whose command is the product's (products/), and
// only its file is read: a chat started inside another chat's shell finds its own product process
// first, and with no file of its own is its own chat on the plain path, never the chat above it.
//
//   boards/{board}/by-process/{pid}       { chat, model, start }   written by the session-start hook
//   boards/{board}/chats/{keyed hash}.json the chat's file (ChatFile, below)
//
// A chat's id by itself identifies nothing on the board: an agent is a member and a chat together,
// and the `agent` blob's id is a keyed hash of both (seal.ts). The id never reaches the relay in the
// clear. The chat's file is named by a keyed hash too, so the product's id is not a file's name.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { rmSync, statSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { LIMITS } from './shared/index.js';
import { processStart } from './process-start.js';
import { Busy, MISSING, namesIn, pruneLeftovers, readJson, takeLock, where, withLock, writeJson } from './home.js';
import { isProductId } from './product.js';
import { TOOL_TIP } from './products/words.js';
// ---- Processes
/** A process's parent, and whether it only launches another for one command: a shell, or npm and npx (`npx align hook …`). */
function parentOf(pid) {
    const found = spawnSync('ps', ['-o', 'ppid=,args=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, env: { ...process.env, LC_ALL: 'C' } });
    const match = found.status === 0 ? /^\s*(\d+)\s+(.*?)\s*$/.exec(found.stdout) : null;
    if (!match)
        return null;
    const args = match[2];
    const name = basename(args.split(/\s+/)[0] ?? '').replace(/^-/, '');
    return { ppid: Number(match[1]), launcher: SHELLS.has(name) || /(^|[\s/])(npm|npx)(-cli\.js)?(\s|$)/.test(args) };
}
/** What a process runs, as `ps` says it: the program's path (`comm`), and its whole command line. Null where `ps` cannot say. */
export function commandOf(pid) {
    const ps = (field) => {
        const found = spawnSync('ps', ['-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8', timeout: 2000, env: { ...process.env, LC_ALL: 'C' } });
        return found.status === 0 ? found.stdout.trim() : null;
    };
    const comm = ps('comm');
    const args = ps('args');
    return comm === null || args === null ? null : { comm, args };
}
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'ksh', 'tcsh', 'csh']);
/** How far up the processes are looked through: a product, then npx, npm and a shell, at most. */
const LEVELS = 4;
/** A process and its ancestors, nearest first, `LEVELS` at most, stopping before the first process. */
export function ancestors(ppid = process.ppid) {
    const out = [];
    for (let pid = ppid; pid > 1 && out.length < LEVELS;) {
        out.push(pid);
        const parent = parentOf(pid);
        if (parent === null)
            break;
        pid = parent.ppid;
    }
    return out;
}
/**
 * The nearest process that outlives a command: its parent, or, past a shell or npm or npx started for
 * this one command, the first process above them (the walk `align wait` does). `LEVELS` steps at most.
 * For Claude Code this is the `claude` process, the parent of every hook, the server and the shell
 * when nothing stands between.
 */
export function outliving(ppid = process.ppid) {
    let pid = ppid;
    for (let step = 0; step < LEVELS; step++) {
        const here = parentOf(pid);
        if (here === null || !here.launcher || here.ppid <= 1)
            break;
        pid = here.ppid;
    }
    return pid;
}
/**
 * The product's own process: the nearest of this process's ancestors whose command is the product's,
 * `LEVELS` up at most. Null where none is (the plain path, or a product run some other way).
 */
export function productProcess(product, ppid = process.ppid) {
    for (const pid of ancestors(ppid)) {
        const command = commandOf(pid);
        if (command !== null && product.isOwnProcess(command))
            return pid;
    }
    return null;
}
const isText = (value) => typeof value === 'string';
export const isChatId = (value) => isText(value) && value !== '' && value.length <= LIMITS.session && !/\p{C}/u.test(value);
/** The file for a process, if that process is still the one it was written for. */
export function readByProcess(home, boardId, pid) {
    const value = readJson(join(where(home).byProcess(boardId), String(pid)));
    if (typeof value !== 'object' || value === null || !isChatId(value.chat) || !isText(value.start) || !(value.model === null || isText(value.model)))
        return null;
    return value.start === processStart(pid) ? value : null;
}
export const writeByProcess = (home, boardId, pid, file) => writeJson(join(where(home).byProcess(boardId), String(pid)), file);
/**
 * Which chat a call is: the one answer every route asks, the write and every read alike, and never by
 * a board, so that a chat stays one chat while its repository comes onto a board, changes board or
 * leaves. In this order: what the call itself carries (a hook's input, a tool call's `_meta`); a thread
 * binding specific to this shell command if the product has one; the note for the product's own
 * process (`productProcess`), and no other process's, so a hook or a server started through npx or a
 * shell is still the same chat and a chat started inside another's shell is never that one;
 * ALIGN_SESSION, for tests and for a person who sets it; and last the plain path: an id made for the
 * product's process, or, with none, for the nearest process that outlives the command.
 *
 * A plain id is a chat not yet named, never a chat of its own: the first named chat noted for the same
 * process takes it over whole (`plainHandedTo`, on-board.ts `takeOverPlain`), once, and never a second.
 * Where two named chats share one process, a shell naming none is neither: it reads and writes nothing.
 *
 * The session-start hook notes its chat wherever it runs, and a tool call that names its chat notes it
 * where no hook has (`keepCallChat`), so that the shell of a chat whose hooks have not run is still that chat.
 *
 * The product's variable in the environment (CLAUDE_CODE_SESSION_ID) is not read. No run of Claude
 * Code showed it right without the file for the server and the shell alike (products/claude-code.ts): the
 * server's is wrong after /clear and on headless --continue, and the shell's alone would make the
 * server and the shell of one chat two agents.
 */
export function chatOf({ home, product, handed = {}, env = process.env, ppid = process.ppid }) {
    const fromServer = 'meta' in handed || 'envelope' in handed;
    const said = handed.hook?.chat ?? (fromServer ? product.chatFromMeta(handed.meta, handed.envelope) : null);
    if (isChatId(said)) {
        if (handed.hook === undefined && !product.sharedProcess)
            keepCallChat(home, product, said, ppid);
        return { chat: said, from: 'call', product };
    }
    if (!('hook' in handed) && !fromServer) {
        const thread = product.shellChat?.(env);
        if (isChatId(thread))
            return { chat: thread, from: 'env', product };
    }
    if (product.sharedProcess && fromServer)
        return { chat: '', from: 'missing', product };
    const own = productProcess(product, ppid);
    const noted = notedChat(home, product, own);
    if (noted !== null)
        return noted.shared ? { chat: '', from: 'shared', product } : { chat: noted.chat, from: 'process', product, ...(noted.byCall ? { byCall: true } : {}) };
    const named = env.ALIGN_SESSION?.trim();
    if (isChatId(named))
        return { chat: named, from: 'ALIGN_SESSION', product };
    const fromEnv = product.chatFromEnv(env);
    if (isChatId(fromEnv))
        return { chat: fromEnv, from: 'env', product };
    return { chat: plainFor(own ?? outliving(ppid)), from: 'plain', product };
}
/** The plain id of a process: what `chatOf` gives where nothing names the chat. */
const plainFor = (pid) => `plain-${createHash('sha256').update(JSON.stringify(['align/v1/plain-chat', pid, processStart(pid) ?? ''])).digest('base64url').slice(0, 32)}`;
/** Which named chat a process's plain id was handed to: the first noted for that process, kept for good. */
const handedPath = (home, product, plain) => join(where(home).chatRepos, createHash('sha256').update(JSON.stringify(['align/v1/plain-handed', product.id, plain])).digest('base64url').slice(0, 32));
/** One check-out or plain hand-over of a chat at a time, on this computer: released by the function it returns. */
export const holdChat = (home, product, chat, waitMs = 30_000) => takeLock(join(home.root, 'chat-locks', createHash('sha256').update(JSON.stringify(['align/v1/chat-lock', product.id, chat])).digest('base64url').slice(0, 32)), { waitMs });
/** The plain id of the product's process, where it was handed to this chat; else null. */
export function plainHandedTo(home, product, chat, ppid = process.ppid) {
    const own = productProcess(product, ppid);
    if (own === null || !isChatId(chat))
        return null;
    const plain = plainFor(own);
    return handoffTarget(home, product, plain) === chat ? plain : null;
}
/** Read again under the work lock. The session-start hook can race a plain call. */
export function handoffTarget(home, product, plain) {
    const value = readJson(handedPath(home, product, plain));
    return value !== null && typeof value === 'object' && typeof value.to === 'string' ? value.to : null;
}
/**
 * The session-start hook's own work on this computer: the file for the product's process (the nearest
 * one past npx, npm and a shell), written with this chat's id and the model, the one the file last held
 * where the start gave none. Returns the earlier chat this one carries on from after /clear, whether
 * the rules are owed in full again (after compaction), and, where no file could be written, why: the
 * chat then falls to the plain path for the server and the shell.
 */
export function startChat({ home, boardId, product, hook, ppid = process.ppid }) {
    if (!isChatId(hook.chat))
        return null;
    const own = productProcess(product, ppid);
    const earlier = own === null ? null : readByProcess(home, boardId, own);
    const model = hook.model ?? ((!product.sharedProcess || earlier?.chat === hook.chat) ? earlier?.model ?? null : null);
    const start = own === null ? null : processStart(own);
    const before = notedChat(home, product, own)?.chat ?? earlier?.chat ?? null;
    if (own !== null && start !== null)
        writeByProcess(home, boardId, own, { chat: hook.chat, model, start });
    noteProcessChat(home, product, hook.chat, ppid);
    const after = !product.sharedProcess && hook.source === 'clear' && before !== null && before !== hook.chat ? before : null;
    const noFile = own === null ? 'no-product-process' : start === null ? 'no-process-start' : null;
    return { chat: hook.chat, model, after, owedRules: hook.source === 'compact', noFile };
}
/**
 * A tool call that named its own chat (Codex's `_meta.sessionId`), where no session-start hook has
 * noted the product's process: the server notes it, as the hook would, so that a command the agent
 * runs in its shell is the same chat. Codex runs Align's hooks only once its person trusts them (seen
 * on 0.177.4), and until then this is the only note. A note already there is the hook's, and is kept.
 */
function keepCallChat(home, product, chat, ppid) {
    if (product.sharedProcess || notedChat(home, product, productProcess(product, ppid)) !== null)
        return;
    noteProcessChat(home, product, chat, ppid, true);
}
/**
 * The chat's own id, where the call carries it, before any board is known: a hook's, the MCP call's
 * metadata, a shell's environment. Null where only a board's process files could tell it.
 */
export function exactChat(product, handed = {}, env = process.env) {
    const fromServer = 'meta' in handed || 'envelope' in handed;
    const said = handed.hook?.chat ?? (fromServer ? product.chatFromMeta(handed.meta, handed.envelope) : product.shellChat?.(env) ?? product.chatFromEnv(env));
    return isChatId(said) ? said : null;
}
// The board a chat in no repository's folder chose with boards use: on this computer only, by the
// chat's own id, for 30 days from the choice. A repository's own board always wins over it (context.ts).
const chatBoardPath = (home, product, chat) => {
    const hash = createHash('sha256').update(JSON.stringify(['align/v1/chat-board', product.id, chat])).digest('base64url').slice(0, 32);
    return join(where(home).chatRepos, hash);
};
/**
 * Which chat a product's process is, on this computer, whatever board it is on or none: the
 * session-start hook notes its id wherever it runs, and a call that names its chat where no hook has;
 * every route reads it first (`chatOf`). For a product whose one process serves every chat, it is the
 * latest chat started, read only by a shell that names no chat: its tool calls name theirs.
 */
const processChatPath = (home, product, pid) => join(where(home).chatRepos, createHash('sha256').update(JSON.stringify(['align/v1/process-chat', product.id, pid])).digest('base64url').slice(0, 32));
/**
 * Notes the chat for the product's process. The first named chat noted for a process is handed its
 * plain id, once and for good: its board pick now, the rest on each board at its next call there
 * (`takeOverPlain`). Where the one process serves every chat, a second chat noted marks it shared.
 * `byCall`: noted by a tool call that named its chat (`keepCallChat`), not by the session-start hook.
 */
export function noteProcessChat(home, product, chat, ppid = process.ppid, byCall = false) {
    if (!isChatId(chat))
        return;
    const own = productProcess(product, ppid);
    const start = own === null ? null : processStart(own);
    if (own === null || start === null)
        return;
    const was = notedChat(home, product, own);
    const shared = product.sharedProcess && was !== null && (was.shared || was.chat !== chat);
    writeJson(processChatPath(home, product, own), { chat, pid: own, start, ...(byCall ? { byCall: true } : {}), ...(shared ? { shared: true } : {}) });
    const plain = plainFor(own);
    if (readJson(handedPath(home, product, plain)) !== MISSING)
        return;
    writeJson(handedPath(home, product, plain), { to: chat });
    const pick = readJson(chatBoardPath(home, product, plain));
    if (pick !== null && typeof pick === 'object' && readJson(chatBoardPath(home, product, chat)) === MISSING)
        writeJson(chatBoardPath(home, product, chat), pick);
    rmSync(chatBoardPath(home, product, plain), { force: true });
    // Its note of open work moves with the pick; the plain id's own stays until each board is handed (`takeOverPlain`).
    const open = { ...openWorkBoards(home, product, plain), ...openWorkBoards(home, product, chat) };
    if (Object.keys(open).length > 0)
        writeJson(openWorkPath(home, product, chat), open);
}
/** The chat noted for the product's process, while that process is the one it was noted for; `shared` where two named chats share it. */
function notedChat(home, product, own) {
    if (own === null)
        return null;
    const value = readJson(processChatPath(home, product, own));
    return value !== null && typeof value === 'object' && isChatId(value.chat) && value.start === processStart(own) ? { chat: value.chat, byCall: value.byCall === true, shared: value.shared === true } : null;
}
/**
 * The chat a board pick is kept for: the one every call of it is, by the same answer (`chatOf`) with no
 * board yet, so that what a check-in writes for the chat, every later call reads. Null only where a
 * process serving every chat was not told which.
 */
export function pickingChat(home, product, handed = {}, ppid = process.ppid) {
    const found = chatOf({ home, product, handed, ppid });
    return isChatId(found.chat) ? found.chat : null;
}
export function chooseBoard(home, product, chat, board, how) {
    const was = readJson(chatBoardPath(home, product, chat));
    const open = typeof was === 'object' && was !== null && was.board === board && was.open === true;
    writeJson(chatBoardPath(home, product, chat), { board, at: Date.now(), how, open });
}
/** Whether the chat has work open on its board: while it has, the board never lapses (check-in, check-out). */
export function holdChoice(home, product, chat, board, open) {
    const was = readJson(chatBoardPath(home, product, chat));
    if (typeof was !== 'object' || was === null || was.board !== board || was.open === open)
        return;
    writeJson(chatBoardPath(home, product, chat), { ...was, at: Date.now(), open });
}
export function chosenBoard(home, product, chat, now = Date.now()) {
    return boardChoice(home, product, chat, now)?.board ?? null;
}
/** A chat's board pick and the day it lapses: 30 days after its last use, since each call there renews it (context.ts), and never while the chat has work open there. */
export function boardChoice(home, product, chat, now = Date.now()) {
    if (!isChatId(chat))
        return null;
    const value = readJson(chatBoardPath(home, product, chat));
    if (typeof value !== 'object' || value === null || typeof value.board !== 'string' || typeof value.at !== 'number' || value.at > now)
        return null;
    if (value.open !== true && now - value.at >= 30 * DAY)
        return null;
    return { board: value.board, until: new Date(value.at + 30 * DAY).toISOString().slice(0, 10), how: value.how === 'paths' ? 'paths' : 'use', open: value.open === true };
}
/**
 * The boards a chat has work open on, on this computer, by board id with the work's id, and nothing
 * else: so that a chat whose repository moved board still hears of its work on the board it left, and
 * its check-out finishes that work too (check-out.ts). Written by check-in and check-out; an entry a
 * later call finds stale is dropped.
 */
const openWorkPath = (home, product, chat) => join(where(home).chatRepos, createHash('sha256').update(JSON.stringify(['align/v1/chat-open-work', product.id, chat])).digest('base64url').slice(0, 32));
export function openWorkBoards(home, product, chat) {
    if (!isChatId(chat))
        return {};
    const value = readJson(openWorkPath(home, product, chat));
    if (typeof value !== 'object' || value === null)
        return {};
    return Object.fromEntries(Object.entries(value).filter((each) => isText(each[1])));
}
export function noteOpenWork(home, product, chat, board, work) {
    if (!isChatId(chat))
        return;
    const was = openWorkBoards(home, product, chat);
    if ((was[board] ?? null) === work)
        return;
    const { [board]: _gone, ...rest } = was;
    const next = work === null ? rest : { ...rest, [board]: work };
    if (Object.keys(next).length === 0)
        rmSync(openWorkPath(home, product, chat), { force: true });
    else
        writeJson(openWorkPath(home, product, chat), next);
}
/**
 * The boards where this chat's newest work is checked out and still counts for overlap (`AgentNow.held`),
 * by this computer's note: its next check-in on another board marks that work moved on (check-in.ts).
 */
const heldWorkPath = (home, product, chat) => join(where(home).chatRepos, createHash('sha256').update(JSON.stringify(['align/v1/chat-held-work', product.id, chat])).digest('base64url').slice(0, 32));
export function heldWorkBoards(home, product, chat) {
    if (!isChatId(chat))
        return {};
    const value = readJson(heldWorkPath(home, product, chat));
    if (typeof value !== 'object' || value === null)
        return {};
    return Object.fromEntries(Object.entries(value).filter((each) => isText(each[1])));
}
export function noteHeldWork(home, product, chat, board, work) {
    if (!isChatId(chat))
        return;
    const { [board]: _gone, ...rest } = heldWorkBoards(home, product, chat);
    const next = work === null ? rest : { ...rest, [board]: work };
    if (Object.keys(next).length === 0)
        rmSync(heldWorkPath(home, product, chat), { force: true });
    else
        writeJson(heldWorkPath(home, product, chat), next);
}
/** The chat's board and how it came to it, as status and boards say it. */
export const choiceSaid = (choice, name) => `This chat is in no repository, and works on ${name === null ? `the board ${choice.board}` : `${JSON.stringify(name)} (board ${choice.board})`}, ${choice.how === 'use' ? 'as it picked with boards use' : 'as its check-in\'s paths were all in repositories of that board'}, ${choice.open ? 'kept while its work there is open' : `until ${choice.until} unless it works there again before`}.`;
// A shared MCP server can start outside any repo without workspace metadata.
// Its last resort is a recent hook or shell call for this exact conversation.
const chatRepoPath = (home, product, chat) => {
    const hash = createHash('sha256').update(JSON.stringify(['align/v1/chat-repo', product.id, chat])).digest('base64url').slice(0, 32);
    return join(where(home).chatRepos, hash);
};
export function rememberChatRepo(home, product, chat, here) {
    if (!product.sharedProcess || !isChatId(chat))
        return;
    const file = chatRepoPath(home, product, chat);
    try {
        if (here === null)
            rmSync(file, { force: true });
        else if (here.at !== null)
            writeJson(file, { root: here.at.root, board: here.conn.boardId, repo: here.repo, at: Date.now() });
    }
    catch {
        // An unavailable cache must not prevent the hook or shell call.
    }
}
export function readChatRepo(home, product, chat, now = Date.now()) {
    if (!product.sharedProcess || !isChatId(chat))
        return null;
    const value = readJson(chatRepoPath(home, product, chat));
    if (typeof value !== 'object' || value === null || typeof value.root !== 'string' || !isAbsolute(value.root)
        || typeof value.board !== 'string' || !(value.repo === null || typeof value.repo === 'string')
        || typeof value.at !== 'number' || value.at > now || now - value.at >= 7 * DAY)
        return null;
    return { root: value.root, board: value.board, repo: value.repo, at: value.at };
}
const readSince = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, at]) => typeof at === 'number' && Number.isFinite(at))) : {};
const readListen = (value) => {
    const l = value;
    return typeof l === 'object' && l !== null && typeof l.until === 'number' && isText(l.cwd) && isText(l.member)
        ? { until: l.until, cwd: l.cwd, member: l.member } : null;
};
const readWritten = (value) => {
    const a = value;
    if (typeof a !== 'object' || a === null)
        return null;
    const textOrNull = (v) => v === null || isText(v);
    // wakeOffSince, the relay's time waking went off, absent reads as waking on.
    return isText(a.at) && isText(a.here) && textOrNull(a.model) && textOrNull(a.after) && typeof a.ended === 'boolean' ? { ...a, wakeOffSince: isText(a.wakeOffSince) ? a.wakeOffSince : null } : null;
};
const readShown = (value) => Array.isArray(value) ? value.filter((each) => typeof each === 'object' && each !== null && isText(each.id) && isText(each.at)) : [];
function readChat(value) {
    const c = value;
    if (typeof c !== 'object' || c === null)
        return null;
    const textOrNull = (v) => v === null || isText(v);
    const owed = c.owed;
    const ok = isChatId(c.chat) && isProductId(c.product)
        && textOrNull(c.model) && textOrNull(c.after) && isText(c.startedAt) && isText(c.heardAt) && textOrNull(c.endedAt)
        && textOrNull(c.work)
        && typeof owed === 'object' && owed !== null && typeof owed.rules === 'boolean' && typeof owed.team === 'boolean'
        && textOrNull(c.shownThrough) && Array.isArray(c.held) && c.held.every(isText) && textOrNull(c.lastCall);
    // What a file from before these fields lacks reads as none.
    const lease = c.wake;
    const wake = typeof lease?.claimedAt === 'number' ? { claimedAt: lease.claimedAt } : null;
    const mark = c.turn;
    const turn = (mark?.state === 'working' || mark?.state === 'ended') && typeof mark.at === 'number' ? { state: mark.state, at: mark.at } : null;
    return ok ? { ...c, pendingSources: Array.isArray(c.pendingSources) ? c.pendingSources.filter(isChatId) : [], wake, turn, prompted: Array.isArray(c.prompted) && c.prompted.every(isText) ? c.prompted : [], listen: readListen(c.listen), introducing: isText(c.introducing) ? c.introducing : null, checkedIn: c.checkedIn === true, judgedThrough: isText(c.judgedThrough) ? c.judgedThrough : null, quietHeld: Array.isArray(c.quietHeld) && c.quietHeld.every(isText) ? c.quietHeld : [], met: readMet(c.met), since: readSince(c.since), carried: readCarried(c.carried), agent: readWritten(c.agent), shown: readShown(c.shown), rulesShown: readShown(c.rulesShown) } : null;
}
/** A chat file's `met`: work ids with times; anything else reads as none. */
const readCarried = (value) => {
    const c = value;
    return typeof c === 'object' && c !== null && typeof c.since === 'number' && typeof c.starts === 'object' && c.starts !== null && Object.values(c.starts).every(isText)
        ? { since: c.since, starts: c.starts } : null;
};
const readMet = (value) => Array.isArray(value) ? value.filter((each) => typeof each === 'object' && each !== null && isText(each.work) && isText(each.at)) : [];
/** A new chat's file: everything owed, nothing shown. */
export const newChat = (chat, product, now = new Date().toISOString()) => ({
    chat, product, toolTipSeen: TOOL_TIP.revision, model: null, after: null, startedAt: now, heardAt: now, endedAt: null, work: null, checkedIn: false, agent: null, introducing: null,
    owed: { rules: true, team: true }, rulesShown: [], shownThrough: null, held: [], quietHeld: [], met: [], since: {}, carried: null, shown: [], lastCall: null,
});
export function chatsOf(home, sealer) {
    const dir = where(home).chats(sealer.boardId);
    const pathOf = async (chat) => join(dir, `${await sealer.chatName(chat)}.json`);
    return {
        /** The chat's file, or null where there is none or it will not parse. */
        read: async (chat) => {
            const file = readChat(readJson(await pathOf(chat)));
            return file !== null && file.chat === chat ? file : null;
        },
        /**
         * Reads, changes and writes the chat's file under its lock, for the file work only, never waiting
         * past `deadline` (a hook's). A chat with no file starts from `newChat`. Returns what was written.
         */
        change: async (chat, product, change, options = {}) => {
            const path = await pathOf(chat);
            return withLock(path, (lock) => {
                const before = readChat(readJson(path));
                const after = change(before !== null && before.chat === chat ? before : newChat(chat, product));
                lock.writeJson(path, after, { sync: true });
                return after;
            }, options);
        },
    };
}
/** The files of a board's chats that have a wake registration still running, read without the board's key (wake.ts). */
export function listeningChats(home, boardId, now = Date.now()) {
    const chats = where(home).chats(boardId);
    return namesIn(chats).filter((name) => name.endsWith('.json')).flatMap((name) => {
        const file = readChat(readJson(join(chats, name)));
        return file?.listen && file.listen.until > now && file.endedAt === null ? [file] : [];
    });
}
// ---- Pruning, once a day at most, by whichever call comes first
const DAY = 24 * 60 * 60 * 1000;
// ---- Introducing itself
/** An introduction a chat never finished lapses a day after setup printed it, so later calls stop carrying it. */
export const INTRODUCING_MS = DAY;
export const isIntroducing = (file, now = Date.now()) => file !== null && file.introducing !== null && now - Date.parse(file.introducing) < INTRODUCING_MS;
const introducingPath = (home, boardId) => join(where(home).board(boardId), 'introducing.json');
function readIntroducing(home, boardId) {
    const value = readJson(introducingPath(home, boardId));
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return {};
    const out = {};
    for (const [repo, one] of Object.entries(value)) {
        const o = one;
        if (typeof o === 'object' && o !== null && isChatId(o.chat) && isText(o.since))
            out[repo] = { chat: o.chat, since: o.since };
    }
    return out;
}
/** The chat introducing itself in this repository, as setup left it, if it is not too old. */
export function introducingIn(home, boardId, repo, now = Date.now()) {
    const one = readIntroducing(home, boardId)[repo];
    return one !== undefined && now - Date.parse(one.since) < INTRODUCING_MS ? one.chat : null;
}
/** Setup's mark, or (with `chat` null) its removal once that chat's introduction is whole. */
export function markIntroducing(home, boardId, repo, chat, since = new Date().toISOString()) {
    const path = introducingPath(home, boardId);
    withLock(path, (lock) => {
        const all = readIntroducing(home, boardId);
        if (chat === null)
            delete all[repo];
        else
            all[repo] = { chat, since };
        lock.writeJson(path, all, { sync: true });
    });
}
/**
 * Removes, once a day at most: a chat's file two days after its chat ended (24 hours of silence end a
 * chat whose end nobody said), except either side of an unfinished handoff; `by-process` files whose process is gone; files a write left beside
 * (never a lock: only `withLock` takes one over). The day is kept as the time of the board's `pruned` file.
 */
export function pruneBoard(home, boardId, now = Date.now()) {
    const marker = join(where(home).board(boardId), 'pruned');
    try {
        if (now - statSync(marker).mtimeMs < DAY)
            return false;
    }
    catch {
        // never pruned
    }
    try {
        return withLock(marker, (lock) => {
            lock.writeWhole(marker, '');
            const chats = where(home).chats(boardId);
            const records = namesIn(chats).filter(name => name.endsWith('.json')).map(name => ({ name, file: readChat(readJson(join(chats, name))) }));
            // A deferred source can outlive the process that wrote it. Keep both chat
            // files until they are joined, then let them expire normally.
            const pending = new Set(records.flatMap(({ file }) => file?.pendingSources ?? []));
            for (const { name, file } of records) {
                if (file && (file.pendingSources?.length || pending.has(file.chat)))
                    continue;
                const ended = file === null ? 0 : file.endedAt !== null ? Date.parse(file.endedAt) : Date.parse(file.heardAt) + DAY;
                if (file === null || now - ended > 2 * DAY)
                    lock.remove(join(chats, name));
            }
            const routes = where(home).chatRepos;
            for (const name of namesIn(routes).filter((each) => /^[A-Za-z0-9_-]{32}$/.test(each))) {
                const file = join(routes, name);
                try {
                    const age = now - statSync(file).mtimeMs;
                    if (age < 7 * DAY)
                        continue;
                    const route = readJson(file);
                    // The index is shared across boards. A long-lived host may still
                    // need this mapping even if today's sweep runs on another board.
                    if (route && typeof route === 'object' && 'pid' in route && typeof route.pid === 'number' &&
                        Number.isSafeInteger(route.pid) && route.pid > 0 && 'start' in route &&
                        typeof route.start === 'string' && route.start === processStart(route.pid))
                        continue;
                    // A board choice is valid for 30 days, longer while open (boardChoice).
                    if (route && typeof route === 'object' && 'open' in route &&
                        (route.open === true || age < 30 * DAY))
                        continue;
                    lock.remove(file);
                }
                catch {
                    // Another board may already have pruned this shared index.
                }
            }
            const byProcess = where(home).byProcess(boardId);
            for (const name of namesIn(byProcess).filter((each) => /^\d+$/.test(each))) {
                if (readByProcess(home, boardId, Number(name)) === null)
                    lock.remove(join(byProcess, name));
            }
            for (const dir of [where(home).store(boardId), chats, byProcess, where(home).board(boardId)])
                pruneLeftovers(dir);
            return true;
        }, { waitMs: 0 });
    }
    catch (error) {
        if (error instanceof Busy)
            return false;
        throw error;
    }
}
