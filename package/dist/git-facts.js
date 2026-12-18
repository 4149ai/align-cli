// What git says about the copy of a repository a chat works in: the branch, and how far it is from the
// main branch. Outside a repository there are no facts, and that is not an error. Asked of git each
// time, never remembered.
//
// One person often has several copies of one repository on a computer (git worktrees), and an agent's
// MCP server keeps the folder its product started it in. So which copy the facts come from is found
// for each call (`copyFor`): full paths given in one copy; the copy the open piece of work was
// checked in from; the folder a shell command runs in; where the chat was last placed, by those or by
// its hooks (`placeCopy`, `noteCopy`); else the starting folder.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { PATTERN } from './shared/index.js';
import { readJson, where, writeJson } from './home.js';
import { git, mainBranch, repoAt } from './paths.js';
export function gitFacts(root) {
    const head = git(root, 'rev-parse', '--verify', '--quiet', 'HEAD');
    const branch = git(root, 'symbolic-ref', '--quiet', '--short', 'HEAD');
    const main = mainBranch(root);
    const onMain = branch !== null && main !== null && (branch === main || main === `origin/${branch}`);
    const facts = { ...(head ? { head } : {}), ...(branch ? { branch } : {}), ...(main ? { main, onMain } : {}) };
    if (!head || !main)
        return facts;
    const counts = git(root, 'rev-list', '--left-right', '--count', `${main}...HEAD`)?.split(/\s+/).map(Number);
    if (!counts || counts.length !== 2 || counts.some((n) => !Number.isSafeInteger(n)))
        return facts;
    return { ...facts, behind: counts[0], ahead: counts[1] };
}
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const noteOf = (home, product, chat) => join(where(home).copies, createHash('sha256').update(JSON.stringify(['align/v1/copy', product, chat])).digest('base64url').slice(0, 32));
const EMPTY = { root: null, by: 'hook', hook: null, work: {} };
function readNote(file) {
    const said = readJson(file);
    if (typeof said !== 'object' || said === null)
        return null;
    const path = (value) => (typeof value === 'string' && isAbsolute(value) ? value : null);
    const work = typeof said.work === 'object' && said.work !== null ? Object.fromEntries(Object.entries(said.work).filter(([, root]) => path(root) !== null)) : {};
    return { root: path(said.root), by: said.by === 'paths' || said.by === 'shell' ? said.by : 'hook', hook: path(said.hook), work };
}
/** Changes a chat's note. A failure changes nothing: an unwritable home must not stop a hook or a call. */
function changeNote(home, product, chat, change) {
    const file = noteOf(home, product, chat);
    try {
        const was = readNote(file);
        const next = change(was);
        if (next !== null)
            writeJson(file, next);
        else if (was !== null && Date.now() - statSync(file).mtimeMs > DAY_MS)
            utimesSync(file, new Date(), new Date()); // in use: the sweep keeps it
        if (was === null && next !== null)
            sweepNotes(home);
    }
    catch {
        // As above.
    }
}
/**
 * Notes the folder a chat's step ran in, from its hook. A subagent's steps are not the chat's: one may
 * run in a worktree of its own. The first hook after a placement by a check-in only records its folder.
 */
export function noteCopy(home, product, chat, at, subagent) {
    if (chat === null || chat === '' || subagent !== null)
        return;
    changeNote(home, product, chat, (was) => was?.hook === at.root ? null
        : was !== null && was.hook === null && was.root !== null ? { ...was, hook: at.root }
            : { ...(was ?? EMPTY), root: at.root, by: 'hook', hook: at.root });
}
/**
 * After a check-in: the copy each of the chat's open pieces of work in this repository was checked in
 * from (`work`, by id; pieces no longer held are dropped), and the copy the call placed the chat in
 * itself, by its paths or its shell's folder.
 */
export function placeCopy(home, product, chat, copy, work, held) {
    if (chat === '')
        return;
    changeNote(home, product, chat, (was) => {
        const kept = Object.fromEntries(Object.entries({ ...was?.work, ...work }).filter(([id]) => held.includes(id)));
        const by = copy.by === 'paths' || copy.by === 'shell' ? copy.by : null;
        const next = { ...(was ?? EMPTY), work: kept, ...(by === null ? {} : { root: copy.root, by }) };
        return JSON.stringify(next) === JSON.stringify(was) ? null : next;
    });
}
function sweepNotes(home) {
    const folder = where(home).copies;
    if (!existsSync(folder))
        return;
    for (const name of readdirSync(folder)) {
        const path = join(folder, name);
        if (Date.now() - statSync(path).mtimeMs > WEEK_MS)
            rmSync(path, { force: true });
    }
}
/** `root`, while it is still a copy of the repository at `at`. */
function stillACopy(root, at) {
    if (root === null || !existsSync(root))
        return null;
    const now = repoAt(root);
    return now !== null && now.root === root && now.gitDir === at.gitDir ? now.root : null;
}
/**
 * Which copy of the repository at `at` a call is about. Full paths in copies of it come first, since
 * they name the work itself; paths in two copies are unclear, and the reply says so. Then the copy the
 * open piece of work (`work`) was checked in from; then a shell command's own folder, which `at`
 * already is; then where the chat was last placed; else `at`, as `start`.
 */
export function copyFor({ home, product, chat, from, at, paths, work }) {
    const roots = new Set();
    for (const given of paths) {
        const body = given.trim().replace(/^!/, '');
        const plain = body.search(PATTERN) < 0 ? body : body.slice(0, body.search(PATTERN));
        if (!isAbsolute(plain))
            continue;
        const owner = repoAt(plain);
        if (owner !== null && owner.gitDir === at.gitDir)
            roots.add(owner.root);
    }
    if (roots.size > 1)
        return { unclear: [...roots].sort() };
    if (roots.size === 1)
        return { root: [...roots][0], by: 'paths' };
    const note = chat === '' ? null : readNote(noteOf(home, product, chat));
    const ofWork = work === undefined ? null : stillACopy(note?.work[work] ?? null, at);
    if (ofWork !== null)
        return { root: ofWork, by: 'work' };
    if (from === 'shell')
        return { root: at.root, by: 'shell' };
    const placed = stillACopy(note?.root ?? null, at);
    return placed !== null ? { root: placed, by: note.by } : { root: at.root, by: 'start' };
}
/** How many copies of the repository at `root` this computer has: its worktrees. */
export const copiesOf = (root) => (git(root, 'worktree', 'list', '--porcelain') ?? '').split('\n').filter((line) => line.startsWith('worktree ')).length;
