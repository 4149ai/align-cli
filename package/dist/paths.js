// Which repository a command is in, which board and which repository of the board that is, and what a
// path means. The owner, 2026-12-13: "file names and file paths… make
// sure you handle and have considered the case of what happens when a user changes those."
//
// - A repository is an id, held in its committed `.align-board` beside the board's. Its name and
//   address are labels. So renaming it, moving its folder, changing its remote, cloning it twice,
//   opening a worktree or forking it changes nothing stored.
// - `repos` in ~/.align is init's and join's record that this computer put a repository on a board,
//   keyed by its git folder: the third source of its board, after its default branch and working tree.
// - A path is stored relative to its repository's root, with `/` between names, no `./`, no trailing
//   `/`, in the case it was given. A relative path is taken from where the command runs, in the shell,
//   and from the repository's root, in the server; an absolute path or one through a link is resolved
//   first. A path in another repository is that repository's.
//
// Writing `.align-board` is setup's; this file only reads it.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { LIMITS, PATTERN, REPOSITORY, isId, sameAddress } from './shared/index.js';
import { MISSING, readJson, where, writeJson } from './home.js';
export const BOARD_FILE = '.align-board';
/** The files setup writes in a repository, at its root. */
export const SETUP_FILES = [BOARD_FILE, 'AGENTS.md', 'CLAUDE.md'];
/**
 * Whether `name`, at the repository's root, is a link whose real path is outside the repository, or
 * a link to nothing. A repository comes from others: one that commits `.align-board` or `AGENTS.md`
 * as a link to a file in the person's home must not have Align write there. Setup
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
/** Windows is not supported; the words the client says. Null elsewhere. */
export const unsupported = (platform = process.platform) => platform === 'win32' ? 'Align does not run on Windows yet. Use it from macOS or Linux, or from WSL.' : null;
/**
 * What every git call Align makes but the one fetch at check-out (`fetchMain`) gives git first: no
 * transport at all, so nothing reaches the network, not even a partial clone's fetch of an object it
 * lacks. git has honoured these since 2.12; GIT_NO_LAZY_FETCH (`localGit`), only since 2.44.
 */
export const NO_NETWORK = ['protocol.allow=never', ...['file', 'git', 'http', 'https', 'ssh', 'ext'].map((name) => `protocol.${name}.allow=never`)].flatMap((each) => ['-c', each]);
/** The least git Align reads a repository with: `rev-parse --is-shallow-repository` came in 2.15. */
export const LEAST_GIT = '2.15';
/** The git here, where it is older than `LEAST_GIT`: what `align status` says. Null where it is new enough, or missing. */
export function gitTooOld() {
    const said = spawnSync('git', ['--version'], { encoding: 'utf8', timeout: 5_000 });
    const [, major, minor] = /(\d+)\.(\d+)/.exec(said.stdout ?? '') ?? [];
    if (major === undefined)
        return null;
    const [least, leastMinor] = LEAST_GIT.split('.').map(Number);
    return Number(major) < least || (Number(major) === least && Number(minor) < leastMinor) ? `${major}.${minor}` : null;
}
/** Git, in a folder: its output, or null when git is missing, this is not a repository, or git says no. */
export function git(cwd, ...args) {
    const result = spawnSync('git', [...NO_NETWORK, ...args], { cwd, encoding: 'utf8', timeout: 10_000, maxBuffer: 32 * 1024 * 1024, env: localGit() });
    return result.status === 0 ? result.stdout.trim() : null;
}
/**
 * The environment of every git call Align makes but one, the fetch at check-out (`fetchMain`): in a
 * partial clone, git may not fetch an object it lacks, so that no other call reaches the network. What
 * needs a missing object then fails, and git's answer is "cannot tell".
 */
export const localGit = () => {
    // GIT_DIFF_OPTS would change the patches a merge is judged by.
    const { GIT_DIFF_OPTS: _opts, ...env } = process.env;
    return { ...env, GIT_NO_LAZY_FETCH: '1' };
};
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
/** A marker's text, read as untrusted, since it comes with the folder: the ids, or why not. */
export function parseBoardFile(text, where) {
    const malformed = { problem: `${BOARD_FILE} ${where} does not name an Align board, so it was not used.` };
    if (text.length > MOST_BYTES)
        return malformed;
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
    const [board, repo] = [one('board'), one('repo')];
    if (typeof board !== 'string' || repo === undefined)
        return malformed;
    return { board, repo };
}
/** The marker in a folder, as its working tree has it: read as untrusted text, never through a link out of it. */
export function readBoardFile(root, where = 'at the root of this repository') {
    const path = join(root, BOARD_FILE);
    if (linkedOut(root, BOARD_FILE))
        return { problem: `${BOARD_FILE} ${where} is a link to a file outside it, so it was not read.` };
    if (!existsSync(path))
        return null;
    try {
        if (!statSync(path).isFile() || statSync(path).size > MOST_BYTES)
            return parseBoardFile('\0', where);
        return parseBoardFile(readFileSync(path, 'utf8'), where);
    }
    catch {
        return parseBoardFile('\0', where);
    }
}
/** The repository's remote: the only one, whatever its name, or `origin` of several. Null with none; undefined with several and no origin. */
export function theRemote(root) {
    const remotes = git(root, 'remote')?.split('\n').filter(Boolean) ?? [];
    return remotes.length === 0 ? null : remotes.length === 1 ? remotes[0] : remotes.includes('origin') ? 'origin' : undefined;
}
export function defaultBranch(root) {
    const refs = (prefix) => git(root, 'for-each-ref', '--format=%(refname)', prefix)?.split('\n').filter(Boolean) ?? [];
    const remotes = git(root, 'remote')?.split('\n').filter(Boolean) ?? [];
    const remote = theRemote(root) ?? undefined;
    if (remote === undefined && remotes.length > 0)
        return { why: `this copy has ${remotes.length} remotes (${remotes.slice(0, 4).join(', ')}) and none is called origin, so which one's default branch counts is not known (\`git remote rename <the team's one> origin\` tells it)` };
    const tracked = remote === undefined ? [] : refs(`refs/remotes/${remote}/`);
    if (remote !== undefined && tracked.length > 0) {
        const head = git(root, 'symbolic-ref', '--quiet', `refs/remotes/${remote}/HEAD`);
        // A default branch named but never fetched is the same as none: the step is to fetch it.
        if (head !== null && !tracked.includes(head))
            return { why: `this copy has not fetched ${remote}'s default branch: run \`git fetch ${remote} ${head.slice(`refs/remotes/${remote}/`.length)}\` once` };
        const named = head !== null ? [head] : ['main', 'master'].map((name) => `refs/remotes/${remote}/${name}`).filter((ref) => tracked.includes(ref));
        if (named.length !== 1)
            return { why: `this copy does not know which branch ${remote} calls its default: \`git remote set-head ${remote} -a\` names it, then fetch that branch once` };
        const at = named[0].slice('refs/remotes/'.length);
        return { ref: named[0], at, branch: at.slice(remote.length + 1), remote };
    }
    const local = refs('refs/heads/');
    const configured = git(root, 'config', '--get', 'init.defaultBranch');
    const ref = [configured, 'main', 'master'].map((name) => name && `refs/heads/${name}`).find((each) => !!each && local.includes(each))
        ?? (local.length === 1 ? local[0] : undefined);
    if (ref === undefined)
        return { why: 'this copy has no main branch to ask' };
    const at = ref.slice('refs/heads/'.length);
    return { ref, at, branch: at, remote: null };
}
/** The marker on the repository's default branch (`defaultBranch`). Undefined where that branch is not known; null where it has no marker. */
export function defaultBranchFile(root) {
    const main = defaultBranch(root);
    if (!('ref' in main))
        return undefined;
    const branch = main.ref;
    const kind = git(root, 'cat-file', '-t', `${branch}:${BOARD_FILE}`);
    if (kind === null)
        return { file: null, branch };
    const where = `on ${branch.replace(/^refs\/(remotes|heads)\//, '')}`;
    if (kind !== 'blob')
        return { file: parseBoardFile('\0', where), branch };
    const size = Number(git(root, 'cat-file', '-s', `${branch}:${BOARD_FILE}`));
    if (!(size <= MOST_BYTES))
        return { file: parseBoardFile('\0', where), branch };
    return { file: parseBoardFile(git(root, 'show', `${branch}:${BOARD_FILE}`) ?? '\0', where), branch };
}
export function readRecords(home) {
    const value = readJson(where(home).repos);
    if (value === MISSING || typeof value !== 'object' || value === null || Array.isArray(value))
        return {};
    const out = {};
    for (const [gitDir, entry] of Object.entries(value)) {
        const e = entry;
        if (typeof e === 'object' && e !== null && isId(e.board) && isId(e.repo) && typeof e.root === 'string' && (e.tip === null || typeof e.tip === 'string'))
            out[gitDir] = e;
    }
    return out;
}
/** Setup's record, written at init and join only. Not under a lock: setup runs once at a time, at a person's say. */
/** This computer's record of a repository, dropped: it left its board. */
function forgetRecord(home, repo) {
    const { [repo.gitDir]: _gone, ...rest } = readRecords(home);
    try {
        writeJson(where(home).repos, rest);
    }
    catch {
        // A held shell cannot write ~/.align: the record is void all the same, as whichBoard reads it.
    }
}
export function recordRepo(home, repo, entry) {
    const all = readRecords(home);
    const main = defaultBranchFile(repo.root);
    const tip = main === undefined ? null : git(repo.root, 'rev-parse', '--verify', '-q', main.branch) || null;
    writeJson(where(home).repos, { ...all, [repo.gitDir]: { ...entry, root: repo.root, tip } });
}
/** The rule, as a reply says it. */
export const ruleSaid = (by) => by.rule === 'default' ? `the ${BOARD_FILE} on this repository's default branch, ${by.branch.replace(/^refs\/(remotes|heads)\//, '')}`
    : by.rule === 'tree' ? `the ${BOARD_FILE} in this copy's working tree` : `this computer's record of an init or join in this repository`;
export const pendingMove = (board) => `This copy’s ${BOARD_FILE} already names board ${board}, which this computer holds. Ordinary calls follow the default branch. If this move is intended, commit ${BOARD_FILE} and merge it into the default branch with your person’s approval. Do not create another board or request access.`;
/** The nearest existing folder of a path, through links: a path not made yet resolves through it. */
export function existingFolder(path) {
    let from = resolve(path);
    while (!existsSync(from) && dirname(from) !== from)
        from = dirname(from);
    try {
        from = realpathSync.native(from);
        return statSync(from).isDirectory() ? from : dirname(from);
    }
    catch {
        return from;
    }
}
// One call asks git once per folder, not once per path: its answers are kept for that call only (each
// MCP call and each hook begins with newCall) and a few seconds at most, so a commit is seen by the next call.
const ASKED_MS = 5_000;
const asked = new Map();
export const newCall = () => asked.clear();
function once(key, read) {
    const kept = asked.get(key);
    if (kept !== undefined && Date.now() - kept.at < ASKED_MS)
        return kept.value;
    const value = read();
    asked.set(key, { at: Date.now(), value });
    return value;
}
/** The repository a folder is in, asked of git once a folder in a few seconds. */
const repoOnce = (folder) => once(`repo:${folder}`, () => repoAt(folder));
/**
 * A repository's own marker, by authority: its default branch, its working tree, this computer's record.
 * A repository leaves a board by its file leaving the default branch: where the default branch's own
 * history held `.align-board` and its tip does not, the repository is on no board (`left`). A leave
 * voids what came before it and never what came after: a working tree's file counts where the copy's
 * head holds the removal (or no file), and a record made after the removal counts, as any unmerged
 * join does; an older record is dropped. `before`: this copy's head is from before the leave, where
 * setup refuses until it is brought up to the default branch.
 * A working tree that names another board than the record decides, and says so (`record`).
 */
function repositoryMarker(home, at) {
    const onDefault = once(`default:${at.root}`, () => defaultBranchFile(at.root));
    const tree = readBoardFile(at.root);
    const treeBoard = tree !== null && 'board' in tree ? tree.board : null;
    if (onDefault !== undefined && onDefault.file !== null) {
        const file = onDefault.file;
        const other = 'board' in file && treeBoard !== null && treeBoard !== file.board ? { board: treeBoard, branch: onDefault.branch } : undefined;
        return { file, by: { rule: 'default', branch: onDefault.branch }, ...(other === undefined ? {} : { other }) };
    }
    if (onDefault !== undefined) {
        const commit = once(`left:${at.root}`, () => git(at.root, 'log', '-1', '--format=%H', onDefault.branch, '--', BOARD_FILE) || null);
        if (commit !== null) {
            const headHolds = git(at.root, 'cat-file', '-e', `HEAD:${BOARD_FILE}`) === null || git(at.root, 'merge-base', '--is-ancestor', commit, 'HEAD') !== null;
            if (tree !== null && headHolds)
                return { file: tree, by: { rule: 'tree' } };
            const record = readRecords(home)[at.gitDir];
            if (record !== undefined && record.tip !== null && git(at.root, 'merge-base', '--is-ancestor', commit, record.tip) !== null)
                return { file: { board: record.board, repo: record.repo }, by: { rule: 'record' } };
            const had = parseBoardFile(git(at.root, 'show', `${commit}^:${BOARD_FILE}`) ?? '\0', 'before it left');
            if (record !== undefined)
                forgetRecord(home, at);
            return {
                file: null, by: { rule: 'default', branch: onDefault.branch },
                left: { branch: onDefault.branch.replace(/^refs\/(remotes|heads)\//, ''), ...(had !== null && 'board' in had ? { board: had.board } : {}), ...(headHolds ? {} : { before: true }), dropped: record !== undefined },
            };
        }
    }
    const record = readRecords(home)[at.gitDir];
    if (tree !== null) {
        const disagrees = record !== undefined && treeBoard !== null && record.board !== treeBoard ? { record: record.board } : {};
        return { file: tree, by: { rule: 'tree' }, ...disagrees };
    }
    return record === undefined ? { file: null, by: { rule: 'record' } } : { file: { board: record.board, repo: record.repo }, by: { rule: 'record' } };
}
export function whichBoard(home, path, held, near_ = true) {
    const at = repoOnce(existingFolder(path));
    if (at === null)
        return { on: false, why: 'no-repository' };
    const marker = repositoryMarker(home, at);
    const file = marker.file;
    if (file === null) {
        if (marker.left !== undefined)
            return { on: false, why: 'no-board', left: marker.left };
        const near = near_ ? nearOf(home, at) : undefined;
        // The working tree and the record are silent: where the default branch cannot be known, that is said, and how git learns it.
        const main = theRemote(at.root) === null ? null : defaultBranch(at.root);
        const unknown = main !== null && 'why' in main ? main.why : undefined;
        return { on: false, why: 'no-board', ...(near === undefined ? {} : { near }), ...(unknown === undefined ? {} : { unknown }) };
    }
    const { by } = marker;
    if ('problem' in file)
        return { on: false, why: 'malformed', problem: file.problem, by };
    if (!held(file.board)) {
        // Report a possible move without routing ordinary work off the default branch.
        const pending = marker.other?.board;
        return { on: false, why: 'board-not-held', board: file.board, by, ...(pending && held(pending) ? { pending } : {}) };
    }
    const note = marker.other !== undefined ? { kind: 'branch-names-another', ...marker.other } : marker.record !== undefined ? { kind: 'record-disagrees', record: marker.record } : by.rule === 'record' ? { kind: 'recorded' } : null;
    return { on: true, board: file.board, repo: file.repo, at, note, by };
}
/**
 * A board beside an unmarked repository, for the one line that says how to join it: a sibling
 * repository's own marker (a product is often several sibling repositories). Read here only, at most
 * 50 siblings, never sent.
 */
function nearOf(home, at) {
    const parent = dirname(at.root);
    let names = [];
    try {
        names = readdirSync(parent).filter((name) => !name.startsWith('.')).sort().slice(0, 50);
    }
    catch {
        return undefined;
    }
    for (const name of names) {
        const sibling = join(parent, name);
        if (sibling === at.root)
            continue;
        const repo = repoOnce(sibling);
        if (repo === null || repo.root !== sibling || repo.gitDir === at.gitDir)
            continue;
        // By the one rule, as a chat there would be judged; its own near is not asked.
        const found = whichBoard(home, sibling, () => true, false);
        if (found.on)
            return { folder: sibling, board: found.board, repo: found.repo };
    }
    return undefined;
}
/**
 * The board beside an unmarked repository, and the one step that adds this one to it (2026-12-18: "on
 * no board until it gets its own marker"): the tool call first, since some programs' sandboxes refuse a
 * shell command that writes Align's own folder, then the shell command.
 */
export const nearSaid = (near) => `${basename(near.folder)}, beside it, is on the board ${near.board}. On your person's say, boards with join "${near.board}" puts this repository on it too, in one step (in a shell: align boards --join ${near.board}).`;
/** This clone's remote address (`theRemote`), or null. */
export function remoteOf(root) {
    const remote = theRemote(root);
    return typeof remote === 'string' ? git(root, 'remote', 'get-url', remote) : null;
}
/**
 * What a remote's address may show of itself on the board: https only, with no user name, token,
 * query or fragment, its trailing `/` and `.git` aside. An ssh address, `git@host:o/r` or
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
        return shown.length <= LIMITS.url ? shown : undefined;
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
/**
 * A repository's name and address on the board. Its name is its remote's (the last part of the remote's
 * address, `.git` aside, whatever the address's kind), else, with no remote, its main checkout's folder,
 * never a worktree's (a worktree is often named for its branch).
 */
export function labelsOf(root) {
    const remote = remoteOf(root);
    const url = shownUrl(remote);
    const last = remote === null ? '' : (remote.replace(/[/\\]+$/, '').split(/[/\\:]/).pop() ?? '').replace(/\.git$/, '');
    const gitDir = repoAt(root)?.gitDir;
    const main = gitDir !== undefined && basename(gitDir) === '.git' ? dirname(gitDir) : root;
    const title = (last || basename(main)).slice(0, LIMITS.resourceTitle);
    return { title, ...(url === undefined ? {} : { address: url }) };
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
        return repositories.filter((each) => each.address !== undefined && sameAddress(each.address, shown));
    const name = clone.name.normalize('NFC').toLowerCase();
    return repositories.filter((each) => each.title.normalize('NFC').toLowerCase() === name);
}
/**
 * Whether the file was copied here from another repository: its `repo` id is one the board has with
 * another web address than this clone's. The client then writes nothing and puts it to the person
 * once. An explicitly confirmed alias is valid only for the recorded pair. A clone with no
 * remote, or one with no web address (a clone of a folder on this computer), is taken at its word.
 */
export function copiedHere(repository, remote, record) {
    const shown = shownUrl(remote);
    if (record?.repo === repository.id && record.alias && shown && repository.address && sameAddress(record.alias.local, shown) && sameAddress(record.alias.shared, repository.address))
        return false;
    return repository.address !== undefined && shown !== undefined && !sameAddress(repository.address, shown);
}
/** What a path left out means, in words for the agent. */
export const PATH_LEFT_OUT = {
    'no-repository': 'is in no repository',
    empty: 'is empty',
    'too-long': `is longer than ${LIMITS.path} characters as stored (a folder is stored as folder/**): give a shorter folder that holds it`,
    climbs: 'climbs out of its repository with "..", so it names no path in it',
    'no-board': 'is in a repository on no board',
    'other-board': 'is in a repository on another board',
    malformed: `is in a repository whose ${BOARD_FILE} cannot be read`,
    'outside-named': 'is not inside the repository it was given for',
    'named-not-here': 'is a full path, and this computer does not know where that repository is: give it relative to the repository\'s root',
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
/**
 * What a path with no wildcard is stored as, said by the writer, who can look (2026-12-18): a folder,
 * on disk or given with a final slash, as `folder/**`; a file as given; a path not there yet as
 * `path/**`, which meets the path itself and anything later made under it. The reader then reads
 * every path exactly (overlap.ts). `disk`, where to look: null when this computer cannot.
 */
function withKind(path, slash, disk) {
    if (path === '' || path === '**' || path.endsWith('/**'))
        return { path };
    // A name the disk cannot hold (ENAMETOOLONG) or may not show is not there to look at.
    let there;
    try {
        there = disk === null ? undefined : statSync(disk, { throwIfNoEntry: false });
    }
    catch {
        there = undefined;
    }
    if (!slash && there !== undefined && !there.isDirectory())
        return { path };
    return { path: `${path}/**`, ...(disk !== null && there === undefined ? { notThere: true } : {}) };
}
const FINAL_SLASH = /[\\/]\s*$/;
/**
 * Where a given path is and what it is stored as. `kinds`, for the paths of work and of a search: a
 * path with no wildcard is stored by what it is (`withKind`). A place's folders are folders already,
 * and are stored as given.
 */
export function pathIs(given, { cwd, here, from, kinds = true }) {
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
    const relativeTo = (root) => tidy([relative(root, absolute), pattern].filter(Boolean).join('/'));
    // A nested repository or a submodule inside this one is its own.
    const owner = absolute === here.root ? here : repoOnce(absolute);
    if (owner === null)
        return { in: 'none', why: 'no-repository' };
    const path = relativeTo(owner.root);
    // Never stored: a path that climbs out of its repository, as a pattern can after its first `*`.
    if (path.split('/').includes('..'))
        return { in: 'none', why: 'climbs' };
    const kind = kinds && at < 0 ? withKind(path, FINAL_SLASH.test(body), absolute) : { path };
    const stored = away + kind.path;
    if (stored.length > LIMITS.path)
        return { in: 'none', why: 'too-long' };
    const notThere = away === '' && kind.notThere ? { notThere: true } : {};
    if (owner.root === here.root)
        return { in: 'here', path: stored, ...notThere };
    return { in: 'other', at: owner, path: stored, ...notThere };
}
/** The refusal of a call holding paths the shared rule refuses: each as it would be stored, and why. */
export const refusedSaid = (tool, refused) => [
    // find saves nothing: it says what it did not look up.
    ...(tool === 'find' ? [`Nothing was looked up: find was given ${refused.length === 1 ? 'a path' : 'paths'} it refuses.`] : ['NOT SAVED', `Nothing was saved: ${tool} was given ${refused.length === 1 ? 'a path' : 'paths'} no reader could hold.`]),
    ...refused.map(({ path, problem }) => `  ${JSON.stringify(path)}: ${path.trim().startsWith('~') ? 'a ~ is not read as your home folder here' : problem}.`),
    'Give each from the repository\'s root, or leave it out.'
].join('\n');
/**
 * The paths given to one call, by the repository of the board they are in: this one's by its id, and
 * another repository on the same board by its own. A path in a repository on no board, or on another
 * board, or in no repository, is left out, and the reply says so.
 */
export function sortPaths(given, context) {
    const byRepo = new Map();
    // The folder each repository's paths were found in, for what git says of it.
    const roots = new Map();
    const copies = new Map();
    const leftOut = [];
    const refused = [];
    const notThere = new Set();
    // A refused path is said as it was given, not as it would be stored.
    const add = (repo, path, root, given) => {
        const problem = REPOSITORY.partProblem(path, false);
        if (problem !== null)
            return void refused.push({ path: given.trim() === '' ? '.' : given, problem });
        byRepo.set(repo, [...(byRepo.get(repo) ?? []), path]);
        if (!roots.has(repo))
            roots.set(repo, root);
        copies.set(repo, (copies.get(repo) ?? new Set()).add(root));
    };
    for (const path of given) {
        const is = pathIs(path, context);
        if (is.in !== 'none' && is.notThere)
            notThere.add(is.path);
        if (is.in === 'here')
            add(context.repo, is.path, context.here.root, path);
        else if (is.in === 'none')
            leftOut.push({ path, why: is.why });
        else {
            // Another repository, a sibling, a nested one or a submodule: judged by the one rule, as a chat there would be.
            const found = whichBoard(context.home, is.at.root, () => true);
            const root = is.at.root;
            if (found.on && found.board === context.board && found.repo !== null)
                add(found.repo, is.path, root, path);
            else if (found.on || found.why === 'board-not-held')
                leftOut.push({ path, why: 'other-board', root, ...(found.board === undefined ? {} : { board: found.board }) });
            else
                leftOut.push({ path, why: found.why === 'malformed' ? 'malformed' : 'no-board', root });
        }
    }
    const twoCopies = new Map([...copies].filter(([, each]) => each.size > 1).map(([repo, each]) => [repo, [...each].sort()]));
    return { byRepo, roots, twoCopies, leftOut, refused, notThere };
}
/**
 * The paths given to one call that names its repository (`repo`): every path is that repository's. A
 * relative one is taken from its root, never from the folder the call runs in; a full one must lie
 * inside it, where this computer knows its folder (`root`), and is left out otherwise.
 */
export function sortPathsIn(given, { repo, root, kinds = true }) {
    const kept = [];
    const leftOut = [];
    const refused = [];
    const notThere = new Set();
    const keep = (path, given) => {
        const problem = REPOSITORY.partProblem(path, false);
        if (problem === null)
            kept.push(path);
        else
            refused.push({ path: given.trim() === '' ? '.' : given, problem });
    };
    for (const path of given) {
        const trimmed = path.trim();
        const away = trimmed.startsWith('!') ? '!' : '';
        const body = trimmed.slice(away.length);
        if (root !== null) {
            const is = pathIs(path, { cwd: root, here: { root, gitDir: '' }, from: 'server', kinds });
            if (is.in === 'here')
                keep(is.path, path);
            if (is.in === 'here' && is.notThere)
                notThere.add(is.path);
            else if (is.in !== 'here')
                leftOut.push({ path, why: is.in === 'none' && is.why !== 'no-repository' ? is.why : 'outside-named' });
        }
        else if (body === '')
            leftOut.push({ path, why: 'empty' });
        else if (isAbsolute(body))
            leftOut.push({ path, why: 'named-not-here' });
        else {
            const tidied = tidy(body.replaceAll('\\', '/'));
            // Not on this computer, so nothing to look at: a path with no wildcard may be a folder.
            const stored = away + (tidied === '.' ? '' : kinds && !PATTERN.test(tidied) ? withKind(tidied, true, null).path : tidied);
            if (tidied.split('/').includes('..'))
                leftOut.push({ path, why: 'climbs' });
            else if (stored.length > LIMITS.path)
                leftOut.push({ path, why: 'too-long' });
            else
                keep(stored, path);
        }
    }
    return { byRepo: kept.length === 0 ? new Map() : new Map([[repo, kept]]), roots: root === null || kept.length === 0 ? new Map() : new Map([[repo, root]]), twoCopies: new Map(), leftOut, refused, notThere };
}
// ---- When a folder moved (asked of git, never remembered)
/**
 * Where a folder of a place went, when it is not there: in `ref` (the main branch where known) or in
 * the checkout. Null when it is there, or git cannot say where its files went. Found from the commit
 * that last touched it, by rename detection: the new folder most of its files moved into.
 */
export function movedTo(root, folder, ref = mainRef(root)) {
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
/** The main branch as this copy knows it, for a work's own range of commits; null where it knows none. */
export function mainRef(root) {
    const main = defaultBranch(root);
    return 'ref' in main ? main.ref : null;
}
/**
 * Where a chat with several folders open stands (MCP roots, a workspace's folders): the folders of one
 * board are one chat's, and any of them is where it stands. A folder on no board (a scratch copy, an
 * unmarked repository or folder) blocks nothing, and is said. A marker this computer cannot use (a board
 * not joined, a file it cannot read) counts as a board: the call never goes past it to another. Two
 * boards refuse.
 */
export function oneBoardOf(home, folders, held, preferred) {
    const unique = new Map();
    for (const folder of folders) {
        const at = repoOnce(folder);
        const key = at?.root ?? existingFolder(folder);
        if (!unique.has(key))
            unique.set(key, at?.root ?? existingFolder(folder));
    }
    const roots = [...unique.values()].sort((a, b) => a.localeCompare(b));
    if (roots.length <= 1)
        return { cwd: roots[0] ?? null };
    const byBoard = new Map();
    const off = [];
    for (const root of roots) {
        const found = whichBoard(home, root, held);
        const board = found.on ? found.board : found.why === 'board-not-held' ? found.board ?? 'not joined' : found.why === 'malformed' ? `unreadable in ${basename(root)}` : null;
        if (board === null)
            off.push(root);
        else
            byBoard.set(board, [...byBoard.get(board) ?? [], root]);
    }
    if (byBoard.size > 1)
        return { boards: [...byBoard].map(([board, each]) => `board ${board} (${each.map((root) => basename(root)).join(', ')})`).join('; ') };
    const on = byBoard.size === 1 ? [...byBoard.values()][0] : roots;
    const nearby = off.flatMap((root) => {
        const found = whichBoard(home, root, held);
        return !found.on && found.near !== undefined ? [`${basename(root)}: ${nearSaid(found.near)}`] : [];
    });
    const note = byBoard.size === 1 && off.length > 0 ? [`Left out as on no board: ${off.map((root) => basename(root)).join(', ')}.`, ...nearby].join(' ') : undefined;
    // Keep the hook's working directory only when it belongs to the selected roots.
    const cwd = preferred && on.includes(repoOnce(preferred)?.root ?? existingFolder(preferred)) ? preferred : on[0];
    return { cwd, ...(note === undefined ? {} : { note }) };
}
