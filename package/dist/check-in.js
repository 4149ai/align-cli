// check_in: "I am starting this, in these files."
// One `work` entry for each repository of the board the paths are in, rewritten
// while it is open; the chat's `agent` entry kept up; and the briefing as the reply.
//
// What else a check-in does, by ids the client holds and never by guessing from words:
// - At a chat's first check-in (it has not checked in before, whatever a hook has shown it), work an
//   ended chat of the same person left open in this repository on this branch is finished as picked
//   up by this chat, and this chat's `agent` entry names that chat (`after`).
// - This person's finished work in this repository whose `readySha` is in the main branch is marked
//   merged: merged is found from git, not remembered.
//
// The same check-in again, straight after (`lastCall`, a keyed hash of what it was given), brings the
// whole briefing once more, since the reply may have been lost; after that, while nothing of this
// chat's changes, it brings a short reply and only what is new.
import { recordShown } from './delivery.js';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ENDED_MS, LIMITS, boardOf, newId, nowFrom, ownEdit, quoted, sameAddress } from './shared/index.js';
import { NOTHING_SEEN, briefing, news, rulesNow, seenAfter, seenWhole, withOwed } from './briefing.js';
import { failed, isReply, openCall, readBoard, readGiven } from './call.js';
import { copiesOf, copyFor, gitFacts, placeCopy } from './git-facts.js';
import { BOARD_FILE, copiedHere, findRepository, git, isMerged, labelsOf, mainBranch, movedTo, PATH_LEFT_OUT, readBoardFile, readRepos, remoteOf, repoAt, sortPaths, sortPathsIn } from './paths.js';
import { joinLinkOf } from './home.js';
import { firstTime, forgetSaid, newerLine } from './notices.js';
import { toolNamed } from './tool-table.js';
import { authorFor, keepOnBoard } from './on-board.js';
import { put, withWritten } from './write.js';
import { introducingChat, notTheWork, saySteps } from './intro.js';
const TOOL = toolNamed('check_in');
const isOpen = (work) => work.state === 'working' || work.state === 'ready';
/** What a later chat writes on work an ended chat left open. */
export const PICKED_UP = 'Left open when its chat ended; picked up by a later chat of the same person.';
/** The places of a repository whose folder is not on its main branch (or, with no main branch, in the checkout), and where git says the files went. */
export function movedPlaces(board, repo, root) {
    const ref = mainBranch(root);
    const folders = ref === null ? null : new Set((git(root, 'ls-tree', '-r', '-d', '--name-only', ref) ?? '').split('\n'));
    const out = [];
    for (const place of board.places) {
        if (place.repo !== repo)
            continue;
        for (const folder of place.paths) {
            if (folders === null ? existsSync(join(root, folder)) : folders.has(folder))
                continue;
            const went = movedTo(root, folder, ref);
            if (!went.there)
                out.push({ place: place.id, folder, to: went.to });
        }
    }
    return out;
}
/**
 * The edit that keeps a repository's name and address as this clone's remote says them,
 * or null when they are as stored. Only from a remote:
 * two clones with no remote, in folders of different names, would rewrite each other's. An address
 * that is another address than the one stored is not changed here: the repository moved, or the file
 * was copied into another, which is put to the person.
 */
export function repositoryKeptCurrent(board, entries, repo, root, author) {
    const repository = board.repositories.find((each) => each.id === repo);
    const labels = labelsOf(root);
    if (repository === undefined || labels.url === undefined)
        return null;
    if (repository.url !== undefined && !sameAddress(repository.url, labels.url))
        return null;
    // Two clones may spell one address, or the name in it, two ways: only a real change is written, or
    // they would rewrite each other's on every check-in. An address stored is kept as it is spelled.
    const sameName = repository.name.normalize('NFC').toLowerCase() === labels.name.normalize('NFC').toLowerCase();
    if (sameName && repository.url !== undefined)
        return null;
    return { t: 'edit', id: ownEdit(entries, author.member, repo)?.id ?? newId(), author, of: repo, what: 'repository', name: sameName ? repository.name : labels.name, url: repository.url ?? labels.url };
}
/**
 * Which repository of the board this is: by `repo`'s name, with its folder where this computer knows it
 * (else null); else from its `.align-board`, else by its remote or folder name.
 */
/**
 * What puts this repository on the board, or on one repository of it, said for where the call runs:
 * from the server, the `boards` tool (a Codex agent's shell cannot reach the relay or write
 * ~/.align); from the shell, `align init`. `repo`: an id, "new", or a word to fill in.
 */
export function setUpWords(from, board, repo) {
    return from === 'server' ? `call boards with join "${board}"${repo === undefined ? '' : ` and repo "${repo}"`}`
        : `run "align init${repo === undefined ? '' : ` --repo ${repo}`}"`;
}
export function repositoryOf(call, board, named) {
    const { here } = call;
    if (named !== undefined) {
        const wanted = named.normalize('NFC').toLowerCase();
        const found = board.repositories.filter((each) => each.name.normalize('NFC').toLowerCase() === wanted);
        if (found.length !== 1)
            return `No repository of this board is called "${named}". Its repositories: ${board.repositories.map((each) => each.name).join(', ') || 'none yet'}.`;
        const id = found[0].id;
        if (id === here.repo)
            return { id, root: here.at.root };
        const cached = Object.values(readRepos(here.home)).find((each) => each.repo === id && each.board === here.conn.boardId && existsSync(each.root));
        return { id, root: cached?.root ?? null };
    }
    if (here.repo !== null)
        return { id: here.repo, root: here.at.root };
    const found = findRepository({ remote: remoteOf(here.at.root), name: basename(here.at.root) }, board.repositories);
    if (found.length === 1)
        return { id: found[0].id, root: here.at.root };
    if (found.length > 1) {
        return [`This repository's ${BOARD_FILE} does not say which repository of the board it is, and ${found.length} of them match it: ${found.map((each) => `${quoted(each.name)}${each.url === undefined ? '' : ` (${each.url})`}, id ${each.id}`).join('; ')}.`,
            `Ask your person which it is, then ${setUpWords(call.from, here.conn.boardId, '<its id>')} here, which writes it in the file. If it is none of them, ${setUpWords(call.from, here.conn.boardId, 'new')} adds it to the board.`].join('\n');
    }
    return `This repository is not on the board yet, or its ${BOARD_FILE} does not say which one it is. Tell your person; on their say, ${setUpWords(call.from, here.conn.boardId)} in this repository, which puts it on the board.`;
}
export async function checkIn(given, { product, handed, cwd, from, ready }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    const call = await openCall({ tool: 'check_in', product, cwd, from, ...(handed === undefined ? {} : { handed }), ...(ready === undefined ? {} : { ready }) });
    if (isReply(call))
        return call;
    const { here, chat, chats, file } = call;
    const got = await readBoard('check_in', call);
    if (isReply(got))
        return got;
    const { board, members } = got;
    const repository = repositoryOf(call, board, input.repo);
    if (typeof repository === 'string')
        return { text: `NOT SAVED\n${repository}`, ok: false };
    const { id: repo, root } = repository;
    // The copy of the repository the agent works in, whose branch and commit the work carries.
    const held = board.agents.find((agent) => agent.member === here.member && agent.session === chat)?.work.find((each) => each.id === file?.work[repo] && isOpen(each));
    const copy = root === null ? null : copyIn(call, repo, root, input.paths, held?.id);
    if (typeof copy === 'string')
        return { text: `NOT SAVED\n${copy}`, ok: false };
    // With repo named, every path is that repository's; else a path is where the call says it is, from that copy.
    const sorted = input.repo !== undefined ? sortPathsIn(input.paths, { repo, root: copy?.root ?? null })
        : sortPaths(input.paths, { cwd, here: { ...here.at, root: copy?.root ?? here.at.root }, repo, board: here.conn.boardId, from });
    const leftOut = sorted.leftOut.map(({ path, why }) => ({ path, why: PATH_LEFT_OUT[why] }));
    // A repository's root names all of it, so it says nothing of where the work is, and is no path a piece of work can hold.
    for (const [id, paths] of [...sorted.byRepo]) {
        const named = paths.filter((path) => path !== '' && path !== '!');
        if (named.length === paths.length)
            continue;
        leftOut.push({ path: '.', why: 'is the whole repository: name the files or folders you expect to change' });
        if (named.length === 0)
            sorted.byRepo.delete(id);
        else
            sorted.byRepo.set(id, named);
    }
    const me = { member: here.member, session: chat, client: product.id, model: file?.model ?? null };
    if (sorted.byRepo.size === 0) {
        return { text: ['NOT SAVED', 'None of your paths could be used:', ...leftOut.map(({ path, why }) => `  ${path}, which ${why}`), 'Give paths relative to the repository you work in, and check in again.'].join('\n'), ok: false };
    }
    if (got.asOf !== null) {
        const { text } = briefing({ board, me, work: null, repo, git: copy === null ? {} : gitFacts(copy.root), moved: [], pickedUp: [], leftOut, team: false, seen: file ?? NOTHING_SEEN, whole: file === null || file.owed.rules, rulesShown: file?.rulesShown ?? [], asOf: got.asOf });
        return { text: `YOUR CHECK-IN WAS NOT SAVED: Align could not be reached. Call check_in again later.\n\n${text}`, ok: false };
    }
    // The introduction may describe work from a previous session. It must never
    // create an overlap, resume a branch or overwrite a real check-in.
    if (input.state === 'recent') {
        const problem = notTheWork(input.intent, input.paths);
        if (problem)
            return { ok: false, text: 'NOT SAID\n' + problem };
        const text = await saySteps(call, got, [{ step: 'now', text: nowFrom(input.intent, LIMITS.introNow) }]);
        return { ok: text !== '' && !text.includes('NOT SAID'), text: text || 'No chat is introducing itself here. Nothing was checked in.' };
    }
    // The same call again: by a keyed hash of what it was given and where, never by the words on disk.
    const callKey = await here.sealer.callKey(JSON.stringify(['check_in', input, cwd, from]));
    const repeated = file?.lastCall === callKey || file?.lastCall === `${callKey} again`;
    // Git's facts from the copy the agent works in, and none where this computer does not know the repository.
    const facts = copy === null ? {} : gitFacts(copy.root);
    const now = board.now;
    const works = new Map();
    const written = [];
    const pickedUp = [];
    let after = null;
    /** Whether this call wrote anything of this chat's work, other than saying it is still here. */
    let changed = false;
    try {
        const author = await authorFor(here, chat);
        // The repository's name and address, kept as this clone's remote says them.
        if (root !== null) {
            const edit = repositoryKeptCurrent(board, got.entries, repo, root, author);
            if (edit !== null)
                written.push(await put(here, edit));
        }
        const first = file === null || (!file.checkedIn && Object.keys(file.work).length === 0);
        const mine = board.agents.filter((agent) => agent.member === here.member);
        // Work an ended chat of this person left open here, on this branch: finished as picked up.
        if (first && facts.branch !== undefined) {
            for (const agent of mine) {
                if (agent.session === chat || agent.state !== 'ended')
                    continue;
                // A first check-in writes work before presence. A concurrent reader can
                // see that work with no agent entry yet, or with stale presence during
                // a resume. Only inherit after an explicit end covering the work or
                // after the same inactivity window the board uses for an ended chat.
                const ended = agent.entry?.ended ? agent.entry.changed : null;
                for (const work of agent.work.filter((each) => isOpen(each) && each.repo === repo && each.branch === facts.branch)) {
                    if ((ended === null || ended < work.changed) && Date.parse(now) - Date.parse(work.changed) < ENDED_MS)
                        continue;
                    const { at: _at, changed: _changed, ...stored } = work;
                    const done = { ...stored, state: 'finished', finishedAt: new Date().toISOString(), summary: PICKED_UP };
                    const saved = (await put(here, done));
                    changed = true;
                    written.push(saved);
                    pickedUp.push(saved);
                    after ??= work.author.agent.session;
                }
            }
        }
        // Merged is found from git: this person's finished work here whose last commit is in the main branch.
        for (const work of mine.flatMap((agent) => agent.work)) {
            if (work.state !== 'finished' || work.repo !== repo || work.readySha === undefined || pickedUp.some((each) => each.id === work.id))
                continue;
            if (root === null || !isMerged(root, work.readySha))
                continue;
            const { at: _at, changed: _changed, ...stored } = work;
            written.push(await put(here, { ...stored, state: 'merged' }));
            changed = true;
        }
        // This chat's work, one piece for each repository its paths are in.
        for (const [repoId, paths] of sorted.byRepo) {
            const heldId = file?.work[repoId];
            const before = board.agents.find((agent) => agent.member === here.member && agent.session === chat)?.work.find((each) => each.id === heldId && isOpen(each));
            const inThis = repoId === repo;
            const entry = {
                t: 'work',
                id: before?.id ?? newId(),
                author,
                intent: input.intent,
                repo: repoId,
                paths,
                shared: input.shared ?? [],
                ...(before?.prUrl === undefined ? {} : { prUrl: before.prUrl }),
                ...(inThis && facts.branch !== undefined ? { branch: facts.branch } : {}),
                ...(inThis && facts.ahead !== undefined ? { ahead: facts.ahead, behind: facts.behind } : {}),
                ...(inThis && input.state === 'ready' && facts.head !== undefined && !facts.onMain ? { readySha: facts.head } : {}),
                state: input.state ?? 'working',
            };
            const same = before !== undefined && sameEntry(withoutTimes(before), entry);
            if (!same)
                changed = true;
            written.push(same ? before : await put(here, entry));
            works.set(repoId, entry.id);
        }
        const agentEntry = await keepOnBoard(here, chat, { model: file?.model ?? null, after: after ?? file?.after ?? null });
        if (agentEntry !== null)
            written.push(agentEntry);
    }
    catch (error) {
        return failed('check_in', error);
    }
    // The copy this work was checked in from, for its later calls; and, placed by its paths or its shell's folder, the chat's (git-facts.ts).
    const workId = works.get(repo);
    if (copy !== null)
        placeCopy(here.home, product.id, chat, copy, workId === undefined ? {} : { [workId]: copy.root }, Object.values({ ...file?.work, ...Object.fromEntries(works) }));
    const after_ = boardOf(withWritten(got.entries, written), members, now);
    // Introducing itself, the chat's first check-in says the step now, from its intent cut to the blank;
    // the work keeps the intent whole.
    let introduced = '';
    const introducing = await introducingChat(call);
    const nowSaid = introducing !== null && after_.intros.some((each) => each.step === 'now' && each.unknown !== true && each.author.member === here.member && each.author.agent.session === introducing.chat);
    if (introducing !== null && !nowSaid) {
        const not = notTheWork(input.intent, input.paths ?? []);
        introduced = not !== null
            ? `YOUR INTRODUCTION: now NOT SAID. ${not} Check in again on that work, its intent as it would follow "I'm catching up on" and its paths; or, where nothing tells you what it is, align intro now.`
            : await saySteps(call, { entries: withWritten(got.entries, written), members, board: after_ }, [{ step: 'now', text: nowFrom(input.intent, LIMITS.introNow) }]);
    }
    const work = written.find((entry) => entry.t === 'work' && entry.repo === repo && entry.author.agent?.session === chat && isOpen(entry)) ?? null;
    const seen = file ?? NOTHING_SEEN;
    // The same check-in a third time, with nothing of this chat's changed: a short reply, and what is new.
    if (input.state !== 'ready' && !changed && file?.lastCall === `${callKey} again` && file.shownThrough !== null) {
        const told = news(after_, me, work, seen, got.readAt);
        await recordShown(here, chat, after_, told.emitted);
        await chats.change(chat, product.id, (was) => ({ ...was, heardAt: new Date().toISOString(), endedAt: null, ...seenAfter(was, told.seen.shownThrough, told.seen.shown, told.seen.held) }));
        const newer = await newerLine(call);
        return {
            text: withOwed(after_, me, [
                ...fileNotes(call, after_, root),
                'ALIGN: the same check-in as your last two calls, and nothing of yours changed, so nothing was saved again. The briefing those calls gave still stands.',
                told.text === '' ? 'Nothing new on the board for you since.' : told.text,
                'Calling check_in again with the same words brings nothing more. Go on with your work; check in again when your paths change.',
                ...(newer === null ? [] : [newer]),
            ].join('\n\n')),
            ok: true,
        };
    }
    const told = briefing({
        board: after_, me, work, repo, git: facts, moved: copy === null ? [] : movedPlaces(after_, repo, copy.root), pickedUp, leftOut,
        team: file === null || file.owed.team, seen, whole: file === null || file.owed.rules, rulesShown: file?.rulesShown ?? [], asOf: null,
    });
    await chats.change(chat, product.id, (was) => ({
        ...was,
        heardAt: new Date().toISOString(),
        endedAt: null,
        work: { ...was.work, ...Object.fromEntries(works) },
        checkedIn: true,
        owed: { rules: false, team: false },
        rulesShown: rulesNow(after_),
        ...seenWhole(after_, me, was, got.readAt, told.held),
        ...(after === null ? {} : { after }),
        lastCall: !changed && repeated ? `${callKey} again` : callKey,
    }));
    const once = [...fileNotes(call, after_, root), ...(copy === null ? [] : [...copyBoardNote(call, after_, copy, root), ...copyNote(copy, facts)])];
    const newer = await newerLine(call);
    await recordShown(here, chat, after_, told.emitted);
    return { text: withOwed(after_, me, [...once, told.text, ...(introduced === '' ? [] : [introduced]), ...(newer === null ? [] : [newer])].join('\n\n')), ok: true };
}
/**
 * The copy of the repository a check-in is about (git-facts.ts), or what is unclear about it: paths in
 * two copies, or a copy whose own `.align-board` puts it on another board, or another repository of
 * this one, than the folder the call started in. Nothing is saved until that is settled.
 */
function copyIn(call, repo, root, paths, work) {
    const { here } = call;
    const at = root === here.at.root ? here.at : repoAt(root);
    if (at === null)
        return { root, by: 'start' };
    const copy = copyFor({ home: here.home, product: here.product.id, chat: call.chat, from: call.from, at, paths, work });
    if ('unclear' in copy) {
        return [`Your paths are in ${copy.unclear.length} copies of this repository on this computer: ${copy.unclear.join(', ')}. A check-in is about one copy, whose branch the work carries.`,
            'Check in with paths in the copy you work in only.'].join('\n');
    }
    if (copy.root === root)
        return copy;
    // The copy's own file, before anything this computer noted for the repository's git folder.
    const named = boardNamedIn(copy.root);
    const held = named !== null && named.board !== here.conn.boardId && joinLinkOf(here.home, named.board) !== null;
    if (held || (named?.board === here.conn.boardId && named.repo !== null && named.repo !== repo)) {
        return [`You work in ${copy.root}, whose ${BOARD_FILE} names ${held ? `another board, ${named.board},` : `another repository of the board, ${named.repo},`} than ${root}, where this call started, so Align cannot tell where this work belongs.`,
            `Tell your person which it is. Until then, run "align check-in" from ${copy.root} for work there.`].join('\n');
    }
    return copy;
}
/** A copy other than the starting folder whose own file names a board this computer has not joined: said on every check-in there. */
function copyBoardNote(call, board, copy, root) {
    const named = copy.root === root ? null : boardNamedIn(copy.root);
    if (named === null || named.board === call.here.conn.boardId)
        return [];
    return [otherBoardWords(named.board, board.name === null ? `the board ${call.here.conn.boardId}` : `the board ${quoted(board.name)}`, copy.root)];
}
const boardNamedIn = (root) => {
    const file = readBoardFile(root);
    return file !== null && 'board' in file ? file : null;
};
/**
 * A board a repository's file names that this computer has not joined, where this computer holds
 * another for the repository: the file may be from an older branch or from before a board was started
 * again, so the work is saved to the board held, and said. `where`: the file's folder, when it is
 * another copy than the one the call started in.
 */
function otherBoardWords(named, name, where) {
    return ['ALIGN: THIS REPOSITORY\'S FILE NAMES ANOTHER BOARD', `${where === null ? 'Its' : `The one in ${where}, where you work,`} ${BOARD_FILE} names the board ${named}, which this computer has not joined, so Align used ${name}, which this computer holds for this repository.`,
        'The file may be old: from an older branch, or from before a board was started again. Tell your person once, in one line. If the team moved to the board the file names, they get its join line from someone on it.'].join('\n');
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
function fileNotes(call, board, root) {
    const { here } = call;
    const said = [];
    const at = `${here.at.gitDir}:${here.conn.boardId}`;
    // The file's own notices are this checkout's: a worktree is told apart from the main one, and once
    // the file is back, a later loss is told again.
    const checkout = `${here.at.root}:${here.conn.boardId}`;
    if (here.note === null)
        for (const note of ['file-missing', 'file-malformed'])
            forgetSaid(here.home, `${note}:${checkout}`);
    const name = board.name === null ? `the board ${here.conn.boardId}` : `the board ${quoted(board.name)}`;
    if (here.note === 'board-not-held') {
        const file = readBoardFile(here.at.root);
        const named = file !== null && 'board' in file ? file.board : null;
        if (firstTime(here.home, `board-not-held:${at}:${named}`)) {
            said.push(otherBoardWords(named, name, null));
        }
    }
    else if ((here.note === 'file-missing' && !beforeTheFile(here.at.root)) || here.note === 'file-malformed') {
        if (firstTime(here.home, `${here.note}:${checkout}`)) {
            said.push([`ALIGN: THIS REPOSITORY'S ${BOARD_FILE} IS ${here.note === 'file-missing' ? 'MISSING' : 'NOT READABLE'}`,
                `Align carried on with ${name}, as this computer noted it, but a new clone of this repository will not find the board.`,
                `Tell your person once, and offer to write the file again: on their say, ${setUpWords(call.from, here.conn.boardId, here.repo ?? undefined)} here, which puts it back, for them to commit.`].join('\n'));
        }
    }
    const repository = board.repositories.find((each) => each.id === here.repo);
    const remote = root === here.at.root ? remoteOf(here.at.root) : null;
    if (repository !== undefined && copiedHere(repository, remote) && firstTime(here.home, `copied:${at}:${repository.id}`)) {
        const labels = labelsOf(here.at.root);
        said.push(['ALIGN: IS THIS THE SAME REPOSITORY?', `This repository's ${BOARD_FILE} names ${quoted(repository.name)} on the board, whose address is ${repository.url}, but this clone's is ${labels.url ?? 'not an https address'}. The file may have been copied from that repository.`,
            'Ask your person once which it is, then do what they choose, here:',
            `  ${quoted(repository.name)} moved to this address: ${setUpWords(call.from, here.conn.boardId, repository.id)}`,
            `  another repository, to add to the board: ${setUpWords(call.from, here.conn.boardId, 'new')}`,
            'Until then, your work here is counted as that repository\'s.'].join('\n'));
    }
    return said;
}
/**
 * Whether this checkout is on a branch from before `.align-board` was committed: no commit of its
 * own history ever had the file, and the main branch has it. Its file is not missing, only not yet
 * here; a new clone of the main branch finds the board.
 */
function beforeTheFile(root) {
    if (git(root, 'log', '-1', '--format=%H', 'HEAD', '--', BOARD_FILE))
        return false;
    const main = mainBranch(root);
    return main !== null && git(root, 'cat-file', '-e', `${main}:${BOARD_FILE}`) !== null;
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
