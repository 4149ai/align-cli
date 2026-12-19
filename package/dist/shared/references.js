import { LIMITS } from './limits.js';
// Store portable destinations, never a clone path or a shorthand another reader has to resolve.
export function referenceUrl(value) {
    if (!/^https:\/\/[^/]/i.test(value) || /[\s\\\x00-\x1f\x7f]/.test(value))
        return null;
    try {
        const url = new URL(value);
        return url.username || url.password ? null : url.href;
    }
    catch {
        return null;
    }
}
export function checkReferences(value) {
    if (!Array.isArray(value) || value.length > LIMITS.references)
        return 'give up to ' + LIMITS.references + ' references';
    let length = 0;
    for (const link of value) {
        if (typeof link !== 'string' || link.length > LIMITS.referenceChars || referenceUrl(link) !== link || /[^\x21-\x7e]|["\\]/.test(link)) {
            return 'use canonical HTTPS links without credentials';
        }
        length += link.length;
    }
    return length > LIMITS.referenceChars ? 'references together may use up to ' + LIMITS.referenceChars + ' URL characters' : null;
}
export function sameReferences(a = [], b = []) {
    return a.length === b.length && a.every((link, i) => link === b[i]);
}
export function githubRepo(url) {
    return url && /^https:\/\/github\.com\/[a-z0-9-]+\/[\w.-]+\/?$/i.test(url) && referenceUrl(url) === url
        ? url.replace(/\/$/, '').replace(/\.git$/, '') : null;
}
export function branchLink(repo, name) {
    const parts = name.split('/');
    if (parts.some(part => !part || part === '.' || part === '..') || /[\s\\]/.test(name))
        return null;
    return repo + '/tree/' + parts.map(encodeURIComponent).join('/');
}
/** Work carries its Git facts on each repository it touches. Derive links without storing a second copy. */
export function workLinks(board, work) {
    const links = [];
    let linkedBranch = false;
    for (const touch of work.where) {
        const facts = touch.repository;
        if (facts === undefined)
            continue;
        const resource = board.resources.find(r => r.id === touch.resource);
        const repo = resource?.kind === 'repository' ? githubRepo(resource.address) : null;
        const pr = facts.pr && referenceUrl(facts.pr);
        if (pr)
            links.push(pr);
        if (repo && facts.readySha && /^[a-f0-9]{40}$/i.test(facts.readySha))
            links.push(repo + '/commit/' + facts.readySha);
        const branch = repo && facts.branch && branchLink(repo, facts.branch);
        if (branch)
            links.push(branch);
        linkedBranch ||= !!branch;
    }
    return { urls: links, linkedBranch };
}
