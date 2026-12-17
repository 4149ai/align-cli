// Who this chat is (CLIENT-STATE.md, section 3): the product's own id for it, read the same way by the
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
import { Busy, namesIn, pruneLeftovers, readJson, where, withLock, writeJson } from './home.js';
import { isProductId } from './product.js';
import { antigravity } from './products/antigravity.js';
import { claudeCode } from './products/claude-code.js';
import { codex } from './products/codex.js';
import { plain } from './products/plain.js';
const BY_ID = {
    'claude-code': claudeCode,
    codex,
    antigravity,
};
export const PRODUCTS = [claudeCode, codex, antigravity];
/** One of the products Align can tell and set up, by its id. */
export const productNamed = (id) => BY_ID[id];
/**
 * The product that runs this process. A hook is told it: setup registers each hook as
 * `align hook <event> --product claude-code` (or `codex`), and that name comes first, so a hook never
 * guesses. Then the name a product's MCP client gave, where the server has one. Then the environment,
 * where exactly one product's signs are there. A name that is no product's, signs of both (Codex
 * started from a shell Claude Code opened) or of none: the plain path.
 */
export function productOf(env, { named, clientName } = {}) {
    if (named)
        return PRODUCTS.find((product) => product.id === named) ?? plain;
    if (clientName) {
        const found = PRODUCTS.find((product) => product.isClient(clientName));
        if (found !== undefined)
            return found;
    }
    const running = PRODUCTS.filter((product) => product.runs(env));
    return running.length === 1 ? running[0] : plain;
}
// ---- Processes
/** When a process started, as an ISO time, or null where that cannot be found out (no `ps -o lstart`). Tells a process from a later one given its number. */
export function processStart(pid) {
    const found = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });
    const time = found.status === 0 ? Date.parse(`${found.stdout.trim()} UTC`) : NaN;
    return Number.isNaN(time) ? null : new Date(time).toISOString();
}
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
 * when nothing stands between (P0, C8).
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
 * The chat's id, in this order: what the call itself carries (a hook's input, a tool call's `_meta`);
 * a thread binding specific to this shell command if the product has one, then
 * the file the session-start hook wrote for the product's own process (`productProcess`), and no other
 * process's, so a hook or a server started through npx or a shell is still the same chat and a chat
 * started inside another's shell is never that one; ALIGN_SESSION, for tests and for a person who sets
 * it; and last the plain path: an id made for the product's process, or, with none, for the nearest
 * process that outlives the command.
 *
 * A tool call that names its chat also leaves the file for the product's process where none is
 * (`keepCallChat`), so that the shell of a chat whose hooks have not run is still that chat.
 *
 * The product's variable in the environment (CLAUDE_CODE_SESSION_ID) is not read. No row of
 * P0-ANSWERS.md shows it right without the file for the server and the shell alike: C5 and C7 show the
 * server's wrong after /clear and on headless --continue, and the shell's alone (C4) would make the
 * server and the shell of one chat two agents.
 */
export function chatOf({ home, boardId, product, handed = {}, env = process.env, ppid = process.ppid }) {
    const fromServer = 'meta' in handed || 'envelope' in handed;
    const said = handed.hook?.chat ?? (fromServer ? product.chatFromMeta(handed.meta, handed.envelope) : null);
    if (isChatId(said)) {
        if (handed.hook === undefined && !product.sharedProcess)
            keepCallChat({ home, boardId, product, chat: said, ppid });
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
    const file = own === null ? null : readByProcess(home, boardId, own);
    if (file !== null)
        return { chat: file.chat, from: 'process', product };
    const named = env.ALIGN_SESSION?.trim();
    if (isChatId(named))
        return { chat: named, from: 'ALIGN_SESSION', product };
    const fromEnv = product.chatFromEnv(env);
    if (isChatId(fromEnv))
        return { chat: fromEnv, from: 'env', product };
    const pid = own ?? outliving(ppid);
    const made = createHash('sha256').update(JSON.stringify(['align/v1/plain-chat', pid, processStart(pid) ?? ''])).digest('base64url').slice(0, 32);
    return { chat: `plain-${made}`, from: 'plain', product };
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
    const model = hook.model ?? earlier?.model ?? null;
    const start = own === null ? null : processStart(own);
    if (own !== null && start !== null)
        writeByProcess(home, boardId, own, { chat: hook.chat, model, start });
    const after = hook.source === 'clear' && earlier !== null && earlier.chat !== hook.chat ? earlier.chat : null;
    const noFile = own === null ? 'no-product-process' : start === null ? 'no-process-start' : null;
    return { chat: hook.chat, model, after, owedRules: hook.source === 'compact', noFile };
}
/**
 * A tool call that named its own chat (Codex's `_meta.sessionId`), where no session-start hook has
 * written the file for the product's process: the server writes it, as the hook would, so that a
 * command the agent runs in its shell is the same chat. Codex runs Align's hooks only once its person
 * trusts them (seen on 0.177.4), and until then this is the only file. A file already there is the
 * hook's, and is kept.
 */
export function keepCallChat({ home, boardId, product, chat, ppid = process.ppid }) {
    if (product.sharedProcess)
        return;
    const own = productProcess(product, ppid);
    if (own === null || readByProcess(home, boardId, own) !== null)
        return;
    const start = processStart(own);
    if (start !== null)
        writeByProcess(home, boardId, own, { chat, model: null, start });
}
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
        else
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
const readWritten = (value) => {
    const a = value;
    if (typeof a !== 'object' || a === null)
        return null;
    const textOrNull = (v) => v === null || isText(v);
    return isText(a.at) && isText(a.here) && textOrNull(a.model) && textOrNull(a.after) && typeof a.ended === 'boolean' ? a : null;
};
const readShown = (value) => Array.isArray(value) ? value.filter((each) => typeof each === 'object' && each !== null && isText(each.id) && isText(each.at)) : [];
function readChat(value) {
    const c = value;
    if (typeof c !== 'object' || c === null)
        return null;
    const textOrNull = (v) => v === null || isText(v);
    const owed = c.owed;
    const work = c.work;
    const ok = isChatId(c.chat) && isProductId(c.product)
        && textOrNull(c.model) && textOrNull(c.after) && isText(c.startedAt) && isText(c.heardAt) && textOrNull(c.endedAt)
        && typeof work === 'object' && work !== null && !Array.isArray(work) && Object.values(work).every(isText)
        && typeof owed === 'object' && owed !== null && typeof owed.rules === 'boolean' && typeof owed.team === 'boolean'
        && textOrNull(c.shownThrough) && Array.isArray(c.held) && c.held.every(isText) && textOrNull(c.lastCall);
    // What a file from before these fields lacks reads as none.
    const pending = c.wake;
    const wake = Array.isArray(pending?.keys) && pending.keys.every(isText) && typeof pending.claimedAt === 'number' && (pending.state === 'claimed' || pending.state === 'queued' || pending.state === 'unknown')
        ? { keys: pending.keys, claimedAt: pending.claimedAt, state: pending.state } : null;
    return ok ? { ...c, wake, introducing: isText(c.introducing) ? c.introducing : null, checkedIn: c.checkedIn === true, agent: readWritten(c.agent), shown: readShown(c.shown), rulesShown: readShown(c.rulesShown) } : null;
}
/** A new chat's file: everything owed, nothing shown. */
export const newChat = (chat, product, now = new Date().toISOString()) => ({
    chat, product, model: null, after: null, startedAt: now, heardAt: now, endedAt: null, work: {}, checkedIn: false, agent: null, introducing: null,
    owed: { rules: true, team: true }, rulesShown: [], shownThrough: null, held: [], shown: [], lastCall: null,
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
// ---- Pruning (CLIENT-STATE.md, section 5), once a day at most, by whichever call comes first
const DAY = 24 * 60 * 60 * 1000;
// ---- Introducing itself (push U9)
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
 * chat whose end nobody said); `by-process` files whose process is gone; files a write left beside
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
            for (const name of namesIn(chats).filter((each) => each.endsWith('.json'))) {
                const file = readChat(readJson(join(chats, name)));
                const ended = file === null ? 0 : file.endedAt !== null ? Date.parse(file.endedAt) : Date.parse(file.heardAt) + DAY;
                if (file === null || now - ended > 2 * DAY)
                    lock.remove(join(chats, name));
            }
            const routes = where(home).chatRepos;
            for (const name of namesIn(routes).filter((each) => /^[A-Za-z0-9_-]{32}$/.test(each))) {
                const file = join(routes, name);
                try {
                    if (now - statSync(file).mtimeMs >= 7 * DAY)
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
