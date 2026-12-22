// Creation uses only the named repositories and local Git data. Never resolve a
// path mentioned by a project file until the person includes it in their proposal.
import { isBoardName, quoted } from './shared/index.js';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { Problem } from './config.js';
import { BOARD_FILE, defaultBranchFile, repoAt, SETUP_FILES, readRecords, defaultBranch, git, labelsOf, readBoardFile } from './paths.js';
// Read bounded, committed metadata. Never run project code or follow links.
function metadata(root, ref, file) {
    const object = ref + ':' + file;
    const size = Number(git(root, 'cat-file', '-s', object));
    return size > 0 && size <= 1024 * 1024 ? git(root, 'cat-file', 'blob', object) ?? '' : '';
}
function productName(manifest, readme, docs) {
    const heading = /^# +([^\r\n]+)/m.exec(readme)?.[1]?.split(/\s+[–—|-]\s+/)[0]?.trim();
    const intro = /^(?:\*\*)?([\p{L}\p{N}][\p{L}\p{N} .&'’+-]{0,47}?)(?:\*\*)? is an? [^\n]{0,90}\b(?:app|application|platform|product)\b/imu.exec(docs)?.[1];
    const names = [heading, intro];
    try {
        const pkg = JSON.parse(manifest || '{}');
        names.unshift(pkg?.productName, pkg?.displayName);
        names.push(pkg?.name);
    }
    catch {
        // An invalid package manifest should not prevent reviewing the project.
    }
    return names.find((n) => typeof n === 'string' && isBoardName(n)
        && /^[\p{L}\p{N}][\p{L}\p{N} .&'’+-]{0,47}$/u.test(n)
        && !/^(this|it|readme|installation|getting started|overview|setup|development|introduction|usage|project)$/i.test(n));
}
export function projectHints(repo) {
    const read = (file) => metadata(repo.root, repo.recovery?.commit ?? 'HEAD', file);
    const readme = read('README.md').slice(0, 65536);
    const docs = [readme, read('AGENTS.md').slice(0, 65536), read('CLAUDE.md').slice(0, 65536)].join('\n');
    const name = productName(read('package.json'), readme, docs);
    // Only return folder names, never the original paths or surrounding text.
    const related = new Set();
    const add = (folder) => {
        if (folder !== repo.title && folder !== basename(repo.root) && /^[\w-][\w.-]{0,62}$/.test(folder))
            related.add(folder);
    };
    const parent = dirname(repo.root) + '/';
    for (const line of docs.split('\n')) {
        const describesRepo = /\b(?:repo(?:sitory)?|server|client|service|backend|frontend)\b/i.test(line);
        if (!describesRepo && !/\]\(\.\.\//.test(line))
            continue;
        const normalized = line.replaceAll(parent, '../');
        const path = /(?:^|[\s('"\x60])\.\.\/([\w-][\w.-]{0,62})(?=\/|[\s)"'\x60]|$)/.exec(normalized);
        const named = /\b(?:repo(?:sitory)?|server|client|service|backend|frontend)\s+is\s+[\x60"']?([a-z0-9]+(?:[-_][a-z0-9]+)+)\b/i.exec(line);
        if (path)
            add(path[1]);
        else if (named)
            add(named[1]);
        if (related.size === 3)
            break;
    }
    return { name, related: [...related] };
}
const status = (root) => git(root, '--no-optional-locks', 'status', '--porcelain', '--untracked-files=all', '--ignored=matching', '--', ...SETUP_FILES);
// Only compare local fingerprints. No file content goes into the proposal.
function fingerprint(root) {
    const hash = createHash('sha256');
    for (const name of SETUP_FILES) {
        const file = join(root, name);
        const stat = lstatSync(file, { throwIfNoEntry: false });
        if (!stat)
            continue;
        // A shared guide may import the other guide via a link. Never write
        // through a marker or a guide that points at an unrelated project file.
        if (stat.isSymbolicLink()) {
            const target = realpathSync(file);
            if (name === BOARD_FILE || !['AGENTS.md', 'CLAUDE.md'].some(n => target === join(root, n))) {
                throw new Problem('Review the link at ' + quoted(file) + ' before setup. Align will not write through it.');
            }
            hash.update(target);
        }
        else if (!stat.isFile())
            throw new Problem('Expected a regular file at ' + quoted(file) + '. Check it before retrying.');
        hash.update(name).update(createHash('sha256').update(readFileSync(file)).digest());
    }
    return hash.digest('hex');
}
export function guardCheckout(at, plan, resumed) {
    const { root } = at;
    const snapshot = () => JSON.stringify([
        repoAt(root), labelsOf(root), defaultBranchFile(root), git(root, 'symbolic-ref', '-q', 'HEAD'),
        git(root, 'rev-parse', '--verify', 'HEAD'), status(root), fingerprint(root),
    ]);
    const reviewed = snapshot();
    const labels = labelsOf(root);
    if (repoAt(root)?.gitDir !== plan.gitDir || labels.title !== plan.title || labels.address !== plan.address ||
        (!resumed && plan.fingerprint && plan.fingerprint !== fingerprint(root))) {
        throw new Problem('The checkout changed. Review the proposal again before writing.');
    }
    return () => {
        if (snapshot() !== reviewed)
            throw new Problem('Setup files or the checkout changed in ' + quoted(at.root) + '. Review setup again before writing.');
    };
}
// A saved marker establishes identity only. Reconcile the instructions on every retry.
export function resumedRepository(home, board, reviewed, target, inspect, expected) {
    const record = readRecords(home)[target.gitDir];
    const repo = expected ?? (record?.board === board ? record.repo : undefined);
    if (!repo)
        return null;
    const root = reviewed.recovery?.path ?? reviewed.root;
    const local = readBoardFile(root);
    if (!local || !('board' in local) || local.board !== board)
        return null;
    const copy = inspect(root);
    if (target.root !== reviewed.root || target.gitDir !== reviewed.gitDir || copy.root !== root ||
        copy.gitDir !== target.gitDir || local.repo !== repo || labelsOf(root).address !== reviewed.address ||
        labelsOf(root).title !== reviewed.title) {
        throw new Problem('The repository changed after setup started. Check its board reference before resuming.');
    }
    return { root, repo };
}
export function candidate(repo, previous, id) {
    const file = readBoardFile(repo.root);
    const local = file && 'board' in file ? file.board : null;
    const result = { ...repo, ...labelsOf(repo.root), previous, local };
    const changes = status(repo.root);
    if (changes === null)
        throw new Problem('Could not check setup files in ' + quoted(repo.root) + '. Review the checkout before setup.');
    if (!changes && previous === local)
        return { ...result, fingerprint: fingerprint(repo.root) };
    if (!file && !previous && git(repo.root, 'rev-parse', '--verify', 'HEAD') === null && git(repo.root, 'for-each-ref', 'refs/heads', 'refs/remotes') === '') {
        return { ...result, unborn: true, fingerprint: fingerprint(repo.root) };
    }
    const main = defaultBranch(repo.root);
    if ('why' in main)
        throw new Problem('Setup files need a clean worktree, but ' + main.why + '. Review the files before retrying.');
    const commit = git(repo.root, 'rev-parse', '--verify', main.ref + '^{commit}');
    if (!commit)
        throw new Problem('Cannot read the default branch for a clean worktree.');
    const path = join(dirname(repo.root), 'align-setup-' + id);
    return { ...result, recovery: { base: main.at, commit, branch: 'align/setup-' + id, path } };
}
// Only after confirmation. A retry can reuse our exact clean checkout. Never
// reset, stash, remove a directory or force a branch past an existing checkout.
export function preflight(repo, inspect) {
    if (!repo.recovery)
        return;
    const { path, branch, commit } = repo.recovery;
    const files = git(repo.root, 'ls-tree', commit, '--', ...SETUP_FILES);
    if (files === null)
        throw new Problem('Cannot inspect setup files on the default branch.');
    for (const row of files.split('\n').filter(Boolean)) {
        const name = row.split('\t')[1];
        if (row.startsWith('100'))
            continue;
        const other = name === 'AGENTS.md' ? 'CLAUDE.md' : 'AGENTS.md';
        if (name !== BOARD_FILE && row.startsWith('120000') &&
            files.split('\n').some(entry => entry.startsWith('100') && entry.endsWith('\t' + other)) &&
            git(repo.root, 'cat-file', 'blob', commit + ':' + name)?.replace(/^\.\//, '') === other)
            continue;
        throw new Problem('Review ' + quoted(name) + ' on the default branch before creating a setup worktree.');
    }
    if (lstatSync(path, { throwIfNoEntry: false })) {
        prepare(repo, inspect);
    }
    else if (git(repo.root, 'show-ref', '--verify', '--quiet', 'refs/heads/' + branch) !== null) {
        throw new Problem('The setup branch already exists. Review ' + quoted(branch) + ' before retrying.');
    }
}
export function prepare(repo, inspect) {
    if (!repo.recovery)
        return { root: repo.root, gitDir: repo.gitDir };
    const { path, branch, commit } = repo.recovery;
    const stop = () => new Problem('Cannot prepare a clean worktree at ' + quoted(path) + '. Check the path and branch before retrying.');
    const existing = lstatSync(path, { throwIfNoEntry: false });
    if (existing && !existing.isDirectory())
        throw stop();
    if (!existing && git(repo.root, '-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '--no-track', '-b', branch, path, commit) === null)
        throw stop();
    const at = inspect(path);
    if (at.root !== path || at.gitDir !== repo.gitDir || git(path, 'symbolic-ref', 'HEAD') !== 'refs/heads/' + branch ||
        git(path, 'rev-parse', 'HEAD') !== commit || status(path) !== '')
        throw stop();
    const file = readBoardFile(path);
    if (file && (!('board' in file) || file.board !== repo.previous))
        throw stop();
    return at;
}
