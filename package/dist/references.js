import { checkReferences, githubRepo, referenceUrl } from './shared/index.js';
import { openWorkOf } from './call.js';
import { copiesOf, copyKey, copyOfWork, stillOn } from './git-facts.js';
import { git, remoteOf, repoAt, shownUrl } from './paths.js';
// A long-lived MCP process may start on main and review a different HEAD.
// Never fall back to the process checkout if the selected copy disappeared.
function referenceRoot(call, board, needsHead) {
    const { home, product, at, repo, conn } = call.here;
    const work = openWorkOf(board, call);
    const repos = new Set(work?.where.filter(t => t.repository !== undefined).map(t => t.resource));
    if (repos.size > 1)
        return null;
    const [resource] = repos;
    if (work && resource) {
        const root = copyOfWork(home, product.id, call.chat, copyKey(work.id, resource));
        if (root) {
            if (at && resource === repo && repoAt(root)?.gitDir !== at.gitDir)
                return null;
            return stillOn(home, root, conn.boardId, resource) ? root : null;
        }
        if (resource !== repo)
            return null;
    }
    return at && (!needsHead || copiesOf(at.root) === 1) ? at.root : null;
}
/** Resolve at posting time, from the writer's checkout, without contacting a Git host. */
export function resolveReferences(call, board, input) {
    if (input === undefined)
        return {};
    if (input.length === 0)
        return { references: [] }; // explicitly clear the links on a question edit
    const hasShortcut = input.some(item => /^(file:|commit:|pr:)/i.test(item));
    const needsHead = input.some(item => /^(file:|commit:HEAD$)/i.test(item));
    const root = hasShortcut ? referenceRoot(call, board, needsHead) : null;
    if (hasShortcut && !root)
        return { error: 'Cannot identify one checkout for this reference. Check in with a full path in the intended copy or use an HTTPS permalink to the exact revision.' };
    const repo = root === null ? null : githubRepo(shownUrl(remoteOf(root)));
    const links = new Set();
    for (const [i, item] of input.entries()) {
        if (/[\p{Cc}\p{Cs}]/u.test(item))
            return { error: 'Invalid characters in reference ' + (i + 1) };
        let link = referenceUrl(item);
        if (!link && repo && root !== null)
            link = gitLink(root, repo, item);
        if (!link)
            return { error: 'Reference ' + (i + 1) + ' could not be resolved. Use an HTTPS link without credentials or a GitHub shortcut. Files must be committed and unchanged at HEAD.' };
        links.add(link);
    }
    const references = [...links];
    const error = checkReferences(references);
    return error ? { error } : { references };
}
function gitLink(root, repo, item) {
    const pr = /^pr:([1-9]\d*)$/.exec(item);
    if (pr)
        return repo + '/pull/' + pr[1];
    const commit = /^commit:(HEAD|[a-f0-9]{7,40})$/i.exec(item);
    const file = /^file:([^:\\]+)(?::([1-9]\d*)(?:-([1-9]\d*))?)?$/.exec(item);
    if (!file && !commit)
        return null;
    const sha = git(root, 'rev-parse', '--verify', '--quiet', (commit?.[1] ?? 'HEAD') + '^{commit}');
    if (!sha || !/^[a-f0-9]{40}$/.test(sha))
        return null;
    if (!file)
        return repo + '/commit/' + sha;
    const [, path = '', start, end] = file;
    const parts = path.split('/');
    if (parts.some(part => !part || part === '.' || part === '..' || part === '~'))
        return null;
    if (start && !Number.isSafeInteger(Number(start)))
        return null;
    if (end && (!Number.isSafeInteger(Number(end)) || Number(end) < Number(start)))
        return null;
    // Look up only the tree entry. A blob lookup can fetch file contents in a partial clone.
    const entry = git(root, '--literal-pathspecs', 'ls-tree', sha, '--', path);
    if (!entry || !/^100(644|755) blob /.test(entry))
        return null;
    if (git(root, '--literal-pathspecs', 'diff', '--quiet', '--no-ext-diff', sha, '--', path) !== '')
        return null;
    const lines = start ? '#L' + start + (end ? '-L' + end : '') : '';
    return repo + '/blob/' + sha + '/' + parts.map(encodeURIComponent).join('/') + lines;
}
