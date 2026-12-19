// Commit ownership, history and landing evidence. Only checkout can request a bounded fetch.
import { spawnSync } from 'node:child_process';
import { changeIds, replayedIn } from './git-changes.js';
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { readJson, where, writeJson } from './home.js';
import { NO_NETWORK, defaultBranch, git, localGit, mainRef } from './paths.js';
/**
 * The environment of the one fetch: git may never stop to ask. No terminal prompt, no askpass, a
 * credential manager that never opens a window, ssh in batch mode (the person's own ssh command kept);
 * a credential the person's helper already stores is still used.
 */
function fetchEnv(root) {
    const { SSH_ASKPASS: _ssh, GIT_ASKPASS: _git, GIT_NO_LAZY_FETCH: _lazy, ...env } = process.env;
    // Read once a process for each copy.
    const ssh = sshCommands.get(root) ?? git(root, 'config', '--get', 'core.sshCommand') ?? process.env.GIT_SSH_COMMAND ?? 'ssh';
    sshCommands.set(root, ssh);
    return {
        ...env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never',
        GIT_SSH_COMMAND: `${ssh} -o BatchMode=yes -o ConnectTimeout=4`,
    };
}
const sshCommands = new Map();
/** A git call about a merge, which never reaches the network (`localGit`) and never asks. */
function quiet(root, args) {
    const run = spawnSync('git', [...NO_NETWORK, '-c', 'core.askPass=', ...args], { cwd: root, encoding: 'utf8', timeout: 10_000, maxBuffer: 32 * 1024 * 1024, env: { ...localGit(), GIT_TERMINAL_PROMPT: '0' }, stdio: ['ignore', 'pipe', 'ignore'] });
    return { ok: run.status === 0, status: run.status, out: run.status === 0 ? run.stdout.trim() : '' };
}
const HEX = /^[0-9a-f]{7,64}$/i;
/**
 * Read only paths, modes and full Git object ids. Whitespace, binary files and a missing final
 * newline all count. No file contents need to be written to a temporary patch or sent anywhere.
 */
function patchIds(root, args, input) {
    const result = spawnSync('git', [...NO_NETWORK, '-c', 'core.askPass=', ...args], {
        cwd: root, encoding: 'utf8', timeout: 10_000, maxBuffer: 32 * 1024 * 1024,
        env: { ...localGit(), GIT_TERMINAL_PROMPT: '0' }, ...(input === undefined ? {} : { input }),
    });
    return result.status === 0 ? changeIds(result.stdout) : null;
}
/**
 * Whether the main branch here has a commit (`mergedIn`): asked from a hook, so locally only. A reader
 * takes `mergedIn` as the writer's computer's account; this says whether this computer's git has it too.
 */
export const isMerged = (root, commit, ref = mainRef(root)) => ref !== null && HEX.test(commit) && quiet(root, ['merge-base', '--is-ancestor', commit, ref]).ok;
/** The commit the main branch is at here, for `mergedIn`. */
export const mainCommit = (root, ref = mainRef(root)) => ref === null ? null : git(root, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
/** All the time `mergesOf` may spend on the network, the fetch and the listing together. */
const NETWORK_MS = 5_000;
/** Less than this left, and nothing more is asked of the network. */
const LEAST_MS = 250;
/**
 * The one time Align has git reach the network, at a check-out (never from a hook): `git fetch` of the
 * main branch alone from the person's own remote, which moves only that remote-tracking ref, under
 * `fetchEnv`, until `until` at most. Nothing of it goes to Align (docs/THREAT-MODEL.md).
 */
function fetchMain(root, remote, branch, until) {
    const left = until - Date.now();
    return left >= LEAST_MS && spawnSync('git', ['-c', 'core.askPass=', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', 'fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', remote, `refs/heads/${branch}:refs/remotes/${remote}/${branch}`], {
        cwd: root, timeout: left, stdio: 'ignore', env: fetchEnv(root),
    }).status === 0;
}
/**
 * Which of some branches one remote of the person's still has (full refs), asked after `mergesOf`'s one
 * fetch, never from a hook, and in the same way: one `git ls-remote` naming them all, which moves nothing,
 * until `until` at most. Null where the remote could not be asked in time. Nothing of it goes to Align.
 */
function remoteHeads(root, remote, refs, until) {
    const left = until - Date.now();
    if (left < LEAST_MS)
        return null;
    const asked = spawnSync('git', ['-c', 'core.askPass=', 'ls-remote', '--heads', remote, ...refs], {
        cwd: root, timeout: left, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: fetchEnv(root),
    });
    if (asked.status !== 0)
        return null;
    return new Set(asked.stdout.split('\n').flatMap((line) => /^[0-9a-f]+\t(refs\/heads\/.+)$/.exec(line)?.[1] ?? []));
}
/** Why this copy has no main branch to ask, with the step that gives it one (`defaultBranch`); null where it has one. */
export function mainMissing(root) {
    const main = defaultBranch(root);
    return 'why' in main ? main.why : null;
}
// Entries of git's log of HEAD, by what wrote them. A commit made in this copy: a commit, an amend, a
// cherry-pick, a revert.
const MADE_HERE = /^(?:commit|commit \(amend\)|commit \(initial\)|cherry-pick|revert): /;
// A commit a rebase wrote (also `pull … --rebase`): the work's own only where it replays one made here.
const REPLAYED = /^(?:rebase|pull)\b[^:]*\((?:pick|fixup|squash|reword|edit|continue)\): /;
// The head moved to commits made elsewhere: a merge (also one committed by hand), a pull, a checkout, a
// reset, a cherry-pick that fast-forwarded, a rebase starting or ending. Any other entry is not read.
const MOVED = /^(?:cherry-pick: fast-forward$|commit \(merge\): |(?:merge|pull)\b|(?:checkout|switch|reset|clone|branch|am|bisect): |(?:rebase|pull)\b[^:]*\((?:start|finish|abort|skip|quit)\): )/;
/**
 * A piece of work's own last commit in the copy at `root`, by git's log of HEAD there (`git log -g`):
 * the newest commit made in this copy after `since` (the work's first check-in here, by this computer's
 * clock) that is in one of `onto` (refs: the head, the work's branch; one that is gone is passed over).
 * - A commit, an amend, a cherry-pick or a revert is made here. A commit a rebase wrote counts only
 *   where its change id is that of one of those: a replay of a teammate's commit, or of a commit whose
 *   conflict was resolved by hand or folded with others, matches none, and is not counted.
 * - The log's times are whole seconds, so a commit in the second of the check-in is not counted: a
 *   missed commit only costs a tip, a counted one could pass for the work's.
 * - Every chat in one copy shares its commits: where two could each own one, `ownInCopy` (check-in.ts)
 *   records it for neither.
 * With it, where it left the main branch then, the change id of its change from there (what a squash of
 * it would be; none where it changed nothing) and of each own commit (what a rebase and merge would be).
 * Not committed yet where the log shows no commit made here since. Cannot tell, with the reason, where
 * git cannot say which commit is the work's: a rebase's commit that matches none made here, an entry
 * the log holds that no rule reads (a commit under `GIT_REFLOG_ACTION`), times out of order (a pinned
 * committer date; one pinned between the log's last entry and the check-in cannot be seen), own commits
 * that together change nothing, or none still in the head or on the work's branch. A false "merged"
 * is the one thing the rule never risks: what git cannot be sure of is never the work's.
 */
export function ownWork(root, since, { onto }) {
    const run = (...args) => quiet(root, args);
    const read = run('log', '-g', 'HEAD', '--date=unix', '--no-abbrev-commit', '--no-show-signature', '--format=%H%x09%gd%x09%gs');
    const entries = read.ok ? read.out.split('\n').filter(Boolean).map((line) => line.split('\t')) : [];
    if (entries.length === 0)
        return { is: 'cannot tell', why: 'git keeps no log of the commits made in this copy' };
    const after = Math.floor(since / 1000);
    const when = (entry) => Number(/@\{(\d+)\}/.exec(entry[1] ?? '')?.[1] ?? Number.NaN);
    // The log is written in order, so its times fall going back. Where one rises (a pinned committer date,
    // a clock set back) up to the first entry before the check-in, which entries came after it is not known.
    for (let at = 0; at < entries.length; at += 1) {
        const now = when(entries[at]);
        const before = at + 1 < entries.length ? when(entries[at + 1]) : -Infinity;
        if (Number.isNaN(now) || Number.isNaN(before) || now < before)
            return { is: 'cannot tell', why: 'the times in git\'s log of this copy are out of order' };
        if (now <= after)
            break;
    }
    // The log's entries since the check-in, newest first.
    const older = entries.findIndex((entry) => !(when(entry) > after));
    const recent = (older === -1 ? entries : entries.slice(0, older)).flatMap(([commit, , subject = '']) => commit !== undefined && HEX.test(commit) ? [{ commit, subject }] : []);
    if (recent.length === 0) {
        // The log is kept for a time only: where it no longer reaches back to the check-in, it cannot say.
        if (when(entries.at(-1)) > after)
            return { is: 'cannot tell', why: 'git no longer keeps the log of this copy back to its first check-in' };
        // Written since the check-in, yet with nothing dated after it: an entry was dated before its time
        // (a pinned committer date), or the log was rewritten.
        const file = run('rev-parse', '--git-path', 'logs/HEAD').out;
        const written = file === '' ? Number.NaN : (() => { try {
            return statSync(resolve(root, file)).mtimeMs;
        }
        catch {
            return Number.NaN;
        } })();
        return !(written <= since) ? { is: 'cannot tell', why: 'the times in git\'s log of this copy are out of order' } : { is: 'not committed yet' };
    }
    // The log no longer follows the head (it stopped being written): what came since is not known.
    if (entries[0][0] !== run('rev-parse', 'HEAD').out)
        return { is: 'cannot tell', why: 'git\'s log of this copy no longer follows its head' };
    const plain = (subject) => MADE_HERE.test(subject) && !MOVED.test(subject);
    // Each commit's own change id, against its first parent, read in one call for the commits that need it.
    const idOf = new Map();
    const readIds = (commits) => {
        const unread = [...new Set(commits)].filter((commit) => !idOf.has(commit));
        if (unread.length === 0)
            return true;
        const ids = patchIds(root, COMMITS, `${unread.join('\n')}\n`);
        for (const [id, commit] of ids ?? [])
            if (commit !== undefined && id !== undefined)
                idOf.set(commit, id);
        return ids !== null;
    };
    // A replay is the work's where its patch is one made here: then every commit's id is needed.
    if (recent.some((each) => REPLAYED.test(each.subject)) && !readIds(recent.map((each) => each.commit)))
        return { is: 'cannot tell', why: 'git could not read the commits made in this copy' };
    const ownIds = new Set(recent.flatMap((each) => plain(each.subject) && idOf.has(each.commit) ? [idOf.get(each.commit)] : []));
    // Whether a commit made since the check-in is in a ref: the ref's line is listed once, down to the head
    // at the check-in, which no commit made since can be in; git is asked one by one only past the list.
    const LISTED = 20_000;
    const atCheckIn = older === -1 ? undefined : entries[older][0];
    const cut = atCheckIn !== undefined && HEX.test(atCheckIn) ? [`^${atCheckIn}`] : [];
    const lineOf = new Map();
    const inRef = (commit, ref) => {
        if (!lineOf.has(ref))
            lineOf.set(ref, new Set(run('rev-list', `--max-count=${LISTED}`, ref, ...cut).out.split('\n').filter(Boolean)));
        const line = lineOf.get(ref);
        return line.has(commit) || (line.size >= LISTED && run('merge-base', '--is-ancestor', commit, ref).ok);
    };
    const refs = onto.filter((ref) => run('rev-parse', '--verify', '--quiet', `${ref}^{commit}`).ok);
    let made = false;
    let tip;
    for (const { commit, subject } of recent) {
        if (REPLAYED.test(subject)) {
            const id = idOf.get(commit);
            // A rebase's commit that replays none made here: the work's last commit is not known, and an older one is not it.
            if (id === undefined || !ownIds.has(id))
                return { is: 'cannot tell', why: 'a rebase here rewrote commits that git cannot match to commits made here' };
        }
        else if (MOVED.test(subject))
            continue;
        else if (!MADE_HERE.test(subject))
            return { is: 'cannot tell', why: 'git\'s log of this copy holds an entry it cannot read' };
        made = true;
        if (refs.some((ref) => inRef(commit, ref))) {
            tip = commit;
            break;
        }
    }
    if (tip === undefined) {
        if (!made)
            return { is: 'not committed yet' };
        return { is: 'cannot tell', why: refs.length < onto.length ? 'the commits made here are no longer in the head, and its branch is gone' : 'the commits made here are no longer in the head or on its branch' };
    }
    // Its own commits on the tip's line, newest first: made here since the check-in (or replays of those).
    const end = tip;
    const mine = recent.slice(recent.findIndex((each) => each.commit === end)).filter(({ commit, subject }) => (REPLAYED.test(subject) ? ownIds.has(idOf.get(commit) ?? '') : plain(subject)) && inRef(commit, end));
    // What they changed together, from before the oldest of them: nothing, and there is nothing of the
    // work's to find (a commit and its revert, on a branch that may hold a teammate's commits too).
    const first = mine.at(-1).commit;
    if (run('rev-parse', '--verify', '--quiet', `${first}^1`).ok && run('diff', '--quiet', '--no-ext-diff', '--ignore-submodules=none', `${first}^1`, tip).status === 0) {
        return { is: 'cannot tell', why: 'its own commits change nothing' };
    }
    const main = defaultBranch(root);
    const ref = 'ref' in main ? main.ref : null;
    const base = ref === null ? '' : run('merge-base', tip, ref).out;
    // Each own commit's change, so that a rebase-and-merge of its commits one by one is found.
    // Only where every one is known: a commit with no id must be one that changed nothing.
    const listed = mine.length <= 20 && readIds(mine.map(({ commit }) => commit))
        && mine.every(({ commit }) => idOf.has(commit) || run('diff', '--quiet', '--no-ext-diff', '--ignore-submodules=none', `${commit}^1`, commit).status === 0);
    const each = mine.flatMap(({ commit }) => idOf.get(commit) ?? []);
    const changes = listed && each.length > 0 ? { changes: each } : {};
    if (!HEX.test(base))
        return { is: 'committed', own: { tip, base: null, change: null, ...changes } };
    if (run('diff', '--quiet', '--no-ext-diff', base, tip).status === 0)
        return { is: 'committed', own: { tip, base, change: null, ...changes } };
    const change = patchIds(root, ['-c', 'core.quotePath=true', 'diff', ...PATCH, base, tip])?.[0]?.[0];
    return change === undefined ? { is: 'cannot tell', why: 'git could not read its change in this copy' } : { is: 'committed', own: { tip, base, change, ...changes } };
}
/**
 * Where a branch claimed at ready ends now: the local branch, wherever the copy's head is; where it is
 * gone, the branch as a remote last showed it; else nothing.
 */
export function branchTip(root, branch) {
    const local = quiet(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]);
    if (local.ok && HEX.test(local.out))
        return local.out;
    const remote = quiet(root, ['for-each-ref', '--format=%(objectname)', `refs/remotes/*/${branch}`]).out.split('\n').find((each) => HEX.test(each));
    return remote ?? null;
}
/** This copy's git user, as git reports it, with `.mailmap` applied: its email, in lower case; null where git has none. */
export function gitUser(root) {
    const ident = /^(.*) <([^>]*)> \d+ [+-]\d{4}$/.exec(quiet(root, ['var', 'GIT_AUTHOR_IDENT']).out);
    if (ident === null)
        return null;
    const mapped = /<([^>]*)>\s*$/.exec(quiet(root, ['check-mailmap', `${ident[1]} <${ident[2]}>`]).out)?.[1] ?? ident[2];
    return mapped.toLowerCase();
}
/** Of these commits, those that can be a work's (SHAPE 1.3): written by this copy's git user, with `.mailmap` applied, and dated no earlier than a minute before `since`. */
export function ownAuthored(root, commits, since) {
    const me = gitUser(root);
    if (me === null || commits.length === 0)
        return new Set();
    const read = quiet(root, ['show', '-s', '--no-show-signature', '--format=%H%x09%aE%x09%at', ...commits]).out.split('\n');
    const from = Math.floor(since / 1000) - 60;
    return new Set(read.flatMap((line) => {
        const [commit = '', email = '', at = ''] = line.split('\t');
        return HEX.test(commit) && email.toLowerCase() === me && Number(at) >= from ? [commit] : [];
    }));
}
/**
 * What the default branch holds, as `^` arguments: its remote-tracking ref, and its local ref unless the
 * head is on it, where its unpushed commits are the work's own. A commit these reach has landed already,
 * and is never a work's claim (SHAPE 1.3).
 */
export function landedRefs(root) {
    const main = defaultBranch(root);
    if (!('ref' in main))
        return [];
    const local = `refs/heads/${main.branch}`;
    const onIt = git(root, 'symbolic-ref', '--quiet', 'HEAD') === local;
    // Callers pass --ignore-missing: a local default branch is not always there.
    return [...(main.remote === null ? [] : [`^${main.ref}`]), ...(onIt ? [] : [`^${local}`])];
}
/** The change id of each of these commits this copy holds, by commit, never a merge commit's: one read. */
export function patchesOf(root, commits) {
    if (commits.length === 0)
        return new Map();
    const held = quiet(root, ['rev-list', '--no-walk=unsorted', '--no-merges', '--ignore-missing', ...commits]).out.split('\n').filter((each) => HEX.test(each));
    if (held.length === 0)
        return new Map();
    return new Map((patchIds(root, COMMITS, `${held.join('\n')}\n`) ?? []).flatMap(([id, commit]) => id === undefined || commit === undefined ? [] : [[commit, id]]));
}
/**
 * The claimed commit's image on its branch now: what is followed is the commit a work recorded at ready,
 * never the tip. Through the branch's own log, from the claimed commit on: a commit on top keeps the
 * image. An amend to the message keeps the change. A content amend needs a fresh ready since a whole
 * replacement looks the same as a small fix. A rebase follows the exact change in the new range. With
 * none the chain ends; a reset, or the branch built again, ends it. The image counts only where it is an
 * ancestor of `tip` or is the tip; else, and where the chain ended, null.
 */
export function imageOf(root, recorded, branch, tip) {
    const descends = (from, to) => from === to || quiet(root, ['merge-base', '--is-ancestor', from, to]).ok;
    if (descends(recorded, tip))
        return recorded;
    const read = quiet(root, ['log', '-g', `refs/heads/${branch}`, '--no-abbrev-commit', '--no-show-signature', '--format=%H%x09%gs']);
    const entries = read.ok ? read.out.split('\n').filter(Boolean).map((line) => line.split('\t')) : [];
    const at = entries.findIndex(([commit]) => commit === recorded);
    if (entries[0]?.[0] !== tip || at === -1)
        return null;
    const main = mainRef(root);
    const idOf = (commit) => patchIds(root, COMMITS, `${commit}\n`)?.[0]?.[0];
    let image = recorded;
    for (let index = at - 1; index >= 0; index -= 1) {
        const [commit = '', subject = ''] = entries[index];
        if (descends(image, commit))
            continue;
        if (/^commit \(amend\): /.test(subject) && entries[index + 1]?.[0] === image) {
            const id = idOf(image);
            if (id === undefined || idOf(commit) !== id)
                return null;
            image = commit;
        }
        else if (/^(?:rebase|pull)\b/.test(subject)) {
            const id = idOf(image);
            const range = quiet(root, ['rev-list', '--no-merges', '--max-count=200', commit, ...(main === null ? [] : [`^${main}`])]).out.split('\n').filter(Boolean);
            const ids = id === undefined || range.length === 0 ? null : patchIds(root, COMMITS, `${range.join('\n')}\n`);
            const matches = ids?.filter(([each]) => each === id);
            const replayed = matches?.length === 1 ? matches[0][1] : undefined;
            if (replayed === undefined)
                return null;
            image = replayed;
        }
        else
            return null;
    }
    return descends(image, tip) ? image : null;
}
/**
 * The facts recorded for a commit a work's record moved to (`continues`): where it left the main branch,
 * its change from there, and each of its commits' changes since, as `ownWork` gives them. Null where git
 * cannot read them.
 */
export function ownAt(root, tip) {
    const main = defaultBranch(root);
    const base = 'ref' in main ? quiet(root, ['merge-base', tip, main.ref]).out : '';
    if (!HEX.test(base))
        return { tip, base: null, change: null };
    const commits = quiet(root, ['rev-list', '--no-merges', '--max-count=21', tip, `^${base}`]).out.split('\n').filter(Boolean);
    const ids = commits.length === 0 || commits.length > 20 ? null : patchIds(root, COMMITS, `${commits.join('\n')}\n`);
    const each = (ids ?? []).map(([id]) => id);
    const changes = ids !== null && each.length > 0 ? { changes: each } : {};
    if (quiet(root, ['diff', '--quiet', '--no-ext-diff', base, tip]).status === 0)
        return { tip, base, change: null, ...changes };
    const change = patchIds(root, ['-c', 'core.quotePath=true', 'diff', ...PATCH, base, tip])?.[0]?.[0];
    return change === undefined ? null : { tip, base, change, ...changes };
}
// Quote every non-ASCII and nonprinting path byte. Raw deltas have one line per path.
const PATCH = ['--raw', '--no-abbrev', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-relative', '--ignore-submodules=none'];
const COMMITS = ['-c', 'core.quotePath=true', 'log', '--no-walk=unsorted', '--stdin', '--diff-merges=first-parent', '--no-abbrev-commit', '--no-show-signature', '--no-notes', '--format=commit %H', ...PATCH];
/** How many of the main branch's commits since a work left it are looked through for its squash. */
const SCAN = 500;
/**
 * Kept on this computer, so that nothing is read twice:
 * - `ids`: of the main branch's commits, the change id of each, by commit, read once whatever work asks;
 *   '' for a commit that changed nothing. The 5,000 read last are kept.
 * - `judged`: for each recorded work (by `judgedKey`), the main-branch commit it was last judged against
 *   and what git said then, merged or not yet. While main is that same commit, the answer is the same.
 *   The 500 judged last are kept.
 * Stamped with how the ids were read (`PATCH_READ`): a file written another way is read again. A write
 * that fails costs only reading again.
 */
const PATCH_READ = 3;
const judgedKey = (work) => [work.tip, work.base ?? '', work.change ?? '', ...(work.changes ?? [])].join(':');
const patchCache = {
    read: (home) => {
        const read = readJson(where(home).patchIds);
        const ok = read !== null && typeof read === 'object' && read.v === PATCH_READ;
        const of = (value) => ok && value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : [];
        const isJudged = (value) => {
            const was = value;
            return was !== null && typeof was === 'object' && typeof was.main === 'string' && HEX.test(was.main)
                && (was.merge?.is === 'not yet' || (was.merge?.is === 'merged' && typeof was.merge.commit === 'string' && HEX.test(was.merge.commit)));
        };
        return {
            ids: Object.fromEntries(of(read?.ids).filter(([, id]) => typeof id === 'string')),
            judged: Object.fromEntries(of(read?.judged).filter(([, was]) => isJudged(was))),
        };
    },
    write: (home, ids, judged) => {
        try {
            writeJson(where(home).patchIds, { v: PATCH_READ, ids: Object.fromEntries(Object.entries(ids).slice(-5000)), judged: Object.fromEntries(Object.entries(judged).slice(-500)) });
        }
        catch { /* read again next time */ }
    },
};
/**
 * Whether each recorded work (`ownWork`: its tip, where it left the main branch, its change) is in the
 * main branch, with no knowledge of how it got there. Merged, with the main-branch commit it came in by,
 * where its tip is in the main branch, or where a commit on the main branch's first-parent line since it
 * left has its change (a squash), or commits there have each of its own commits' changes (a rebase and
 * merge). Else not yet, while its branch is on the remote it tracks, or tracks none. Cannot tell, with
 * the reason, where git could not look: no known main branch (the one default branch,
 * `defaultBranch`, as for which board), an object missing here, a change git could not read, more than 500 commits to look
 * through, or, after the fetch and one listing of the branches still "not yet" on the remotes they
 * track, its branch gone with its change not found. The fetch and the listing share five seconds; what
 * is left unasked, or a listing that fails, stays not yet. With `fetch`, the main branch is fetched once
 * first (`fetchMain`); where that fails, this copy is asked. Main's patches are read once for every work,
 * and each work's answer is kept with the main commit it was judged against (`patchCache`).
 *
 * Limits, accepted as they are:
 * - A squash after a teammate's edit, or a conflict resolved in the merge, has another change id: no
 *   other signal is used. Where its branch is deleted only after check-out, it reads not yet until the
 *   30 days pass, since a check-in never asks the network.
 * - When another change to the same file was folded in, the new file has another object id. The
 *   result stays not yet without other evidence, even for a clean rebase.
 * - `ownWork` reads cannot tell for a `rebase -i` squash between ready and check-out, a cherry-pick
 *   finished with `--continue`, `rebase -x`, and an empty commit alone.
 */
export function mergesOf(root, home, works, { fetch }) {
    const cannot = (why) => ({ is: 'cannot tell', why });
    const main = defaultBranch(root);
    if (!('ref' in main))
        return works.map(() => cannot(main.why));
    const until = Date.now() + NETWORK_MS;
    if (fetch && works.length > 0 && main.remote !== null)
        fetchMain(root, main.remote, main.branch, until);
    const run = (...args) => quiet(root, args);
    // Pin the exact default branch commit for this entire judgement, including its cache key.
    const at = run('rev-parse', '--verify', '--quiet', `${main.ref}^{commit}`).out;
    if (!HEX.test(at))
        return works.map(() => cannot('this copy has no main branch to ask'));
    const { ids: known, judged } = patchCache.read(home);
    let changed = false;
    const has = (commit) => commit !== null && HEX.test(commit) && run('cat-file', '-e', `${commit}^{commit}`).ok;
    // Judged before against this same main commit: the same answer, and no git. Else first the tip in the
    // main branch, then the commits to look through for its change.
    const asked = works.map((work) => {
        const { tip, base, change, changes } = work;
        const was = judged[judgedKey(work)];
        if (was !== undefined && was.main === at)
            return was.merge;
        if (has(tip) && run('merge-base', '--is-ancestor', tip, at).ok) {
            // The oldest commit of the main branch's first-parent line that descends from the tip; on the line itself (a fast-forward), the tip.
            const oldest = run('rev-list', '--first-parent', '--ancestry-path', `${tip}..${at}`).out.split('\n').filter(Boolean).at(-1);
            const commit = oldest === undefined || run('rev-parse', `${oldest}^1`).out === run('rev-parse', tip).out ? run('rev-parse', tip).out : oldest;
            return HEX.test(commit) ? { is: 'merged', commit } : cannot('git did not answer');
        }
        if (change === null && changes === undefined)
            return has(tip) ? { is: 'not yet' } : cannot('its commit is not in this copy');
        if (!has(base) || !run('merge-base', '--is-ancestor', base, at).ok)
            return cannot('where it left the main branch is not in this copy');
        const since = run('rev-list', '--first-parent', `--max-count=${SCAN + 1}`, `${base}..${at}`);
        if (!since.ok)
            return cannot('git did not answer');
        const commits = since.out.split('\n').filter(Boolean);
        return commits.length > SCAN ? cannot(`it left the main branch more than ${SCAN} commits ago`) : commits;
    });
    const unread = [...new Set(asked.flatMap((each) => Array.isArray(each) ? each.filter((commit) => known[commit] === undefined) : []))];
    let read = true;
    if (unread.length > 0) {
        const ids = patchIds(root, COMMITS, `${unread.join('\n')}\n`);
        if (ids === null)
            read = false;
        else {
            const byCommit = new Map(ids.map(([id, commit]) => [commit, id]));
            for (const commit of unread) {
                const id = byCommit.get(commit);
                // No id came back: kept as having changed nothing only where git says so; else not kept, and the
                // works that would look through it cannot tell.
                if (id !== undefined)
                    known[commit] = id;
                else if (run('diff', '--quiet', '--no-ext-diff', '--ignore-submodules=none', `${commit}^1`, commit).status === 0)
                    known[commit] = '';
            }
            changed = true;
        }
    }
    // Which answers came from looking for its change, now or when judged before: only those can be a merge git cannot match.
    const searched = works.map((work, index) => Array.isArray(asked[index]) || (judged[judgedKey(work)]?.main === at && (work.change !== null || work.changes !== undefined)));
    const found = asked.map((each, index) => {
        if (!Array.isArray(each))
            return each;
        if (!read || each.some((commit) => known[commit] === undefined))
            return cannot('git could not read the main branch\'s changes in this copy');
        const { change, changes } = works[index];
        // Its whole change in one commit (a squash), else each of its commits' changes (a rebase and merge):
        // the newest of them brought it in.
        const whole = change === null ? undefined : each.find((commit) => known[commit] === change);
        if (whole !== undefined)
            return { is: 'merged', commit: whole };
        const replay = replayedIn(each, known, changes);
        if (replay !== null)
            return { is: 'merged', commit: replay };
        return { is: 'not yet' };
    });
    // Kept: what git said against this main commit, merged or not yet, newest last.
    for (const [index, merge] of found.entries()) {
        const key = judgedKey(works[index]);
        if (merge.is === 'cannot tell' || (judged[key]?.main === at && judged[key]?.merge.is === merge.is))
            continue;
        delete judged[key];
        judged[key] = { main: at, merge };
        changed = true;
    }
    if (changed)
        patchCache.write(home, known, judged);
    // Not found. Its branch pushed and since gone from the remote is the usual sign of a merge that git
    // cannot match (a squash after a teammate's edit, a conflict resolved, a rebase of several commits):
    // with the fetch, one listing of those works' branches on the remote each tracks, within the same five
    // seconds. A branch that tracks no remote's branch of the same push (`branch.<name>.remote` and
    // `.merge`) is never asked about, nor judged gone; where the remote cannot be asked in time, they
    // stay not yet.
    const waiting = fetch ? works.flatMap((work, index) => found[index].is === 'not yet' && searched[index] && work.branch !== undefined ? [work.branch] : []) : [];
    // Every branch's upstream, read in one call (`-z`: a name may hold any character but a newline's kin).
    const config = waiting.length === 0 ? [] : run('config', '-z', '--get-regexp', '^branch\\..*\\.(remote|merge)$').out.split('\0').filter(Boolean);
    const upstream = new Map(config.map((each) => [each.slice(0, each.indexOf('\n')), each.slice(each.indexOf('\n') + 1)]));
    const tracked = (branch) => {
        if (branch === undefined || !waiting.includes(branch))
            return null;
        const remote = upstream.get(`branch.${branch}.remote`) ?? '';
        const merge = upstream.get(`branch.${branch}.merge`) ?? '';
        return remote === '' || remote === '.' || !merge.startsWith('refs/heads/') ? null : { remote, ref: merge };
    };
    const asking = works.map((work, index) => found[index].is === 'not yet' && searched[index] ? tracked(work.branch) : null);
    const there = new Map();
    if (fetch) {
        for (const remote of new Set(asking.flatMap((each) => each?.remote ?? []))) {
            there.set(remote, remoteHeads(root, remote, [...new Set(asking.flatMap((each) => each?.remote === remote ? [each.ref] : []))], until));
        }
    }
    return found.map((each, index) => {
        const on = asking[index];
        const heads = on === null || on === undefined ? null : there.get(on.remote) ?? null;
        return on && heads !== null && !heads.has(on.ref) ? cannot('its branch is gone and its change is not found in main as it was') : each;
    });
}
