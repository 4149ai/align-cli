import { branchLink, checkReferences, githubRepo, referenceUrl } from './shared/index.js';
import { git, remoteOf, shownUrl } from './paths.js';
/** Resolve at posting time, from the writer's checkout, without contacting a Git host. */
export function resolveReferences(root, input) {
    if (input === undefined)
        return {};
    if (input.length === 0)
        return { references: [] }; // explicitly clear the links on a question edit
    const repo = input.every(item => /^https:\/\//i.test(item)) ? null : githubRepo(shownUrl(remoteOf(root)));
    const links = new Set();
    for (const [i, item] of input.entries()) {
        if (/[\p{Cc}\p{Cs}]/u.test(item))
            return { error: 'Invalid characters in reference ' + (i + 1) };
        let link = referenceUrl(item);
        if (!link && repo)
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
    if (item.startsWith('branch:')) {
        const name = item.slice(7);
        return git(root, 'check-ref-format', 'refs/heads/' + name) === null ? null : branchLink(repo, name);
    }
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
