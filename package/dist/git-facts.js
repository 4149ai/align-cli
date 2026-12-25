// What git says about the copy of a repository a chat works in: the branch, and how far it is from the
// main branch. Outside a repository there are no facts, and that is not an error. Asked of git each
// time, never remembered.
//
// One person often has several copies of one repository on a computer (git worktrees), and an agent's
// MCP server keeps the folder its product started it in. So which copy the facts come from is found
// for each call (`copyFor`): full paths given in one copy; the copy the open piece of work was
// checked in from; the folder a shell command runs in; where the chat was last placed, by those or by
// its hooks (`placeCopy`, `noteCopy`); else the starting folder.
import { coversPath } from './shared/index.js';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { readJson, where, writeJson } from './home.js';
import { defaultBranch, git, pathIs, repoAt, whichBoard } from './paths.js';
import { isMerged } from './git-evidence.js';
export function gitFacts(root, parts, ready = false) {
    const head = git(root, 'rev-parse', '--verify', '--quiet', 'HEAD');
    const branch = git(root, 'symbolic-ref', '--quiet', 'HEAD')?.replace(/^refs\/heads\//, '') ?? null;
    const known = defaultBranch(root);
    const main = 'ref' in known ? known.at : null;
    const onMain = branch !== null && 'ref' in known && branch === known.branch;
    const facts = { ...(head ? { head } : {}), ...(branch ? { branch } : {}), ...(main ? { main, onMain } : {}) };
    if (!head || !('ref' in known))
        return facts;
    const counts = git(root, 'rev-list', '--left-right', '--count', `${known.ref}...HEAD`)?.split(/\s+/).map(Number);
    if (!counts || counts.length !== 2 || counts.some((n) => !Number.isSafeInteger(n)))
        return facts;
    facts.behind = counts[0];
    facts.ahead = counts[1];
    // Only a scoped check-in on a behind copy needs a tree comparison. Never fetch,
    // run diff drivers, inspect dirty files or treat a missing path as a confirmed move.
    if (facts.behind && parts?.length) {
        const prefixes = parts.map(part => {
            const segments = part.split('/');
            const wildcard = segments.findIndex(segment => /[*?[\]{}]/.test(segment));
            return wildcard < 0 ? part : segments.slice(0, wildcard).join('/');
        });
        const paths = prefixes.every(Boolean) ? [...new Set(prefixes)].map(p => ':(top,literal)' + p) : [];
        const missing = git(root, 'diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--no-renames', '--diff-filter=D', '--name-only', '-z', head, known.ref, '--', ...paths);
        if (missing) {
            const matches = [];
            for (const file of missing.split('\0')) {
                if (file && parts.some(p => file === p || file.startsWith(p + '/') || coversPath(p, file)))
                    matches.push(file);
                if (matches.length === 4)
                    break;
            }
            if (matches.length)
                facts.absentOnMain = matches;
        }
    }
    // A small scoped edit can still deliver a large inherited diff. Compare
    // from the merge base, not tip to tip, and only at a divergent handoff.
    if (ready && facts.ahead && facts.behind) {
        const stat = git(root, 'diff', '--no-ext-diff', '--no-textconv', '--shortstat', `${known.ref}...${head}`, '--');
        if (stat)
            facts.reviewStat = stat;
    }
    return facts;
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
/** The copy a chat's open piece of work was checked in from, by its note on this computer; null where none is kept. */
export function copyOfWork(home, product, chat, work) {
    return readNote(noteOf(home, product, chat))?.work[work] ?? null;
}
/** A plain id's note becomes the named chat's that took it over (on-board.ts `takeOverPlain`): its own copies kept first. */
export function handCopies(home, product, plain, chat, joined) {
    const was = readNote(noteOf(home, product, plain));
    if (was === null)
        return;
    // Keep the source until normal expiry: a relay failure can interrupt the
    // transfer, and a second board may still need these keys.
    changeNote(home, product, chat, (now) => ({ ...(now ?? was), work: { ...was.work, ...now?.work, ...joined } }));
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
 * from (`work`, by id, including work on other boards), and the copy the call placed the chat in
 * itself, by its paths or its shell's folder.
 */
export function placeCopy(home, product, chat, copy, work) {
    if (chat === '')
        return;
    changeNote(home, product, chat, (was) => {
        const kept = { ...was?.work, ...work };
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
 * Resolve every path from the same starting point before selecting a copy. In a shell the caller
 * supplies cwd. In MCP the chat's work or last placement supplies the repository root. Keep that
 * base when a relative path leads to another copy, so sorting won't resolve it a second time from
 * a different directory. Calls without paths still follow the open work.
 */
export function copyFor({ home, product, chat, from, at, paths, work, cwd = at.root }) {
    const note = chat === '' ? null : readNote(noteOf(home, product, chat));
    const saved = work === undefined ? null : note?.work[work] ?? null;
    const ofWork = stillACopy(saved, at);
    const placed = from === 'server' && ofWork === null ? stillACopy(note?.root ?? null, at) : null;
    const start = ofWork !== null && (from === 'server' || paths.length === 0) ? { root: ofWork, by: 'work' }
        : from === 'shell' ? { root: at.root, by: 'shell' }
            : placed === null ? { root: at.root, by: 'start' } : { root: placed, by: note.by };
    // Never silently move relative work to the server's launch folder when a
    // checkout disappears. A previous task's placement also needs confirmation
    // if it conflicts with the host. Current work and hook placement still win.
    if (from === 'server' && paths.some(path => !isAbsolute(path.trim().replace(/^!/, '')))) {
        const missing = saved !== null ? !ofWork : note?.root && !existsSync(note.root);
        const conflict = !ofWork && placed && placed !== at.root && note?.by !== 'hook' && note?.hook !== placed;
        if (missing || conflict) {
            const candidate = missing ? at.root : start.root;
            const branch = git(candidate, 'symbolic-ref', '--short', '--quiet', 'HEAD');
            const why = missing ? 'The remembered copy is unavailable.' : `The previous check-in used a different copy from the host at ${at.root}.`;
            return { confirm: `${why} Relative paths would use ${branch ? 'branch ' + branch : 'a detached checkout'} in ${candidate}. Check in again with absolute paths in the intended copy.` };
        }
    }
    const here = { ...at, root: start.root };
    const roots = new Set();
    let explicit = false;
    for (const given of paths) {
        const path = pathIs(given, { cwd, here, from, kinds: false });
        if (path.in === 'none')
            continue;
        const owner = path.in === 'here' ? here : path.at;
        if (owner.gitDir !== at.gitDir)
            continue;
        roots.add(owner.root);
        if (isAbsolute(given.trim().replace(/^!/, '')) || owner.root !== start.root)
            explicit = true;
    }
    if (roots.size > 1)
        return { unclear: [...roots].sort() };
    return explicit ? { root: [...roots][0], base: start.root, by: 'paths' } : start;
}
/** How many copies of the repository at `root` this computer has: its worktrees. */
export const copiesOf = (root) => (git(root, 'worktree', 'list', '--porcelain') ?? '').split('\n').filter((line) => line.startsWith('worktree ')).length;
/** A saved folder can be replaced or move to a different board between calls. */
export function stillOn(home, root, board, resource) {
    const found = whichBoard(home, root, () => true, false);
    return found.on && found.at.root === root && found.board === board && found.repo === resource;
}
/** Each repository a work touches has its own copy. */
export const copyKey = (work, resource) => `${work}/${resource}`;
/**
 * What git on this computer says, without the network, of a chat's open work in the repository the chat
 * runs in, from the copy the work was checked in from: whether a commit is in that copy's main branch
 * (`landed`) and whether the copy has the main branch checked out (`onMain`). Null where it cannot say.
 * Every route that gives a chat news passes them, so that a merge onto its work reads the same from each.
 */
export function seenByGit(here, chat, from, work) {
    const at = here.at;
    const copy = (resource) => {
        if (at === null || work === undefined || resource !== here.repo)
            return null;
        const found = copyFor({ home: here.home, product: here.product.id, chat, from, at, paths: [], work: copyKey(work, resource) });
        if (!('root' in found))
            return null;
        return found.root === at.root || stillOn(here.home, found.root, here.conn.boardId, resource) ? found.root : null;
    };
    return {
        landed: (resource, commit) => { const root = copy(resource); return root === null ? null : isMerged(root, commit); },
        onMain: (resource) => { const root = copy(resource); return root === null ? null : gitFacts(root).onMain ?? null; },
    };
}
