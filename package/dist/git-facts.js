// What git says about the repository a chat works in: the branch, and how far it is from the main
// branch. Outside a repository there are no facts, and that is not an error. Asked of git each time,
// never remembered.
import { git, mainBranch } from './paths.js';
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
