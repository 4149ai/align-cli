import { copyKey, copyOfWork, gitFacts } from './git-facts.js';
import { defaultBranch, git, mainRef } from './paths.js';
import { branchTip, imageOf, landedRefs, mainMissing, ownAt, ownAuthored, ownWork, patchesOf } from './git-evidence.js';
/** Whether another open work, of anyone, in another chat, is noted on this computer in the same copy of a repository. */
export function copyShared(here, board, chat, root, work) {
    return board.agents.some((agent) => agent.session !== chat && agent.open.some((other) => other.id !== work.id
        && other.where.some((touch) => touch.resource === work.resource) && copyOfWork(here.home, agent.client, agent.session, copyKey(other.id, work.resource)) === root));
}
/**
 * This work's own last commit in a copy: the newest made there since its first check-in (`ownWork`), in
 * the head while the copy is on the work's branch, or on that branch. Saying ready claims the work's
 * branch in that copy, and the first claim wins: a commit another work has recorded is that work's
 * (`theirs`), whichever chat in the copy made it, and is never taken. The main branch is the one default
 * branch (`defaultBranch`), as for which board.
 */
export function ownInCopy(root, board, work, since) {
    const known = defaultBranch(root);
    const main = 'ref' in known ? known.branch : null;
    const onMain = (branch) => branch === undefined || branch === main;
    const own = ownWork(root, since, { onto: [
            ...(onMain(work.branch) || gitFacts(root).branch === work.branch ? ['HEAD'] : []),
            ...(onMain(work.branch) ? [] : [`refs/heads/${work.branch}`]),
        ] });
    if (own.is !== 'committed')
        return own;
    const other = board.agents.flatMap((agent) => agent.work).find((each) => each.id !== work.id
        && each.where.some((touch) => touch.resource === work.resource && touch.repository?.readySha === own.own.tip));
    return other === undefined ? own : { is: 'theirs', tip: own.own.tip, work: other };
}
/**
 * The invariant: a work is marked merged only when a commit its chat claimed by saying ready, or a commit
 * that continues that one on the same branch, reached main. So after ready what is followed is the claimed
 * commit (`imageOf`), on the branch recorded then (`branchTip`): at check-out and at a check-in that
 * leaves state out, the record moves to the branch's tip only where the claimed commit's image is the tip
 * or an ancestor of it, and no commit of the work's own range (from the image to the tip, both included,
 * never main's) is recorded on another work of the repository, anyone's: the first claim wins.
 * A shared copy may follow the exact image only. Else what was claimed stays: `ended` where the chain ended, `theirs` where another work's recorded
 * commit sits on the branch.
 */
export function followRecord(board, root, work, was, since, sharedCopy) {
    const recorded = was.readySha;
    if (recorded === undefined || was.branch === undefined)
        return { is: 'kept' };
    const tip = branchTip(root, was.branch);
    if (tip === null || tip === recorded)
        return { is: 'kept' };
    const image = imageOf(root, recorded, was.branch, tip);
    if (image === null)
        return { is: 'ended' };
    // Every commit from the image to the tip, both ends, never a merge commit and never one landed: two
    // works never end on one commit.
    const above = git(root, 'rev-list', '--no-merges', '--ignore-missing', tip, `^${image}`, ...notClaimable(root, board, work))?.split('\n').filter(Boolean) ?? [];
    const theirs = theirsAmong(root, board, work, [image, ...above]);
    if (theirs.has(image))
        return { is: 'theirs' };
    // The newest commit above the image that can be the work's (`ownAuthored`), through any merge commit,
    // only where nothing above the image is another work's; else the image.
    const shared = sharedCopy || above.some((commit) => theirs.has(commit));
    const mine = ownAuthored(root, above, since ?? 0);
    const to = shared ? image : above.find((commit) => mine.has(commit)) ?? image;
    if (to === recorded)
        return shared ? { is: 'theirs' } : { is: 'kept' };
    const own = ownAt(root, to);
    return own === null ? { is: 'kept' } : { is: 'moved', own, shared };
}
/**
 * What no claim reaches, as `^` arguments: what the default branch holds (`landedRefs`), and what any
 * other work of the repository was found merged at (`mergedIn`). Pass `--ignore-missing` with them.
 */
export function notClaimable(root, board, work) {
    const merged = board.agents.flatMap((agent) => agent.work).filter((each) => each.id !== work.id)
        .flatMap((each) => each.where.flatMap((touch) => touch.resource === work.resource && touch.repository?.mergedIn !== undefined ? [`^${touch.repository.mergedIn}`] : []));
    return [...landedRefs(root), ...new Set(merged)];
}
/**
 * Which of these commits are another work's: recorded on another work of the repository, anyone's, by
 * its commit id, or by its change id, so that a record a rebase replayed is still that work's.
 */
export function theirsAmong(root, board, work, commits) {
    const others = board.agents.flatMap((agent) => agent.work).filter((each) => each.id !== work.id)
        .flatMap((each) => each.where.flatMap((touch) => touch.resource === work.resource && touch.repository?.readySha !== undefined ? [[touch.repository.readySha, each]] : []));
    if (others.length === 0 || commits.length === 0)
        return new Map();
    const bySha = new Map(others);
    const byPatch = new Map([...patchesOf(root, others.map(([sha]) => sha))].map(([sha, patch]) => [patch, bySha.get(sha)]));
    const patches = patchesOf(root, commits.filter((commit) => !bySha.has(commit)));
    return new Map(commits.flatMap((commit) => {
        const whose = bySha.get(commit) ?? byPatch.get(patches.get(commit) ?? '');
        return whose === undefined ? [] : [[commit, whose]];
    }));
}
/**
 * What saying ready claims in a copy, the chat's word, with no log read. A commit can be a work's only
 * where (a) its author is this copy's git user, with `.mailmap` applied, and (b) it is not reachable from
 * where the work began in that copy (`startSha`, else the main branch as this copy knows it) and is dated
 * no earlier than a minute before the work's first check-in (`ownAuthored`). Of those, the newest no
 * other work has recorded, by commit or change id (`theirsAmong`). Where every one is another work's, the
 * newest of them (`theirs`); where there is none, `none`.
 */
export function claimAt(root, board, work, start, since, sharedCopy = false) {
    const from = start ?? mainRef(root);
    if (from === null)
        return { is: 'cannot tell', why: mainMissing(root) ?? 'this copy does not know its main branch' };
    const range = git(root, 'rev-list', '--no-merges', '--ignore-missing', '--max-count=500', 'HEAD', `^${from}`, ...notClaimable(root, board, work))?.split('\n').filter(Boolean) ?? [];
    const own = ownAuthored(root, range, since);
    const candidates = range.filter((commit) => own.has(commit));
    const theirs = theirsAmong(root, board, work, candidates);
    const available = candidates.filter((commit) => !theirs.has(commit));
    // In one copy the author and HEAD can be identical for several chats. Assigning
    // the newest and then the next newest would silently swap their commits.
    if (sharedCopy && available.length > 1) {
        return { is: 'cannot tell', why: 'several commits could belong to either chat in this copy. Check in from a separate worktree containing only your changes' };
    }
    const tip = available[0];
    if (tip !== undefined)
        return { is: 'claim', tip };
    return candidates.length > 0 ? { is: 'theirs', tip: candidates[0], work: theirs.get(candidates[0]) } : { is: 'none' };
}
