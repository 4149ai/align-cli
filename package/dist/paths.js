// Which repository a command is in, which board and which repository of the board that is, and what a
// path means (CLIENT-STATE.md, section 6). The owner, 2026-12-13: "file names and file paths… make
// sure you handle and have considered the case of what happens when a user changes those."
//
// - A repository is an id, held in its committed `.align-board` beside the board's. Its name and
//   address are labels. So renaming it, moving its folder, changing its remote, cloning it twice,
//   opening a worktree or forking it changes nothing stored.
// - `repos` in ~/.align is a cache of what each repository's file says, keyed by its git folder, and
//   is never trusted over the file.
// - A path is stored relative to its repository's root, with `/` between names, no `./`, no trailing
//   `/`, in the case it was given. A relative path is taken from where the command runs, in the shell,
//   and from the repository's root, in the server; an absolute path or one through a link is resolved
//   first. A path in another repository is that repository's.
//
// Writing `.align-board` is setup's (pushes U5 and U8); this file only reads it.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { LIMITS, PATTERN, isId, sameAddress } from './shared/index.js';
import { MISSING, readJson, where, writeJson } from './home.js';
export const BOARD_FILE = '.align-board';
/** The files setup writes in a repository, at its root. */
export const SETUP_FILES = [BOARD_FILE, 'AGENTS.md', 'CLAUDE.md'];
/**
 * Whether `name`, at the repository's root, is a link whose real path is outside the repository, or
 * a link to nothing. A repository comes from others: one that commits `.align-board` or `AGENTS.md`
 * as a link to a file in the person's home must not have Align write there (review of U8). Setup
 * refuses such a repository before it changes anything, and the file is not read.
 */
export function linkedOut(root, name) {
    const path = join(root, name);
    try {
        if (!lstatSync(path).isSymbolicLink())
            return false;
    }
    catch {
        return false; // not there
    }
    try {
        const real = realpathSync.native(path);
        const inside = realpathSync.native(root);
        return real !== inside && !real.startsWith(`${inside}${sep}`);
    }
    catch {
        return true; // a link to nothing: writing would make its target, wherever it points
    }
}
/** Windows is not supported (CLIENT-STATE.md, section 6); the words the client says. Null elsewhere. */
export const unsupported = (platform = process.platform) => platform === 'win32' ? 'Align does not run on Windows yet. Use it from macOS or Linux, or from WSL.' : null;
/** Git, in a folder: its output, or null when git is missing, this is not a repository, or git says no. */
export function git(cwd, ...args) {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 10_000, maxBuffer: 32 * 1024 * 1024 });
    return result.status === 0 ? result.stdout.trim() : null;
}
/** The innermost repository above a folder: a nested repository or a submodule is its own. Null outside every one. */
export function repoAt(folder) {
    let from = folder;
    while (!existsSync(from) && dirname(from) !== from)
        from = dirname(from);
    if (!statSync(from).isDirectory())
        from = dirname(from); // a file: the folder it is in
    const said = git(from, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir');
    const [root, gitDir] = said?.split('\n') ?? [];
    if (!root || !gitDir)
        return null;
    return { root: realpathSync.native(root), gitDir: realpathSync.native(gitDir) };
}
/** Every line but comments is `name: value`, with a short lower-case name. A later client may add lines; they are let through. */
const FIELD = /^[a-z][a-z0-9-]{0,29}:\s*\S.*$/;
const MOST_BYTES = 1024;
/** The repository's file, read as untrusted text, since it comes with the repository: two ids, or nothing. */
export function readBoardFile(root) {
    const path = join(root, BOARD_FILE);
    const malformed = { problem: `${BOARD_FILE} at the root of this repository does not name an Align board, so it was ignored.` };
    if (linkedOut(root, BOARD_FILE))
        return { problem: `${BOARD_FILE} at the root of this repository is a link to a file outside it, so it was not read.` };
    if (!existsSync(path))
        return null;
    let text;
    try {
        if (!statSync(path).isFile() || statSync(path).size > MOST_BYTES)
            return malformed;
        text = readFileSync(path, 'utf8');
    }
    catch {
        return malformed;
    }
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'));
    if (!lines.every((line) => FIELD.test(line) && !/\p{C}/u.test(line)))
        return malformed;
    const one = (name) => {
        const found = lines.filter((line) => line.startsWith(`${name}:`));
        if (found.length === 0)
            return null;
        const value = found.length === 1 ? new RegExp(`^${name}:\\s*(\\S+)$`).exec(found[0])?.[1] : undefined;
        return value !== undefined && isId(value) ? value : undefined;
    };
    const board = one('board');
    const repo = one('repo');
    if (typeof board !== 'string' || repo === undefined)
        return malformed;
    return { board, repo };
}
export function readRepos(home) {
    const value = readJson(where(home).repos);
    if (value === MISSING || typeof value !== 'object' || value === null || Array.isArray(value))
        return {};
    const out = {};
    for (const [gitDir, entry] of Object.entries(value)) {
        const e = entry;
        if (typeof e === 'object' && e !== null && isId(e.board) && isId(e.repo) && typeof e.root === 'string')
            out[gitDir] = e;
    }
    return out;
}
/**
 * Notes what a repository's file says, for when the file goes. Whole, as a cache: what the file says
 * always wins. Not under a lock: two processes noting two repositories at once can lose one entry, and
 * that is harmless, since the file is read first every time and the next command in that repository
 * notes it again.
 */
export function cacheRepo(home, repo, entry) {
    const all = readRepos(home);
    const now = { ...entry, root: repo.root };
    const before = all[repo.gitDir];
    if (before?.board === now.board && before.repo === now.repo && before.root === now.root)
        return;
    writeJson(where(home).repos, { ...all, [repo.gitDir]: now });
}
export function whichBoard(home, folder, held) {
    const at = repoAt(folder);
    if (at === null)
        return { on: false, why: 'no-repository' };
    const file = readBoardFile(at.root);
    const cached = readRepos(home)[at.gitDir] ?? null;
    const usable = cached !== null && held(cached.board) ? cached : null;
    if (file !== null && 'board' in file) {
        if (held(file.board)) {
            const repo = file.repo ?? (cached?.board === file.board ? cached.repo : null);
            if (repo !== null)
                cacheRepo(home, at, { board: file.board, repo });
            return { on: true, board: file.board, repo, at, note: null };
        }
        if (usable !== null)
            return { on: true, board: usable.board, repo: usable.repo, at, note: 'board-not-held' };
        return { on: false, why: 'board-not-held', board: file.board };
    }
    if (usable !== null)
        return { on: true, board: usable.board, repo: usable.repo, at, note: file === null ? 'file-missing' : 'file-malformed' };
    return { on: false, why: 'no-board' };
}
/** This clone's remote address (origin, else the first remote), or null. */
export function remoteOf(root) {
    const named = git(root, 'remote')?.split('\n').filter(Boolean) ?? [];
    const remote = named.includes('origin') ? 'origin' : named[0];
    return remote === undefined ? null : git(root, 'remote', 'get-url', remote);
}
/**
 * What a remote's address may show of itself on the board: https only, with no user name, token,
 * query or fragment, its trailing `/` and `.git` aside (row k). An ssh address, `git@host:o/r` or
 * `ssh://git@host:2222/o/r`, shows as `https://host/o/r`: an ssh port is no https port.
 */
export function shownUrl(remote) {
    if (remote === null)
        return undefined;
    const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(remote);
    try {
        const given = new URL(scp === null ? remote : `ssh://${scp[1]}/${scp[2]}`);
        const host = given.protocol === 'ssh:' ? given.hostname : given.protocol === 'https:' ? given.host : null;
        if (host === null || host === '')
            return undefined;
        const path = given.pathname.replace(/\/+$/, '').replace(/\.git$/, '');
        const shown = `https://${host}${path}`;
        return shown.length <= LIMITS.repositoryUrl ? shown : undefined;
    }
    catch {
        return undefined;
    }
}
/**
 * A repository's labels on the board, from this clone: its address as `shownUrl` gives it, and its
 * name, the address's last part, or the folder's name where there is no address. Labels only: the
 * repository is its id.
 */
export function labelsOf(root) {
    const url = shownUrl(remoteOf(root));
    const last = url === undefined ? '' : (new URL(url).pathname.split('/').filter(Boolean).pop() ?? '');
    const name = (last || basename(root)).slice(0, LIMITS.repositoryName);
    return { name, ...(url === undefined ? {} : { url }) };
}
/**
 * The board's repositories this clone may be, for a file with no `repo` line: by its remote's
 * address as the board shows it (`shownUrl`, so an ssh clone and an https clone of one repository
 * are the same), compared without case; then, where there is no remote or it has no web address (a
 * clone of a folder on this computer), by its folder's name. Two that match are put to the person
 * once.
 */
export function findRepository(clone, repositories) {
    const shown = shownUrl(clone.remote);
    if (shown !== undefined)
        return repositories.filter((each) => each.url !== undefined && sameAddress(each.url, shown));
    const name = clone.name.normalize('NFC').toLowerCase();
    return repositories.filter((each) => each.name.normalize('NFC').toLowerCase() === name);
}
/**
 * Whether the file was copied here from another repository: its `repo` id is one the board has with
 * another web address than this clone's. The client then writes nothing and puts it to the person
 * once: this is that repository moved, or another repository to add to the board. A clone with no
 * remote, or one with no web address (a clone of a folder on this computer), is taken at its word.
 */
export function copiedHere(repository, remote) {
    const shown = shownUrl(remote);
    return repository.url !== undefined && shown !== undefined && !sameAddress(repository.url, shown);
}
/** What a path left out means, in words for the agent. */
export const PATH_LEFT_OUT = {
    'no-repository': 'is in no repository',
    empty: 'is empty',
    climbs: 'climbs out of its repository with "..", so it names no path in it',
    'no-board': 'is in a repository on no board',
    'other-board': 'is in a repository on another board',
    'outside-named': 'is not inside the repository you named in repo',
    'named-not-here': 'is a full path, and this computer does not know where the repository you named in repo is: give it relative to that repository\'s root',
};
/** `/` between names, no `./`, no trailing `/`. */
const tidy = (path) => path.split(sep).join('/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
/**
 * The path with each link resolved, for the deepest part of it that is there, in the disk's own spelling
 * (`realpathSync.native`: a path given in another case, or another Unicode form, on a disk that does not
 * tell them apart, comes back as the disk has it); the rest as given.
 */
function resolveLinks(absolute) {
    let there = absolute;
    const rest = [];
    while (!existsSync(there) && dirname(there) !== there) {
        rest.unshift(there.slice(dirname(there).length).replace(/^[/\\]+/, ''));
        there = dirname(there);
    }
    return join(realpathSync.native(there), ...rest);
}
/**
 * What a path means, from a command run in `cwd`, in the repository at `here`. `from`: `shell` takes a
 * relative path from `cwd`; `server` takes it from the repository's root.
 */
export function pathIs(given, { cwd, here, from }) {
    const trimmed = given.trim();
    const away = trimmed.startsWith('!') ? '!' : '';
    const body = trimmed.slice(away.length);
    if (body === '')
        return { in: 'none', why: 'empty' };
    const at = body.search(PATTERN);
    const plainPart = at < 0 ? body : body.slice(0, body.lastIndexOf('/', at) + 1);
    const pattern = at < 0 ? '' : body.slice(plainPart.length);
    const base = from === 'shell' ? cwd : here.root;
    const absolute = resolveLinks(resolve(base, plainPart === '' ? '.' : plainPart));
    const inside = (root) => absolute === root || absolute.startsWith(`${root}${sep}`);
    const relativeTo = (root) => tidy([relative(root, absolute), pattern].filter(Boolean).join('/'));
    // A nested repository or a submodule inside this one is its own.
    const owner = inside(here.root) && absolute !== here.root ? repoAt(absolute) : inside(here.root) ? here : repoAt(absolute);
    if (owner === null)
        return { in: 'none', why: 'no-repository' };
    const path = relativeTo(owner.root);
    // Never stored: a path that climbs out of its repository, as a pattern can after its first `*`.
    if (path.split('/').includes('..'))
        return { in: 'none', why: 'climbs' };
    if (owner.root === here.root)
        return { in: 'here', path: away + path };
    return { in: 'other', at: owner, path: away + path };
}
/** Whether a path the caller holds is absolute, which is never stored. */
export const isStored = (path) => !isAbsolute(path) && !path.startsWith('./') && !path.endsWith('/');
/**
 * The paths given to one call, by the repository of the board they are in: this one's by its id, and
 * another repository on the same board by its own. A path in a repository on no board, or on another
 * board, or in no repository, is left out, and the reply says so.
 */
export function sortPaths(given, context) {
    const byRepo = new Map();
    const leftOut = [];
    const add = (repo, path) => byRepo.set(repo, [...(byRepo.get(repo) ?? []), path]);
    for (const path of given) {
        const is = pathIs(path, context);
        if (is.in === 'here')
            add(context.repo, is.path);
        else if (is.in === 'none')
            leftOut.push({ path, why: is.why });
        else {
            const file = readBoardFile(is.at.root);
            if (file === null || !('board' in file) || file.repo === null)
                leftOut.push({ path, why: 'no-board' });
            else if (file.board !== context.board)
                leftOut.push({ path, why: 'other-board' });
            else
                add(file.repo, is.path);
        }
    }
    return { byRepo, leftOut };
}
/**
 * The paths given to one call that names its repository (`repo`): every path is that repository's. A
 * relative one is taken from its root, never from the folder the call runs in; a full one must lie
 * inside it, where this computer knows its folder (`root`), and is left out otherwise.
 */
export function sortPathsIn(given, { repo, root }) {
    const paths = [];
    const leftOut = [];
    for (const path of given) {
        const trimmed = path.trim();
        const away = trimmed.startsWith('!') ? '!' : '';
        const body = trimmed.slice(away.length);
        if (root !== null) {
            const is = pathIs(path, { cwd: root, here: { root, gitDir: '' }, from: 'server' });
            if (is.in === 'here')
                paths.push(is.path);
            else
                leftOut.push({ path, why: is.in === 'none' && is.why !== 'no-repository' ? is.why : 'outside-named' });
        }
        else if (body === '')
            leftOut.push({ path, why: 'empty' });
        else if (isAbsolute(body))
            leftOut.push({ path, why: 'named-not-here' });
        else {
            const stored = tidy(body.replaceAll('\\', '/'));
            if (stored.split('/').includes('..'))
                leftOut.push({ path, why: 'climbs' });
            else
                paths.push(away + (stored === '.' ? '' : stored));
        }
    }
    return { byRepo: paths.length === 0 ? new Map() : new Map([[repo, paths]]), leftOut };
}
// ---- When a folder moved, and when work merged (asked of git, never remembered)
/** The branch the repository calls its main one: origin's HEAD where it is known, else main or master, else null. */
export function mainBranch(root) {
    const said = git(root, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD');
    if (said)
        return said;
    for (const name of ['main', 'master'])
        if (git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${name}`) !== null)
            return name;
    return null;
}
/**
 * Where a folder of a place went, when it is not there: in `ref` (the main branch where known) or in
 * the checkout. Null when it is there, or git cannot say where its files went. Found from the commit
 * that last touched it, by rename detection: the new folder most of its files moved into.
 */
export function movedTo(root, folder, ref = mainBranch(root)) {
    const there = ref === null ? existsSync(join(root, folder)) : git(root, 'ls-tree', '-d', '--name-only', ref, '--', folder) === folder;
    if (there)
        return { there: true };
    const last = git(root, 'log', '-1', '--format=%H', ...(ref === null ? [] : [ref]), '--', folder);
    if (!last)
        return { there: false, to: null };
    const changes = git(root, 'show', '-M', '--name-status', '--format=', last) ?? '';
    const counts = new Map();
    const prefix = `${folder}/`;
    for (const line of changes.split('\n')) {
        const [status, from, to] = line.split('\t');
        if (!status?.startsWith('R') || !from?.startsWith(prefix) || !to)
            continue;
        const inner = from.slice(prefix.length);
        if (!to.endsWith(`/${inner}`))
            continue;
        const moved = to.slice(0, to.length - inner.length - 1);
        counts.set(moved, (counts.get(moved) ?? 0) + 1);
    }
    const best = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'))[0];
    return { there: false, to: best?.[0] ?? null };
}
/** Whether a finished piece's last commit is in the main branch: then it is marked merged, by any chat of the same person. */
export const isMerged = (root, commit, ref = mainBranch(root)) => ref !== null && /^[0-9a-f]{7,64}$/i.test(commit) && spawnSync('git', ['merge-base', '--is-ancestor', commit, ref], { cwd: root, timeout: 10_000 }).status === 0;
