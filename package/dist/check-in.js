// check_in: "I am starting this, there."
// One `work` entry for the chat's task, rewritten while it is open: where it is, a list of touches,
// one for each resource it touches (repositories by the paths given, others by `on`); the chat's
// `agent` entry kept up; and the briefing as the reply.
//
// What else a check-in does, by ids the client holds and never by guessing from words:
// - At the first check-in show unfinished work on this branch without taking it over.
//   A branch is a place to work, never proof of chat continuity.
// - This person's finished work whose ready commit, in a repository this computer has, is in its main
//   branch gets `mergedIn` on that touch. Merged is never stored: work is merged once every touch with
//   a commit has `mergedIn` (`workMerged`, shared), each from its own repository's git.
// - Other open work meeting this one goes in the work's `met`, the first time: what the briefing shows
//   now, and what a hook showed since the last call (the chat file's `met`; no hook writes the board).
// - `where` is replaced whole, and the reply says what it no longer holds, so a claim never vanishes unsaid.
//
// The same check-in again, straight after (`lastCall`, a keyed hash of what it was given), brings the
// whole briefing once more, since the reply may have been lost; after that, while nothing of this
// chat's changes, it brings a short reply and only what is new.
import { reportedReads, withReads } from './resources/verified.js';
import { plainOf } from './say.js';
import { recordShown } from './delivery.js';
import { existsSync, readdirSync } from 'node:fs';
import { claimAt, copyShared, followRecord } from './claims.js';
import { withActiveWork } from './work-lock.js';
import { dirname, join } from 'node:path';
import { leftOutSaid, uncoveredOn, uncoveredSaid } from './uncovered.js';
import { ENDED_MS, LIMITS, boardOf, coversPath, laterCheckIns, newId, nowFrom, ownEdit, quoted, sameAddress, some } from './shared/index.js';
import { NOTHING_SEEN, briefing, news, openOf, overlapsOf, seenAfter, seenWhole, withOwed } from './briefing.js';
import { failed, isReply, openCall, readBoard, readGiven } from './call.js';
import { copiesOf, copyFor, copyKey, copyOfWork, gitFacts, placeCopy, stillOn, seenByGit } from './git-facts.js';
import { chooseBoard, heldWorkBoards, holdChoice, noteHeldWork, noteOpenWork } from './chat.js';
import { refusedSaid, BOARD_FILE, copiedHere, findRepository, git, labelsOf, mainRef, movedTo, PATH_LEFT_OUT, existingFolder, readRecords, remoteOf, repoAt, sortPaths, whichBoard } from './paths.js';
import { isMerged, ownAuthored, patchesOf, mergesOf, ownAt } from './git-evidence.js';
import { joinLinkOf } from './home.js';
import { newerLine } from './notices.js';
import { factsAt, joined, onTouches, partsSaid, repositoriesOf, resourceName, tooMuch } from './resources/index.js';
import { commitSaid, recordedOf, uncommittedUnder, withoutReady } from './resources/repository.js';
import { toolNamed } from './tool-table.js';
import { who } from './say.js';
import { currentWork, isOpen, workState } from './work-state.js';
import { authorFor, keepOnBoard } from './on-board.js';
import { hereOnBoard, isHere } from './context.js';
import { put, withWritten } from './write.js';
import { introducingChat, notTheWork, saySteps, verifyConnection } from './intro.js';
const TOOL = toolNamed('check_in');
/** A ready that found nothing to claim: what the copy holds since the work began, and why none is yours. */
function noneSaid(root, name, start) {
    const from = start ?? mainRef(root);
    const since = from === null ? 0 : Number(git(root, 'rev-list', '--count', 'HEAD', `^${from}`) ?? 0);
    if (since === 0)
        return `No commit of yours in ${name} yet: this copy has none since the work began${from === null ? '' : `, at ${commitSaid(root, from)}, which is not this work's`}. Say ready again after you commit.`;
    return `No commit of yours in ${name}: this copy has ${since === 1 ? 'one commit' : `${since} commits`} since the work began, and none can be yours: a commit is a work's only where this copy's git user wrote it, no earlier than a minute before the work's first check-in, and never a merge commit or one the main branch already holds.`;
}
/**
 * Whether the main branch as this copy knows it already holds a commit of this chat's made since a
 * start, by id or by its change (a squash): then a carried start is not taken there, so that a new
 * task's ready never claims an older task's merged commit (`ChatFile.carried`).
 */
function mainHoldsSince(root, start, since) {
    const main = mainRef(root);
    if (main === null)
        return false;
    const range = git(root, 'rev-list', '--no-merges', '--ignore-missing', '--max-count=200', 'HEAD', `^${start}`)?.split('\n').filter(Boolean) ?? [];
    const own = ownAuthored(root, range, since);
    const mine = range.filter((commit) => own.has(commit));
    if (mine.length === 0)
        return false;
    if (mine.some((commit) => isMerged(root, commit, main)))
        return true;
    const onMain = new Set(patchesOf(root, git(root, 'rev-list', '--no-merges', '--max-count=300', main)?.split('\n').filter(Boolean) ?? []).values());
    return [...patchesOf(root, mine).values()].some((patch) => onMain.has(patch));
}
/**
 * This chat's checked-out work on other boards, still counting for overlap there (`AgentNow.held`), is
 * marked moved on once the chat checks in to work here: its own entry, rewritten. A board not reachable
 * now keeps its note, for the next check-in. Here, the open work itself ends the hold.
 */
async function movedOn(here, chat) {
    for (const [board, work] of Object.entries(heldWorkBoards(here.home, here.product, chat))) {
        if (board !== here.conn.boardId) {
            const there = await hereOnBoard({ home: here.home, product: here.product, board }).catch(() => null);
            if (there === null || !isHere(there))
                continue;
            await there.board.catchUp();
            const entry = (await there.board.entries(['work']))?.entries.find((each) => each.t === 'work' && each.id === work);
            if (entry?.t === 'work' && entry.state === 'finished' && entry.movedOn !== true) {
                const { at: _at, changed: _changed, ...stored } = entry;
                await put(there, { ...stored, movedOn: true });
            }
        }
        noteHeldWork(here.home, here.product, chat, board, null);
    }
}
/** Whether this copy still holds a commit, or its patch: in its head or in its main branch. */
function holds(root, commit) {
    const main = mainRef(root);
    if (isMerged(root, commit, 'HEAD') || (main !== null && isMerged(root, commit, main)))
        return true;
    const patch = patchesOf(root, [commit]).get(commit);
    if (patch === undefined)
        return false;
    const recent = git(root, 'rev-list', '--no-merges', '--max-count=300', 'HEAD', ...(main === null ? [] : [main]))?.split('\n').filter(Boolean) ?? [];
    return [...patchesOf(root, recent).values()].includes(patch);
}
/** Asked again for 30 days after it finished: a work not merged by then is left as it is. */
const RECENT_MS = 30 * 24 * 60 * 60 * 1000;
const recent = (work) => work.finishedAt !== undefined && Date.now() - Date.parse(work.finishedAt) <= RECENT_MS;
// Only report paths that once existed on this copy's main branch. A
// teammate's new path may simply be ahead of this checkout.
export function movedPlaces(board, repo, root) {
    const places = board.places.filter(p => p.resource === repo);
    const paths = [...new Set(places.flatMap(p => p.parts))];
    if (!paths.length)
        return [];
    const ref = mainRef(root);
    if (!ref)
        return [];
    const listed = git(root, '--literal-pathspecs', 'ls-tree', '-t', '-z', '--name-only', ref, '--', ...paths);
    if (listed === null)
        return [];
    const present = new Set(listed.split('\0'));
    const out = [];
    for (const place of places) {
        const changes = new Map();
        for (const path of place.parts) {
            if (present.has(path))
                continue;
            const move = movedTo(root, path, ref);
            if (move)
                changes.set(path, move.to);
        }
        if (changes.size)
            out.push({ place, changes });
    }
    return out;
}
/**
 * The edit that keeps a repository's title and address as this clone's remote says them,
 * or null when they are as stored. Only from a remote:
 * two clones with no remote, in folders of different names, would rewrite each other's. An address
 * that is another address than the one stored is not changed here: the repository moved, or the file
 * was copied into another, which is put to the person.
 */
export function repositoryKeptCurrent(board, entries, repo, root, author) {
    const repository = repositoriesOf(board).find((each) => each.id === repo);
    const labels = labelsOf(root);
    if (repository === undefined || labels.address === undefined)
        return null;
    if (repository.address !== undefined && !sameAddress(repository.address, labels.address))
        return null;
    // Two clones may spell one address, or the name in it, two ways: only a real change is written, or
    // they would rewrite each other's on every check-in. An address stored is kept as it is spelled.
    const sameName = repository.title.normalize('NFC').toLowerCase() === labels.title.normalize('NFC').toLowerCase();
    if (sameName && repository.address !== undefined)
        return null;
    return { t: 'edit', id: ownEdit(entries, author.member, repo)?.id ?? newId(), author, of: repo, what: 'resource', title: sameName ? repository.title : labels.title, address: repository.address ?? labels.address };
}
/** The repository this clone is, as a resource under the id its .align-board names, where the board holds nothing of that id. */
export function repositoryDeclared(board, entries, repo, root, author) {
    if (board.resources.some((each) => each.id === repo) || entries.some((each) => each.id === repo))
        return null;
    return { t: 'resource', id: repo, author, kind: 'repository', ...labelsOf(root) };
}
/**
 * What puts this repository on the board, or on one repository of it, said for where the call runs:
 * from the server, the `boards` tool (a Codex agent's shell cannot reach the relay or write
 * ~/.align); from the shell, `align init`. `repo`: an id, "new", or a word to fill in.
 */
export function setUpWords(from, board, repo) {
    return from === 'server' ? `call boards with join "${board}"${repo === undefined ? '' : ` and repo "${repo}"`}`
        : `run "align boards --join ${board}${repo === undefined ? '' : ` --repo ${repo}`}"`;
}
/** Which repository of the board the call runs in, with its folder: from its `.align-board`, else by its remote or folder name. */
export function repositoryOf(call, board, paths = []) {
    const { here } = call;
    if (here.at === null)
        return `From this folder, paths name nothing on the board${paths.length === 0 ? '' : `: ${some(paths.map(quoted), 4)}`}. Name what you work on with on instead, as "<resource> > <place>": a tracker, a document or another of the board's resources, by its title, and its part.`;
    if (here.repo !== null)
        return { id: here.repo, root: here.at.root };
    const repositories = repositoriesOf(board);
    const found = findRepository({ remote: remoteOf(here.at.root), name: labelsOf(here.at.root).title }, repositories);
    if (found.length === 1)
        return { id: found[0].id, root: here.at.root };
    if (found.length > 1) {
        return [`This repository's ${BOARD_FILE} does not say which repository of the board it is, and ${found.length} of them match it: ${found.map((each) => `${quoted(each.title)}${each.address === undefined ? '' : ` (${each.address})`}, id ${each.id}`).join('; ')}.`,
            `Ask your person which it is, then ${setUpWords(call.from, here.conn.boardId, '<its id>')} here, which writes it in the file. If it is none of them, ${setUpWords(call.from, here.conn.boardId, 'new')} adds it to the board.`].join('\n');
    }
    return damagedSaid(here, board, call.from) ?? `This repository is not on the board yet. Tell your person; on their say, ${setUpWords(call.from, here.conn.boardId)} in this repository, which puts it on the board.`;
}
/**
 * A file read from the default branch or the working tree that names the board and no repository of
 * it, where no repository of the board matches this one, is damaged, as one written by hand may be:
 * its repo line is missing. Said with the step that mends it, alike by check-in, status and the
 * session-start hook; null where the file is whole or none of this kind decides.
 */
export function damagedSaid(here, board, from) {
    if (here.at === null || here.repo !== null || !(here.by.rule === 'default' || here.by.rule === 'tree'))
        return null;
    if (findRepository({ remote: remoteOf(here.at.root), name: labelsOf(here.at.root).title }, repositoriesOf(board)).length > 0)
        return null;
    return `This repository's ${BOARD_FILE}${here.by.rule === 'default' ? ` on ${here.by.branch.replace(/^refs\/(remotes|heads)\//, '')}` : ''} names the board ${here.conn.boardId} but has no repo line, so it does not say which repository of the board this is. Tell your person; on their say, ${setUpWords(from, here.conn.boardId)} in this repository: it puts the repository on the board and writes the line${here.by.rule === 'default' ? ', to commit and merge' : ''}.`;
}
/**
 * The copy of a repository a piece of work is judged from, on this computer: the one noted for the
 * work's touch of it, while it is still that repository's folder, else the one this computer knows for
 * the repository (`rootOf`). Null where neither is: such a touch records no commit and is never marked merged.
 */
export function copyOfTouch(call, chat, work, repo) {
    const noted = copyOfWork(call.here.home, call.here.product.id, chat, copyKey(work, repo));
    if (noted !== null)
        return stillOn(call.here.home, noted, call.here.conn.boardId, repo) ? noted : null;
    return rootOf(call, repo);
}
/**
 * The folder of a repository of the board on this computer: the one the call runs in; else one where
 * init or join ran; else a sibling of the call's folder whose own marker names it (a product is often
 * sibling repositories). Read here only; null where none is found.
 */
export function rootOf(call, repo) {
    const { here } = call;
    if (repo === here.repo && here.at !== null)
        return here.at.root;
    // A folder where init or join ran, judged by the one rule (paths.ts, whichBoard) as a chat there would be.
    for (const each of Object.values(readRecords(here.home))) {
        if (each.repo !== repo || each.board !== here.conn.boardId || !existsSync(each.root))
            continue;
        const found = whichBoard(here.home, each.root, () => true);
        if (found.on && found.board === here.conn.boardId && found.repo === repo)
            return found.at.root;
    }
    const from = dirname(here.at?.root ?? here.folder);
    let names = [];
    try {
        names = readdirSync(from).filter((name) => !name.startsWith('.')).sort().slice(0, 50);
    }
    catch {
        return null;
    }
    for (const name of names) {
        // Each sibling by the one rule (paths.ts, whichBoard), as a chat in it would be judged; its own root only.
        const found = whichBoard(here.home, join(from, name), () => true);
        if (found.on && found.at.root === existingFolder(join(from, name)) && found.board === here.conn.boardId && found.repo === repo)
            return found.at.root;
    }
    return null;
}
/**
 * Finished works whose touches git now shows merged: each repository touch with its own last commit
 * recorded and no `mergedIn` yet is asked of git in that repository's folder here, once per repository
 * for all the works (`mergesOf`); one touch's git never marks another's. Only the works that changed.
 */
export function mergedWhere(works, rootOfRepo, home, { fetch }) {
    const asked = new Map();
    works.forEach((work, w) => work.where.forEach((touch, t) => {
        if (touch.repository?.readySha === undefined || touch.repository.mergedIn !== undefined)
            return;
        asked.set(touch.resource, [...asked.get(touch.resource) ?? [], { work: w, touch: t }]);
    }));
    const wheres = works.map((work) => [...work.where]);
    const changed = new Set();
    for (const [resource, at] of asked) {
        const root = rootOfRepo(resource);
        if (root === null)
            continue;
        const merges = mergesOf(root, home, at.map(({ work, touch }) => recordedOf(works[work].where[touch].repository)), { fetch });
        at.forEach(({ work, touch }, k) => {
            const merge = merges[k];
            if (merge?.is !== 'merged')
                return;
            const was = wheres[work][touch];
            wheres[work][touch] = { ...was, repository: { ...was.repository, mergedIn: merge.commit } };
            changed.add(work);
        });
    }
    return [...changed].map((w) => ({ work: works[w], where: wheres[w] }));
}
/** What a piece of work held before and does not now, in the words a reply gives. */
function leftBehind(board, before, now, here) {
    const dropped = before.flatMap((touch) => {
        const after = now.find((each) => each.resource === touch.resource);
        // The resource left is dropped, and so is one narrowed from whole to some of its parts; one now on whole is not.
        if (after === undefined)
            return [touch];
        if (after.parts.length === 0)
            return [];
        if (touch.parts.length === 0)
            return [touch];
        // Widening is not dropping: a part goes only when none the work has now covers it (a folder covers its files).
        const repository = board.resources.find((each) => each.id === touch.resource)?.kind === 'repository';
        const covered = (part) => after.parts.some((each) => each === part || (repository
            && (coversPath(each, part) || (!/[*?[\]{}]/.test(each) && coversPath(`${each.replace(/\/+$/, '')}/**`, part)))));
        const gone = touch.parts.filter((part) => !covered(part));
        return gone.length === 0 ? [] : [{ ...touch, parts: gone }];
    });
    return partsSaid(board, dropped, here);
}
/**
 * The refusal of a check-in whose `on` names what the board does not hold as given: nothing is saved,
 * so a typo never hides a collision. It says how to add what is missing, and the call without it.
 */
function onRefused(input, named, leftOut) {
    // The call offered back is one that is taken: without what on refused, and without the paths left out.
    const left = (input.on ?? []).filter((each) => !named.refused.includes(each));
    const paths = (input.paths ?? []).filter((each) => !leftOut.includes(each));
    const without = { ...input, paths: paths.length === 0 ? undefined : paths, on: left.length === 0 ? undefined : left };
    return [
        'NOT SAVED', `Nothing was checked in: on names ${named.refused.length === 1 ? 'one thing' : `${named.refused.length} things`} it cannot check in.`,
        ...named.problems.map((each) => `  ${each}`),
        ...(named.unknown.length === 0 ? [] : [`To add ${named.unknown.length === 1 ? 'it' : 'them'} first: map {"title": ${JSON.stringify(named.unknown[0])}, "address": "https://…"}, then check in again.`]),
        ...((without.paths ?? []).length + left.length === 0 ? [] : [`Or check in without ${named.refused.length === 1 ? 'it' : 'them'}: check_in ${JSON.stringify(without)}`]),
    ].join('\n');
}
export async function checkIn(given, { product, handed, cwd, from, ready, outside }) {
    // This computer's time of the call: for new work, its first check-in, from which its own commits count.
    const calledAt = Date.now();
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    const paths = input.paths ?? [];
    if (paths.length === 0 && (input.on ?? []).length === 0)
        return { text: `NOT SAVED\ncheck_in needs paths, the files you expect to read or change here, or on, the other resources it touches.\n\n${TOOL.help}`, ok: false };
    const call = await openCall({ tool: 'check_in', product, cwd, from, ...(handed === undefined ? {} : { handed }), ...(ready === undefined ? {} : { ready }) });
    if (isReply(call))
        return call;
    try {
        return await withActiveWork(call, 'check_in', current => checkInHeld(current, { calledAt, input, paths, cwd, product, from, ...(outside === undefined ? {} : { outside }) }));
    }
    catch (error) {
        return failed('check_in', error);
    }
}
async function checkInHeld(call, { calledAt, input, paths, cwd, product, from, outside }) {
    const { here, chat, chats, file } = call;
    const got = await readBoard('check_in', call);
    if (isReply(got))
        return got;
    const { board, members } = got;
    // The repository the call runs in. Work on other resources alone needs none.
    const repository = repositoryOf(call, board, paths);
    if (typeof repository === 'string' && paths.length > 0)
        return { text: `NOT SAVED\n${repository}`, ok: false };
    const repo = typeof repository === 'string' ? null : repository.id;
    const root = typeof repository === 'string' ? null : repository.root;
    const held = currentWork(board, here.member, chat, file?.work);
    // The copy of the repository the agent works in, whose branch and commit the work carries.
    const copy = root === null || repo === null || paths.length === 0 ? null : copyIn(call, board, repo, root, paths, held === undefined ? undefined : copyKey(held.id, repo));
    if (typeof copy === 'string')
        return { text: `NOT SAVED\n${copy}`, ok: false };
    // A path is where the call says it is, from that copy: this repository's, or another's of the board.
    const sorted = repo === null || here.at === null ? { byRepo: new Map(), roots: new Map(), twoCopies: new Map(), leftOut: [], refused: [], notThere: new Set() }
        : sortPaths(paths, { cwd, here: { ...here.at, root: copy?.base ?? copy?.root ?? here.at.root }, repo, board: here.conn.boardId, from, home: here.home });
    // A path no reader could hold refuses the whole check-in: saved, it would be dropped, and hide a collision.
    if (sorted.refused.length > 0)
        return { text: refusedSaid('check_in', sorted.refused), ok: false };
    const [twice] = sorted.twoCopies;
    if (twice !== undefined)
        return { text: `NOT SAVED\n${twoCopiesSaid(board, ...twice)}`, ok: false };
    // Paths in a repository on another board, or on none, are left out and the rest is saved: one piece
    // of work is on one board. What is left out so is said once, and again only when it changes.
    const offBoard = sorted.leftOut.filter(({ root }) => root !== undefined);
    const offBoardKey = offBoard.map(({ path, why, board }) => `${why} ${board ?? ''} ${path}`).sort().join('\n');
    const leftOut = sorted.leftOut.filter(({ root }) => root === undefined).map(({ path, why }) => ({ path, why: PATH_LEFT_OUT[why] }));
    // An address no resource covers is left out of on, and the rest is saved; with nothing else, nothing is.
    const uncovered = uncoveredOn(board, input.on ?? []);
    const onKept = (input.on ?? []).filter((each) => !uncovered.some((left) => left.given === each));
    if (uncovered.length > 0 && paths.length === 0 && onKept.length === 0) {
        return { text: ['NOT SAVED', 'Nothing was checked in: on names only addresses the board does not hold.', (await leftOutSaid(call, uncovered, { always: true }))].join('\n'), ok: false };
    }
    const named = onTouches(board, onKept);
    if (named.problems.length > 0)
        return { text: onRefused({ ...input, on: onKept }, named, sorted.leftOut.map(({ path }) => path)), ok: false };
    // Where the work is: the repository here first, then the others its paths are in, then what on names.
    const byPaths = [...sorted.byRepo].sort(([a], [b]) => Number(b === repo) - Number(a === repo)).map(([resource, parts]) => ({ resource, parts: [...new Set(parts)] }));
    const where = joined(byPaths, named.where);
    const reports = reportedReads(board, where, input.verified);
    if (typeof reports === 'string')
        return { text: 'NOT SAVED\n' + reports, ok: false };
    if (reports.length && input.state === 'recent')
        return { text: 'Past work cannot report a current direct read.', ok: false };
    const me = { member: here.member, session: chat, client: product.id, model: file?.model ?? null, ...plainOf(here) };
    if (me.plain && input.state === 'ready')
        return { text: 'NOT SAVED\nThis chat is in no repository, so there is no pull request to be ready for: check in without state, and check out when you hand the work over.', ok: false };
    if (where.length === 0) {
        const off = offBoardSaid(here.conn.boardId, offBoard);
        return { text: ['NOT SAVED', 'None of your paths is on this board:', ...leftOut.map(({ path, why }) => `  ${path}, which ${why}`), ...off.map((line) => `  ${line}`), 'Give paths in a repository of this board, and check in again.'].join('\n'), ok: false };
    }
    if (input.state === 'ready' && !where.some((touch) => touch.resource === repo || board.resources.some((each) => each.id === touch.resource && each.kind === 'repository'))) {
        return { ok: false, text: 'NOT SAVED\nReady needs a repository with a commit. Check in without state for work on other resources.' };
    }
    const over = tooMuch(where);
    if (over !== null)
        return { text: `NOT SAVED\n${over} Name the folders that hold the change, and leave the rest out.`, ok: false };
    if (got.asOf !== null) {
        const { text } = briefing({ board, me, work: null, repo, git: copy === null ? {} : gitFacts(copy.root), moved: [], leftOpen: [], leftOut, team: false, seen: file ?? NOTHING_SEEN, whole: file === null || file.owed.rules, rulesShown: file?.rulesShown ?? [], asOf: got.asOf });
        return { text: `YOUR CHECK-IN WAS NOT SAVED: Align could not be reached. Call check_in again later.\n\n${text}`, ok: false };
    }
    // The introduction may describe work from a previous session. It must never
    // create an overlap, resume a branch or overwrite a real check-in.
    if (input.state === 'recent') {
        const problem = notTheWork(input.intent, paths);
        if (problem)
            return { ok: false, text: 'NOT SAID\n' + problem };
        const text = await saySteps(call, got, [{ step: 'now', text: nowFrom(input.intent, LIMITS.introNow) }]);
        return { ok: text !== '' && !text.includes('NOT SAID'), text: text || 'No chat is introducing itself here. Nothing was checked in.' };
    }
    // The same call again: by a keyed hash of what it was given and where, never by the words on disk.
    const callKey = await here.sealer.callKey(JSON.stringify(['check_in', input, cwd, from]));
    const repeated = file?.lastCall === callKey || file?.lastCall === `${callKey} again`;
    // Git's facts from the copy the agent works in, and none where this computer does not know the repository.
    // The branch the chat is on: of the copy its paths are in, else of the repository it runs in.
    const selectedRoot = copy?.root ?? root;
    let facts;
    const now = board.now;
    const written = [];
    const leftOpen = [];
    let workId = null;
    // The work's first check-in by this chat, on this computer's clock, and whether it took up `carried` (set below).
    let firstAt = calledAt;
    let tookCarried = false;
    const copies = {};
    /** What ready recorded on each repository touch, said back so that the chat sees what it claimed. */
    const readySaid = [];
    // Repositories where ready found no commit to record and none was recorded before: the reply leads with it.
    const notRecorded = [];
    const dirty = [];
    // Not recorded only because this copy cannot tell yet (a fetch, say): the step that settles it, or null.
    const unsure = [];
    /** What the work held before this call and does not now, for the reply. */
    let gone = [];
    /** Whether this call wrote anything of this chat's work, other than saying it is still here. */
    let changed = false;
    try {
        const author = await authorFor(here, chat);
        // The repository's title and address, kept as this clone's remote says them; declared under the
        // id its .align-board commits where the board does not hold it (after a reset), so every branch's
        // committed file stays right. Only from a board read just now, and never where the store holds
        // that id in any form: a rewrite is dropped by readers, so an unconfirmed write is never retried blind.
        if (root !== null && repo !== null) {
            const declared = repositoryDeclared(board, got.entries, repo, root, author);
            const edit = declared ?? repositoryKeptCurrent(board, got.entries, repo, root, author);
            if (edit !== null)
                written.push(await put(here, edit));
        }
        const first = file === null || (!file.checkedIn && file.work === null);
        const mine = board.agents.filter((agent) => agent.member === here.member);
        // Merged is found from git, without a fetch, for all at once: this person's work finished in the last
        // 30 days with its own last commit recorded on a repository's touch, whose commit or change is in that main branch.
        const finished = mine.flatMap((agent) => agent.work).filter((work) => work.state === 'finished' && recent(work));
        for (const merged of mergedWhere(finished, (id) => (id === repo ? root : rootOf(call, id)), here.home, { fetch: false })) {
            const { at: _at, changed: _changed, ...stored } = merged.work;
            written.push(await put(here, { ...stored, where: merged.where }));
            changed = true;
        }
        // Read the selected copy once after the board writes. Reuse this snapshot
        // for the briefing and the touch, never across calls or different copies.
        facts = selectedRoot === null ? {} : gitFacts(selectedRoot, where.find(t => t.resource === repo)?.parts, input.state === 'ready');
        // A branch match is worth mentioning. Only an explicit handoff joins chats.
        if (first && facts.branch !== undefined && repo !== null) {
            for (const agent of mine) {
                if (agent.session === chat || agent.state !== 'ended')
                    continue;
                // A first check-in writes work before presence. A concurrent reader can
                // see that work with no agent entry yet, or with stale presence during
                // a resume. Only report it after an explicit end covering the work or
                // after the same inactivity window the board uses for an ended chat.
                const ended = agent.entry?.ended ? agent.entry.changed : null;
                for (const work of agent.work.filter((each) => isOpen(each) && each.where.some((touch) => touch.resource === repo && touch.repository?.branch === facts.branch))) {
                    if ((ended === null || ended < work.changed) && Date.parse(now) - Date.parse(work.changed) < ENDED_MS)
                        continue;
                    leftOpen.push(work);
                }
            }
        }
        // This chat's work: one entry, wherever it touches. Git's facts on each repository touch, from the
        // folder its paths were in, else the copy noted for the work's touch, else the one this computer knows
        // (`copyOfTouch`). A repository with no copy here records no commit: its touch keeps empty facts, so that
        // nothing reads it as having nothing to merge, and it is never marked merged.
        const before = held !== undefined && isOpen(held) ? held : undefined;
        const id = before?.id ?? newId();
        // The work's first check-in by this chat, on this computer's clock: no commit dated before it is its own.
        // A new work in a repository where this chat's last work finished with no commit recorded starts as
        // that work did there: its first check-in and its start (SHAPE 1.3).
        const carried = before === undefined && file?.carried && where.some((touch) => file.carried.starts[touch.resource] !== undefined) ? file.carried : null;
        const since = file?.since[id] ?? carried?.since ?? calledAt;
        firstAt = since;
        tookCarried = carried !== null;
        // A chat in no repository works in no copy: its touches carry no git facts, so nothing it is told speaks of merging.
        const touched = here.at === null ? where : where.map((touch) => {
            const held = before?.where.find((each) => each.resource === touch.resource)?.repository;
            // This repository named through on alone has no copy from paths: its facts are the folder the chat runs in.
            const at = touch.resource === repo ? copy?.root ?? root : sorted.roots.get(touch.resource) ?? copyOfTouch(call, chat, id, touch.resource);
            if (at !== null)
                copies[copyKey(id, touch.resource)] = at;
            if (at === null) {
                if (!board.resources.some((each) => each.id === touch.resource && each.kind === 'repository'))
                    return touch;
                if (input.state === 'ready')
                    unsure.push({ name: quoted(resourceName(board, touch.resource)), step: null });
                return { ...touch, repository: held ?? {} };
            }
            const snapshot = at === selectedRoot ? facts : gitFacts(at);
            // Where the work began in this copy: its head when the work first checked in naming this repository.
            const start = carried?.starts[touch.resource];
            const carriedStart = start !== undefined && !mainHoldsSince(at, start, carried.since) ? start : undefined;
            const head = held !== undefined ? null : carriedStart ?? git(at, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}');
            const was = held ?? (head === null ? undefined : { startSha: head });
            const name = quoted(resourceName(board, touch.resource));
            // Working, said outright, takes off what ready recorded: the work's commit is claimed again at its
            // next ready. A check-in that leaves state out keeps it, and it follows the branch (`followRecord`).
            if (input.state === 'working')
                return { ...touch, repository: withoutReady(factsAt(at, was && withoutReady(was), null, snapshot)) };
            const shared = copyShared(here, board, chat, at, { id, resource: touch.resource });
            if (input.state !== 'ready') {
                const follow = was === undefined ? { is: 'kept' } : followRecord(board, at, { id, resource: touch.resource }, was, since, shared);
                if (follow.is === 'moved')
                    readySaid.push(`Recorded as yours in ${name}: ${commitSaid(at, follow.own.tip)}.`);
                return { ...touch, repository: factsAt(at, was, follow.is === 'moved' ? follow.own : null, snapshot) };
            }
            // Ready is the chat's word, so it needs no log: it claims the newest commit on the head's branch that
            // is not in the main branch as this copy knows it and is recorded on no other work (`claimAt`), and
            // the reply names it. Where there is none, it says so, and keeps an earlier record only where the
            // copy still holds it. "Still recorded" only where the claimable commit is the one recorded.
            const still = was?.readySha !== undefined && holds(at, was.readySha) ? was.readySha : null;
            const kept = still === null ? null : `Still recorded as yours in ${name}: ${commitSaid(at, still)}.`;
            const keep = still === null ? factsAt(at, was && withoutReady(was), null, snapshot) : factsAt(at, was, null, snapshot);
            if (uncommittedUnder(at, touch.parts)) {
                dirty.push(name);
                readySaid.push(`The selected copy of ${name} has uncommitted changes in this work’s paths.${kept === null ? '' : ` ${kept}`}`);
                return { ...touch, repository: keep };
            }
            const claim = claimAt(at, board, { id, resource: touch.resource }, was?.startSha, since, shared);
            const own = claim.is === 'claim' ? ownAt(at, claim.tip) : null;
            if (own === null) {
                const tell = claim.is === 'cannot tell' || claim.is === 'claim';
                if (tell)
                    unsure.push({ name, step: claim.is === 'cannot tell' ? /: run (.+) once$/.exec(claim.why)?.[1] ?? null : null });
                else if (still === null)
                    notRecorded.push(name);
                const theirs = claim.is === 'theirs' ? `${commitSaid(at, claim.tip)} is recorded as the work ${quoted(claim.work.intent)} of ${who(board, me, claim.work.author)}.` : '';
                readySaid.push(claim.is === 'cannot tell' || claim.is === 'claim' ? `Cannot tell which commit in ${name} is yours: ${claim.is === 'claim' ? 'git could not read its change in this copy' : / once$/.test(claim.why) ? `${claim.why}, then say ready again` : claim.why}.${kept === null ? '' : ` ${kept}`}`
                    : kept !== null ? `${kept}${theirs === '' ? '' : ` The newest here, ${theirs}`}`
                        : claim.is === 'theirs' ? `No commit of yours in ${name}: ${theirs}` : noneSaid(at, name, was?.startSha));
                return { ...touch, repository: keep };
            }
            readySaid.push(`${own.tip === was?.readySha ? 'Still recorded' : 'Recorded'} as yours in ${name}: ${commitSaid(at, own.tip)}.${shared
                ? ' Another chat works in this copy: if that commit is not yours, check in with state working.' : ''}`);
            return { ...touch, repository: factsAt(at, was, own, snapshot) };
        });
        // Other open work meeting this, the first time: what a hook showed since, then what the briefing
        // shows now. Kept, never taken away, ten at most.
        const met = [...(before?.met ?? [])];
        for (const each of [...(before === undefined ? [] : file?.met ?? []), ...overlapsOf(board, me, { where: touched }).map(({ work }) => ({ work: work.id, at: now }))]) {
            if (met.length >= LIMITS.met)
                break;
            if (!met.some((held) => held.work === each.work))
                met.push(each);
        }
        gone = before === undefined ? [] : leftBehind(board, before.where, touched, repo);
        const state = workState(input.state === 'ready', touched, dirty.length + notRecorded.length + unsure.length > 0);
        const entry = { t: 'work', id, author, intent: input.intent, where: touched, ...withReads(before, reports, repeated), ...(met.length === 0 ? {} : { met }), state };
        // A weekly marker can share the work write. It must not force a full briefing.
        const previous = before?.recapWeeks;
        const same = before !== undefined && sameEntry(withoutTimes(before), previous ? { ...entry, recapWeeks: previous } : entry);
        if (!same)
            changed = true;
        const weeks = before && laterCheckIns(before, now);
        written.push(same && weeks === previous ? before : await put(here, weeks ? { ...entry, recapWeeks: weeks } : entry));
        workId = id;
        const agentEntry = await keepOnBoard(here, chat, { model: file?.model ?? null, after: file?.after ?? null });
        if (agentEntry !== null)
            written.push(agentEntry);
    }
    catch (error) {
        return failed('check_in', error);
    }
    // The copy of each repository this work is judged from, for its later calls and its check-out, whether
    // its paths or on reached it; and, placed by its paths or its shell's folder, the chat's (git-facts.ts).
    if (Object.keys(copies).length > 0)
        placeCopy(here.home, product.id, chat, copy ?? { root: Object.values(copies)[0], by: 'work' }, copies);
    const verified = await verifyConnection(call, board);
    if (verified)
        written.push(verified);
    const after_ = boardOf(withWritten(got.entries, written), members, now);
    // Introducing itself, the chat's first check-in says the step now, from its intent cut to the blank;
    // the work keeps the intent whole.
    let introduced = '';
    const introducing = await introducingChat(call);
    const nowSaid = introducing !== null && after_.intros.some((each) => each.step === 'now' && each.unknown !== true && each.author.member === here.member && each.author.agent.session === introducing.chat);
    if (introducing !== null && !nowSaid) {
        const not = notTheWork(input.intent, paths);
        introduced = not !== null
            ? `YOUR INTRODUCTION: now NOT SAID. ${not} Check in again on that work, its intent as it would follow "I'm catching up on" and its paths; or, where nothing tells you what it is, align intro now.`
            : await saySteps(call, { entries: withWritten(got.entries, written), members, board: after_ }, [{ step: 'now', text: nowFrom(input.intent, LIMITS.introNow) }]);
    }
    const work = written.find((entry) => entry.t === 'work' && entry.id === workId && isOpen(entry)) ?? null;
    const seen = file ?? NOTHING_SEEN;
    // The same check-in a third time, with nothing of this chat's changed: a short reply, and what is new.
    if (input.state !== 'ready' && !changed && file?.lastCall === `${callKey} again` && file.shownThrough !== null) {
        const told = news(after_, me, openOf(work, file, seenByGit(here, chat, call.from, work?.id)), seen, got.readAt);
        await recordShown(here, chat, after_, told.emitted);
        const toldNow = [];
        const notes = fileNotes(call, after_, root, toldNow);
        await chats.change(chat, product.id, (was) => ({ ...was, heardAt: new Date().toISOString(), endedAt: null, ...seenAfter(was, told.seen.shownThrough, told.seen.shown, told.seen.held), ...toldOf(was, toldNow) }));
        const newer = await newerLine(call);
        return {
            text: withOwed(after_, me, [
                ...notes,
                'ALIGN: the same check-in as your last two calls, and nothing of yours changed, so nothing was saved again. The briefing those calls gave still stands.',
                told.text === '' ? 'Nothing new on the board for you since.' : told.text,
                'Calling check_in again with the same words brings nothing more. Go on with your work; check in again when where you work changes.',
                ...(newer === null ? [] : [newer]),
            ].join('\n\n')),
            ok: true,
        };
    }
    const toldNow = [];
    const notes = [
        // The plain path: the call could not tell its chat, so it is the process's, which may not be this chat.
        ...(call.source === 'plain' && toldOnce(call, 'plain', toldNow) ? ['This chat was recognised by its process only: align status shows which chat Align takes you for.'] : []),
        ...fileNotes(call, after_, root, toldNow), ...(copy === null ? [] : [...copyBoardNote(call, after_, copy, root, toldNow), ...copyNote(copy, facts)])
    ];
    const told = briefing({
        board: after_, me, work, scopeChanged: changed, byGit: seenByGit(here, chat, call.from, work?.id), repo, ...(copy === null ? {} : { root: copy.root }), git: facts, moved: copy === null || repo === null ? [] : movedPlaces(after_, repo, copy.root).filter((each) => toldOnce(call, `moved:${each.place.id}:${JSON.stringify([...each.changes])}`, toldNow)), leftOpen, leftOut, notThere: sorted.notThere,
        team: file === null || file.owed.team, seen, whole: file === null || file.owed.rules, rulesShown: file?.rulesShown ?? [], asOf: null,
    });
    await chats.change(chat, product.id, (was) => ({
        ...was,
        heardAt: new Date().toISOString(),
        endedAt: null,
        work: workId,
        // The work's first check-in in this chat, kept while it is open here.
        since: workId === null ? {} : { [workId]: was.since[workId] ?? firstAt },
        // Taken up by this work, or left for a later one in another repository.
        carried: tookCarried ? null : was.carried,
        met: [],
        checkedIn: true,
        owed: { rules: false, team: false },
        rulesShown: told.rulesShown,
        ...seenWhole(after_, me, was, got.readAt, told.held),
        lastCall: !changed && repeated ? `${callKey} again` : callKey,
        offBoard: offBoardKey,
        ...toldOf(was, toldNow),
    }));
    const once = [
        ...call.once,
        ...((file?.offBoard ?? '') === offBoardKey ? [] : offBoardSaid(here.conn.boardId, offBoard)),
        ...readySaid,
        ...(gone.length === 0 ? [] : [`No longer on: ${some(gone.map(quoted), 6)}. To stay on one, check in again with it and the rest.`]),
        ...notes,
    ];
    if (!repeated && !reports.length && named.where.some(t => board.resources.some(r => r.id === t.resource && r.kind !== 'repository'))) {
        const read = 'Report successful direct reads promptly with verified.';
        once.push(told.text.includes('RELATED RESOURCES ·') ? read : read + ' No access? Use find with kind resources and on.');
    }
    const leftOn = await leftOutSaid({ ...call, file: await call.chats.read(chat) }, uncovered);
    if (leftOn !== null)
        once.push(leftOn);
    const notOnMap = await uncoveredSaid({ ...call, file: await call.chats.read(chat) }, after_, [input.intent]);
    if (notOnMap !== null)
        once.push(notOnMap);
    // A chat in no repository whose paths are on one board works on that board from now on (route.ts).
    if (outside !== undefined && outside.board === here.conn.boardId) {
        chooseBoard(here.home, product, chat, outside.board, 'paths');
        if (outside.was !== null)
            once.push(`This chat now works on ${after_.name === null ? `the board ${outside.board}` : quoted(after_.name)} by its paths, in place of the board ${outside.was.board}, ${outside.was.how === 'use' ? 'which it picked with boards use' : 'where its earlier paths had put it'}.`);
    }
    holdChoice(here.home, product, chat, here.conn.boardId, true);
    noteOpenWork(here.home, product, chat, here.conn.boardId, work?.id ?? null);
    if (work !== null)
        await movedOn(here, chat);
    const newer = await newerLine(call);
    await recordShown(here, chat, after_, told.emitted);
    // A ready that recorded nothing says so first, so that the agent does not tell its person it is ready (real run 3).
    const lead = [
        ...(dirty.length ? [`NOT RECORDED: uncommitted changes in ${some(dirty, 4)}. Check the selected copy and retry ready when the paths are clean.`] : []),
        ...(notRecorded.length === 0 ? [] : [`NOT RECORDED: no commit is recorded as this work's in ${some(notRecorded, 4)}, so it is not ready. Do not tell your person it is ready; the reason is below.`]),
        // Cannot tell is not never: the step settles it (review of 5cdde3e5).
        ...unsure.map(({ name, step }) => `NOT RECORDED: this copy cannot tell yet which commit in ${name} is this work's. Do not tell your person it is ready; ${step === null ? 'check the repository and say ready again' : `run ${step}, then say ready again`}.`),
    ];
    return { text: withOwed(after_, me, [...lead, ...once, told.text, ...(introduced === '' ? [] : [introduced]), ...(newer === null ? [] : [newer])].join('\n\n')), ok: true };
}
/**
 * What a check-in left out as in another repository off this board, by repository: on no board, with
 * the step that puts it on this one (on the person's say); on another board, where to check in to it.
 */
export function offBoardSaid(board, offBoard) {
    const byRoot = new Map();
    for (const each of offBoard)
        byRoot.set(each.root, [...(byRoot.get(each.root) ?? []), each]);
    return [...byRoot].map(([root, each]) => {
        const paths = some(each.map(({ path }) => quoted(path)), 4);
        const { why, board: theirs } = each[0];
        if (why === 'other-board')
            return `Left out: ${paths}, in ${root}, which is on the board ${theirs ?? 'another board'}: check in to it from a chat of its own.`;
        if (why === 'malformed')
            return `Left out: ${paths}, in ${root}, whose ${BOARD_FILE} cannot be read: align status there says why.`;
        return `Left out as on no board: ${paths}, in ${root}. To put that repository on this board too, on your person's say: boards with join "${board}" from a chat in it (in a shell: align init --board ${board} --in ${root}).`;
    });
}
/**
 * The refusal of a check-in whose paths are in more than one copy of one repository on this computer:
 * a piece of work holds one copy of each repository, whose branch and commits it carries.
 */
function twoCopiesSaid(board, repo, roots) {
    const title = board.resources.find((each) => each.id === repo)?.title ?? 'one repository';
    return [`Nothing was checked in: these paths are in ${roots.length === 2 ? 'two' : roots.length} copies of ${quoted(title)}: ${roots.join(', ')}.`,
        'Check in from one, and use a second chat for the other.'].join('\n');
}
/**
 * The copy of the repository a check-in is about (git-facts.ts), or what is unclear about it: paths in
 * two copies, or a copy whose own `.align-board` puts it on another board, or another repository of
 * this one, than the folder the call started in. Nothing is saved until that is settled.
 */
function copyIn(call, board, repo, root, paths, work) {
    const { here } = call;
    const at = root === here.at?.root ? here.at : repoAt(root);
    if (at === null)
        return { root, by: 'start' };
    const copy = copyFor({ home: here.home, product: here.product.id, chat: call.chat, from: call.from, cwd: call.cwd, at, paths, work });
    if ('confirm' in copy)
        return copy.confirm;
    if ('unclear' in copy)
        return twoCopiesSaid(board, repo, copy.unclear);
    if (copy.root === root)
        return copy;
    // The copy's own file, before anything this computer noted for the repository's git folder.
    // The copy is judged by the one rule (paths.ts, whichBoard): another board, joined or not, refuses.
    const named = boardNamedIn(here.home, copy.root);
    if (named === null)
        return `This copy at ${copy.root} has no readable board. Check in from a copy on this board.`;
    const another = named.board !== here.conn.boardId;
    if (another || (named?.board === here.conn.boardId && named.repo !== null && named.repo !== repo)) {
        const joined = another && joinLinkOf(here.home, named.board) !== null;
        return [`You work in ${copy.root}, whose ${BOARD_FILE} names ${another ? `another board, ${named.board}${joined ? '' : ', which this computer has not joined'},` : `another repository of the board, ${named.repo},`} than ${root}, where this call started, so Align cannot tell where this work belongs, and nothing was saved.`,
            `Tell your person which it is. Until then, run "align check-in" from ${copy.root} for work there.`].join('\n');
    }
    return copy;
}
/** A copy other than the starting folder whose own file names a board this computer has not joined: said on every check-in there. */
function copyBoardNote(call, board, copy, root, told) {
    if (copy.root === root)
        return [];
    const { home, conn } = call.here;
    const name = board.name === null ? `the board ${conn.boardId}` : `the board ${quoted(board.name)}`;
    // The copy the work is in, by the one rule (paths.ts, whichBoard); another board was refused before.
    const found = whichBoard(home, copy.root, () => true);
    if (found.on && found.note?.kind === 'branch-names-another' && toldOnce(call, `${found.note.kind}:${copy.root}:${conn.boardId}`, told))
        return [branchNamesAnother(found.note, name, copy.root)];
    return [];
}
/** The board a copy of the repository is on, by the one rule (paths.ts, whichBoard), and the repository's id there. */
const boardNamedIn = (home, root) => {
    const found = whichBoard(home, root, () => true);
    return found.on ? { board: found.board, repo: found.repo } : !found.on && found.why === 'board-not-held' && found.board !== undefined ? { board: found.board, repo: null } : null;
};
/** A copy's own file names another board than the default branch's, which decides. Said once a copy. */
function branchNamesAnother(note, name, where) {
    return ['ALIGN: THIS COPY\'S FILE NAMES ANOTHER BOARD', `${where === null ? 'This copy\'s' : `The one in ${where}, where you work,`} ${BOARD_FILE} names the board ${note.board}, but the repository's default branch (${note.branch.replace(/^refs\/(remotes|heads)\//, '')}) puts it on ${name}, which decides: nothing from here goes to ${note.board}.`,
        'The branch may be from before the repository moved boards. Tell your person once, in one line.'].join('\n');
}
/**
 * Where the repository has several copies on this computer, which folder the branch was read from, in
 * one line on every check-in, however the chat was placed: placing is often a good guess and never
 * proof, and the agent can correct it with full paths.
 */
function copyNote(copy, facts) {
    const copies = copiesOf(copy.root);
    if (copies < 2)
        return [];
    return [`ALIGN: COPY: ${facts.branch === undefined ? 'no branch is checked out' : `branch ${facts.branch}`} in ${copy.root}, one of ${copies} copies of this repository here. If you work in another, check in with full paths in it.`];
}
/**
 * What a repository's `.align-board` needs from a person, said once for
 * each repository and board on this computer: the file names a board this computer has not joined, and
 * another is used; the file is missing, or cannot be read, and what this computer noted is used; the
 * file names a repository of the board whose address is another than this clone's.
 */
/** The chat file's notes said once, with those said now. */
const toldOf = (was, now) => (now.length === 0 ? {} : { told: [...(was.told ?? []), ...now].slice(-50) });
/** Whether a note is still to be said to this chat: each is said once to a chat, and kept in its file (`told`). */
function toldOnce(call, key, told) {
    if ((call.file?.told ?? []).includes(key) || told.includes(key))
        return false;
    told.push(key);
    return true;
}
function fileNotes(call, board, root, told) {
    const { here } = call;
    const said = [];
    const name = board.name === null ? `the board ${here.conn.boardId}` : `the board ${quoted(board.name)}`;
    // Said once to a chat, for what decides its board: this copy's own file names another than the default
    // branch's; it names another than this computer's record, and decides; the board is only in the record.
    const note = here.note;
    const marked = here.at?.root ?? null;
    if (note !== null && marked !== null && toldOnce(call, `${note.kind}:${marked}:${here.conn.boardId}`, told)) {
        if (note.kind === 'branch-names-another')
            said.push(branchNamesAnother(note, name, null));
        else if (note.kind === 'record-disagrees') {
            said.push(['ALIGN: THIS COPY\'S FILE AND THIS COMPUTER\'S RECORD DISAGREE', `This copy's ${BOARD_FILE} names ${name}, and this computer's record of an init or join here names the board ${note.record}. The working tree decides, so this work is on ${name}.`,
                'Tell your person once, in one line.'].join('\n'));
        }
        else {
            said.push(['ALIGN: THIS REPOSITORY\'S BOARD IS IN NO FILE HERE', `This computer put it on ${name}, by its record of an init or join, but neither its default branch nor this copy holds a ${BOARD_FILE}, so a new clone will not find the board.`,
                `Tell your person once, in one line: the branch that holds its ${BOARD_FILE} is to be merged into the default branch; if none does, align init here writes it again.`].join('\n'));
        }
    }
    if (here.at === null)
        return said;
    const at = `${here.at.gitDir}:${here.conn.boardId}`;
    const repository = repositoriesOf(board).find((each) => each.id === here.repo);
    const remote = root === here.at.root ? remoteOf(here.at.root) : null;
    if (repository !== undefined && copiedHere(repository, remote, readRecords(here.home)[here.at.gitDir]) && toldOnce(call, `copied:${at}:${repository.id}`, told)) {
        const labels = labelsOf(here.at.root);
        said.push(['ALIGN: IS THIS THE SAME REPOSITORY?', `This repository's ${BOARD_FILE} names ${quoted(repository.title)} on the board, whose address is ${repository.address}, but this clone's is ${labels.address ?? 'not an https address'}. The file may have been copied from that repository.`,
            'Ask your person once which it is, then do what they choose, here:',
            `  verified alias or older redirect, keep the board address: ${setUpWords(call.from, here.conn.boardId, 'alias')}`,
            `  ${quoted(repository.title)} moved to this address: ${setUpWords(call.from, here.conn.boardId, repository.id)}`,
            `  another repository, to add to the board: ${setUpWords(call.from, here.conn.boardId, 'new')}`,
            'Until then, your work here is counted as that repository\'s.'].join('\n'));
    }
    return said;
}
/** Two entries that say the same, whatever the order of their fields. */
export function sameEntry(a, b) {
    const sorted = (value) => Array.isArray(value) ? value.map(sorted)
        : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([k, v]) => [k, sorted(v)])) : value;
    return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}
/** An entry as it was stored, without the relay's times, to tell a repeat from a change. */
function withoutTimes(entry) {
    const { at: _at, changed: _changed, ...stored } = entry;
    return stored;
}
