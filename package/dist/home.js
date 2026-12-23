// What the client keeps under ~/.align, and the two ways a file there is
// written: replaced whole, by a file written beside it and renamed over it; and, for a file that is
// read, changed and written, under that file's lock, for the file work only. The lock's work is a
// plain function. Board locks never span a network call. A separate update
// lock spans the bounded npm installation to serialize concurrent upgrades.
//
//   device                     the computer's token
//   device-relay               the origin of the relay that issued it: the token goes nowhere else (relay.ts)
//   linking                    a code being linked, until it is
//   link.html                  the page that opens the welcome page (or /link) with the code, for as long as the code at most
//   waiting                    a setup waiting on its person: how it was run, a join's link, a board made before linking (setup.ts)
//   repos                      { path of the git folder → { board, repo, root } }: setup's record of its own init and join, read only where neither the default branch nor the working tree holds .align-board
//   adapters                   which products are set up
//   feedback.json              { askedAt, off }
//   feedback.log               what was sent, newest last
//   app-config.json            the app config as the relay last gave it, with when, where from, its revision and hash (app-config.ts)
//   app-config.log             one line for each time setup asked for it, newest last
//   boards/{board}/join        the join link: this is the key
//   boards/{board}/store/      the board's blobs, as ciphertext (store.ts)
//   boards/{board}/chats/      one file a chat (chat.ts)
//   boards/{board}/by-process/ the chat's id for a product's process (chat.ts)
//   boards/{board}.{id}.{time}.gone/  a board this computer was told to forget, set aside whole and deleted seven days on
//
// Every folder is 0700 and every file 0600. Nothing decrypted is ever written here.
//
// The first client kept its own layout in the same folder ({board}/join, {board}/board,
// {board}/sessions); this one is under boards/, so the two never touch.
import { closeSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, chmodSync, writeFileSync, writeSync } from 'node:fs';
import { hostname } from 'node:os';
import { lockStart, reusedPid } from './process-start.js';
import { dirname, join } from 'node:path';
import { isBytes32, isId, newId } from './shared/index.js';
export const DEFAULT_RELAY = 'https://align.4149.ai';
/** Something only a person or the agent can put right, in words for them. */
export class Problem extends Error {
}
export const homeAt = (root) => ({ root });
/** Where each thing is. A board's id is checked before it names a folder. */
export const where = (home) => {
    const at = (...parts) => join(home.root, ...parts);
    const board = (boardId) => {
        if (!isId(boardId))
            throw new Error('not a board id');
        return at('boards', boardId);
    };
    return {
        device: at('device'),
        deviceRelay: at('device-relay'),
        account: at('account'),
        linking: at('linking'),
        // What a setup from the shell left waiting on a person's approval, which `align intro` carries on.
        waiting: at('waiting'),
        repos: at('repos'),
        adapters: at('adapters'),
        feedback: at('feedback.json'),
        feedbackLog: at('feedback.log'),
        appConfig: at('app-config.json'),
        appConfigLog: at('app-config.log'),
        boards: at('boards'),
        chatRepos: at('chats'),
        // The copy of a repository each chat's latest step ran in, as its hooks note it (git-facts.ts).
        copies: at('copies'),
        // The patch id of each main-branch commit read for a squash, by commit (git-evidence.ts, `mergesOf`).
        patchIds: at('patch-ids.json'),
        board,
        join: (boardId) => join(board(boardId), 'join'),
        store: (boardId) => join(board(boardId), 'store'),
        chats: (boardId) => join(board(boardId), 'chats'),
        byProcess: (boardId) => join(board(boardId), 'by-process'),
    };
};
/** A file's text, or null where there is none. */
export function readText(path) {
    try {
        return readFileSync(path, 'utf8');
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return null;
        throw error;
    }
}
/** What a JSON file holds; `missing` where there is none, `broken` where it does not parse. */
export function readJson(path) {
    const text = readText(path);
    if (text === null)
        return MISSING;
    try {
        return JSON.parse(text);
    }
    catch {
        return BROKEN;
    }
}
export const MISSING = Symbol('missing');
export const BROKEN = Symbol('broken');
const folder = (path) => {
    mkdirSync(path, { recursive: true, mode: 0o700 });
    chmodSync(path, 0o700);
};
/**
 * Replaces a file whole: written beside it, then renamed over it, so a reader sees the old file or the
 * new one and never half of one. The file beside is new ('wx'): one already there could be open to
 * someone else.
 */
export function writeWhole(path, text, { sync = false, guard } = {}) {
    folder(dirname(path));
    const beside = `${path}.${newId()}.new`;
    try {
        const fd = openSync(beside, 'wx', 0o600);
        try {
            writeSync(fd, text);
            if (sync)
                fsyncSync(fd);
        }
        finally {
            closeSync(fd);
        }
        guard?.();
        renameSync(beside, path);
    }
    catch (error) {
        rmSync(beside, { force: true });
        throw error;
    }
}
export const writeJson = (path, value, options) => writeWhole(path, `${JSON.stringify(value)}\n`, options);
/** A write that failed because this home cannot be written: read-only, not this user's, full. Treated as `Busy` is: what was read is still the reply. */
export const isUnwritable = (error) => ['EROFS', 'EACCES', 'ENOSPC', 'EPERM'].includes(error?.code ?? '');
/** The names in a folder; none if it is not there, since another process may have just removed it. */
export function namesIn(path) {
    try {
        return readdirSync(path);
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return [];
        throw error;
    }
}
// ---- The lock
/** Another process held the lock for longer than the caller would wait, or took it over. */
export class Busy extends Error {
}
/** How long a lock may stand before it is taken as left by a process that stopped: file work takes milliseconds. */
const STALE_MS = 10_000;
/** This computer, in a holder's line: a lock on a shared folder from another computer is judged by its age alone. */
const HOST = encodeURIComponent(hostname());
const isRunning = (pid) => {
    if (!Number.isSafeInteger(pid) || pid <= 0)
        return false;
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code === 'EPERM'; // running, but another user's
    }
};
/** A lock's text and age, or null where there is none. */
function lockAt(lock) {
    try {
        return { text: readFileSync(lock, 'utf8'), age: Date.now() - statSync(lock).mtimeMs };
    }
    catch {
        return null;
    }
}
/**
 * Whether a lock is held: younger than a lock ever needs to be, and, if this computer's, its process
 * runs. A lock just made can read a fraction of a millisecond in the future (a file's time is finer than
 * `Date.now()`), so a small negative age is young; one further ahead than a lock ever stands (a clock
 * set back) is not.
 */
function isHeld({ text, age }, staleMs, owner) {
    const [host, pid, , start] = text.trim().split(' ');
    // An awaited call can outlast the lease. Only a known different start proves PID reuse.
    if (owner && host === HOST) {
        if (!isRunning(Number(pid)))
            return false;
        if (!start || (owner.held?.text === text && performance.now() < owner.held.retryAt))
            return true;
        const live = lockStart(Number(pid));
        if (live !== null && reusedPid(start, live))
            return false;
        // Retry an inconclusive lookup sooner. Never cache a stale verdict across a failed rename.
        owner.held = { text, retryAt: performance.now() + (live === null ? 250 : 2000) };
        return true;
    }
    if (!(Math.abs(age) < staleMs))
        return false;
    return host !== HOST || isRunning(Number(pid));
}
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/**
 * One try at the lock: true if taken. A lock left by a process that stopped is moved aside and the next
 * try takes it. What was moved aside is compared with what was judged stale: if it is not the same, a
 * process took the lock in between, and it is left aside, never linked back, so the lock never has two
 * holders: the process whose lock went finds so at its next guard and gives way as `Busy`.
 */
function tryTake(lock, mine, staleMs, owner) {
    try {
        linkSync(mine, lock); // fails if the lock is there, and is never seen half-written
        return true;
    }
    catch (error) {
        if (error.code !== 'EEXIST')
            throw error;
    }
    const judged = lockAt(lock);
    if (judged === null || isHeld(judged, staleMs, owner))
        return false;
    const aside = `${mine}.old`;
    try {
        renameSync(lock, aside);
    }
    catch {
        return false; // another process moved it first
    }
    if (readText(aside) === judged.text)
        rmSync(aside, { force: true });
    return false;
}
/**
 * Runs `work` holding the lock of `path` (the file `path.lock`), and lets go after. Keep relay calls
 * outside the lock. Waits at most
 * `waitMs`, and not past `deadline`, for another process to let go, then throws `Busy`.
 */
export function withLock(path, work, { waitMs = 2000, deadline, staleMs = STALE_MS } = {}) {
    const lock = `${path}.lock`;
    folder(dirname(lock));
    const mine = `${lock}.${newId()}`;
    const holder = `${HOST} ${process.pid} ${newId()}\n`;
    writeFileSync(mine, holder, { mode: 0o600, flag: 'wx' });
    try {
        const until = Math.min(Date.now() + waitMs, deadline ?? Infinity);
        for (let wait = 1; !tryTake(lock, mine, staleMs); wait = Math.min(wait * 2, 25)) {
            if (Date.now() >= until)
                throw new Busy(`${lock} is held by another process`);
            pause(Math.max(0, Math.min(wait, until - Date.now())));
        }
    }
    finally {
        rmSync(mine, { force: true });
    }
    const stillMine = () => readText(lock) === holder;
    const guard = () => {
        if (!stillMine())
            throw new Busy(`${lock} was taken from this process`);
    };
    const held = {
        stillMine,
        guard,
        writeJson: (file, value, options) => writeJson(file, value, { ...options, guard }),
        writeWhole: (file, text, options) => writeWhole(file, text, { ...options, guard }),
        remove: (file) => {
            guard();
            rmSync(file, { force: true });
        },
    };
    try {
        return work(held);
    }
    finally {
        if (stillMine())
            rmSync(lock, { force: true });
    }
}
let ownStart;
/**
 * As `withLock`, for work that awaits relay calls: takes the lock of `path`, waiting at most `waitMs` for
 * another process to let go, and gives back the call that lets go. Local holders are checked by process identity.
 * Only a remote holder expires after `staleMs`.
 */
export async function takeLock(path, { waitMs = 30_000, staleMs = 60_000 } = {}) {
    const lock = `${path}.lock`;
    folder(dirname(lock));
    const mine = `${lock}.${newId()}`;
    ownStart ??= lockStart(process.pid);
    const holder = `${HOST} ${process.pid} ${newId()}${ownStart ? ' ' + ownStart : ''}\n`;
    writeFileSync(mine, holder, { mode: 0o600, flag: 'wx' });
    try {
        const owner = {};
        const until = Date.now() + waitMs;
        for (let wait = 5; !tryTake(lock, mine, staleMs, owner); wait = Math.min(wait * 2, 100)) {
            if (Date.now() >= until)
                throw new Busy(`${lock} is held by another process`);
            await new Promise((done) => setTimeout(done, wait));
        }
    }
    finally {
        rmSync(mine, { force: true });
    }
    return () => {
        if (readText(lock) === holder)
            rmSync(lock, { force: true });
    };
}
/** Files left beside by a write that stopped, in a folder: removed (pruning). A lock is never touched here: only `withLock` takes one over. */
export function pruneLeftovers(path) {
    for (const name of namesIn(path)) {
        if (!/\.(new|old)$|\.lock\.[\w-]+$/.test(name))
            continue;
        const full = join(path, name);
        try {
            const age = Date.now() - statSync(full).mtimeMs;
            if (age > STALE_MS)
                rmSync(full, { force: true });
        }
        catch {
            // gone meanwhile
        }
    }
}
// ---- The two secrets, which only these files hold
/** The computer's token, from `device`, and the origin of the relay that issued it, from `device-relay`; null without both. */
export function deviceOf(home) {
    const token = readText(where(home).device)?.trim();
    const relay = readText(where(home).deviceRelay)?.trim();
    return isBytes32(token) && relay ? { token, relay } : null;
}
/** Keeps a newly linked computer's token, and the relay that issued it, flushed to the disk before each rename. */
export function saveDevice(home, token, relay) {
    writeWhole(where(home).device, `${token}\n`, { sync: true });
    writeWhole(where(home).deviceRelay, `${new URL(relay).origin}\n`, { sync: true });
}
/** The account this computer is linked to, by its id, as the relay said it at linking; null where it was never noted. */
export function accountOf(home) {
    const value = readJson(where(home).account);
    return typeof value === 'object' && value !== null && typeof value.uid === 'string' && value.uid !== '' ? value.uid : null;
}
/** Notes the account's id, which every entry's author carries. Not a secret: the relay knows it, and members.json holds every member's. */
export const saveAccount = (home, uid) => writeJson(where(home).account, { uid });
/** The board's join link, from its `join`, or null. It holds the key: only seal.ts reads what is after #. */
export const joinLinkOf = (home, boardId) => readText(where(home).join(boardId))?.trim() || null;
/** Keeps a board's join link, flushed to the disk before the rename. */
export const saveJoinLink = (home, boardId, joinLink) => writeWhole(where(home).join(boardId), `${joinLink}\n`, { sync: true });
/**
 * The join links a setup waiting on its person keeps in `waiting` (setup.ts): a teammate's, for a join,
 * and the board made here before linking, so that the welcome page's link can hold its key
 * (`made`). For what must never leave: the key check and feedback.
 */
export function linksWaiting(home) {
    const value = readJson(where(home).waiting);
    if (typeof value !== 'object' || value === null)
        return [];
    return [value.link, value.made].filter((each) => typeof each === 'string' && each !== '');
}
/** The boards this computer holds a key for. */
export const boardsHeld = (home) => namesIn(where(home).boards).filter((name) => isId(name) && joinLinkOf(home, name) !== null);
/** How long a forgotten board's folder is kept set aside before it is deleted. */
export const FORGOTTEN_MS = 7 * 24 * 60 * 60 * 1000;
/** A folder set aside by `forgetBoard`, with the time it was set aside. One without a time is an older client's, which meant to delete it at once. */
const SET_ASIDE = /^[\w-]+\.[\w-]+(?:\.(\d+))?\.gone$/;
/**
 * Forgets a board (THREAT-MODEL.md: when the relay says the board is gone or the account is not in
 * it): its folder, with the join link, the store, the chats and their by-process files, is renamed
 * aside in one step, so no process finds half a board and the board stops working here at once: no
 * call finds its key again. The folder set aside is kept seven days and then deleted by a later call
 * (`sweepForgotten`), so that one wrong answer from the relay does not destroy the only copy of a key.
 * Until then a person can put it back by hand, by renaming it to the board's id.
 */
export function forgetBoard(home, boardId, now = Date.now()) {
    const folderOf = where(home).board(boardId);
    sweepForgotten(home, now);
    try {
        renameSync(folderOf, `${folderOf}.${newId()}.${now}.gone`);
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return;
        throw error;
    }
}
/**
 * Deletes the folders `forgetBoard` set aside seven days ago or more. Every call runs it (`hereFor`),
 * whatever boards this computer still holds. A time further than seven days ahead is a clock that was
 * wrong, and counts as due. A folder that cannot be deleted now is left for the next call.
 */
export function sweepForgotten(home, now = Date.now()) {
    try {
        const boards = where(home).boards;
        for (const name of namesIn(boards)) {
            const found = SET_ASIDE.exec(name);
            if (found === null)
                continue;
            if (found[1] !== undefined && Math.abs(now - Number(found[1])) < FORGOTTEN_MS)
                continue;
            rmSync(join(boards, name), { recursive: true, force: true });
        }
    }
    catch {
        // A home that cannot be read or written just now: the next call tries again.
    }
}
