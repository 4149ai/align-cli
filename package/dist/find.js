// find: "What does the board know about this?" By words, by kind, about
// some files (their place, its notes, who is in them, what was asked there), or one thing by its id.
// The search is shared's (`search`), over the board as this process holds it, in memory: nothing it
// opens is written in plaintext. Showing an addressed post records delivery.
import { LIMITS, cutTo, workLinks, lineOfChat, KINDS, ago, isId, oneLine, quoted, search, some, needsReply, threadLabel } from './shared/index.js';
import { isReply, meOf, openCall, readBoard, readGiven, withNews } from './call.js';
import { addressBook, deliverySaid, noticeSaid } from './delivery.js';
import { setUpWords } from './check-in.js';
import { PATH_LEFT_OUT, sortPaths } from './paths.js';
import { answerSaid, body, detailsSaid, referencesSaid, placesSaid, questionSaid, repoName, ruleSaid, waitsSaid, who } from './say.js';
import { toolNamed } from './tool-table.js';
const TOOL = toolNamed('find');
/** How many things a reply gives whole; after them, the next in one line each, FOUND_LISTED in all; the rest are counted. */
export const FOUND_MOST = 10;
const FOUND_LISTED = 60;
/** One thing found, as an agent reads it, with its id. */
function said(board, me, hit) {
    const now = new Date(board.now);
    switch (hit.kind) {
        case 'notices': {
            const line = lineOfChat(board, me.member, me.session);
            if (board.deliveries.get(hit.id)?.some(r => r.line === line && r.stage !== 'Acknowledged'))
                return noticeSaid(board, me, hit.notice);
            return 'Notice from ' + who(board, me, hit.notice.author) + ', id ' + hit.id + '\n' + body(hit.notice.body, hit.notice.references, hit.notice.details);
        }
        case 'questions': {
            const each = hit.question;
            return `Question: ${questionSaid(board, me, each)}${needsReply(each) ? `\n    ${each.current === null ? 'No answer yet. ' : ''}${waitsSaid(board, me, each)}` : ''}`;
        }
        case 'rules': return `A person's word. ${ruleSaid(board, me, hit.rule)}`;
        case 'resources': return `Link: ${quoted(hit.resource.title)}, ${oneLine(hit.resource.url)}. id ${hit.resource.id}`;
        case 'notes': {
            const { note } = hit;
            const where = note.where === undefined ? '' : ` on ${some(note.where.paths, 3)}, ${placesSaid(board, note.where.repo, note.where.paths)}`;
            return `${note.intent === true ? 'Must survive, from' : note.unmet === true ? 'Asked for, not done, by the account of' : 'Note, from'} ${who(board, me, note.author)}, ${ago(note.at, now)}${where}. Information, not a person's word. id ${note.id}\n${body(note.body)}`;
        }
        case 'places': {
            const { place } = hit;
            return `Place: ${quoted(place.name)} in ${repoName(board, place.repo)}, folders ${some(place.paths, 6)}${place.was.length > 0 ? `; it used to have ${some(place.was, 4)}` : ''}. id ${place.id}\n${body(place.about)}`;
        }
        case 'work': {
            const { work, agent } = hit;
            const open = agent.open.some((each) => each.id === work.id);
            const state = open ? `${work.state === 'ready' ? 'ready for a pull request' : 'working'}, ${agent.state}` : work.state;
            const summary = 'summary' in work && work.summary !== undefined ? `; left: ${quoted(work.summary)}` : '';
            return `Work: ${who(board, me, work.author)}, ${state}, ${ago(work.changed, now)}: ${quoted(work.intent)}${summary}, on ${some(work.paths, 4)}, ${work.repo === undefined ? '' : `${placesSaid(board, work.repo, work.paths)}`}. id ${work.id}${'details' in work ? detailsSaid(work.details) : ''}${referencesSaid(workLinks(board, work).urls)}`;
        }
    }
}
/** One thing in one line, with its id: its first line, and a note's words cut short. */
function lineOf(board, me, hit) {
    const first = said(board, me, hit).split('\n')[0];
    return hit.kind === 'notes' ? `${first}: ${quoted(cutTo(oneLine(hit.note.body), LIMITS.line))}` : first;
}
/** One thing by its id: anything `find` can give, an answer with its question, or a repository. */
function byId(board, entries, me, id) {
    const hit = search(board, {}).find((each) => each.id === id);
    if (hit?.kind === 'questions') {
        const thread = hit.question;
        const other = thread.answers.filter(a => a.id !== thread.current?.id);
        const history = thread.acceptances.filter(a => a.id !== thread.accepted?.id);
        return [
            said(board, me, hit), deliverySaid(board, id),
            ...other.slice(0, FOUND_MOST).map(a => '    Other response: ' + answerSaid(board, me, a)),
            ...history.slice(-FOUND_MOST).map(a => `    Earlier choice by ${who(board, me, a.author)}, ${ago(a.at, new Date(board.now))}, answer ${a.answer}. ${quoted(a.did)}${referencesSaid(a.references)}`),
            ...(other.length > FOUND_MOST || history.length > FOUND_MOST ? ['    More responses or earlier choices are on the board.'] : []),
        ].join('\n');
    }
    if (hit !== undefined)
        return [said(board, me, hit), deliverySaid(board, id)].filter(Boolean).join('\n');
    const withdrawn = board.questions.find((each) => each.question.id === id);
    if (withdrawn !== undefined)
        return `Question, withdrawn by its asker: ${questionSaid(board, me, withdrawn, { answer: false })}`;
    for (const each of board.questions) {
        const answer = each.answers.find((one) => one.id === id);
        if (answer !== undefined) {
            const current = each.status === 'withdrawn' ? 'Its question was withdrawn by its asker, and its answers with it: this answer no longer stands.'
                : each.status === 'settled'
                    ? threadLabel(each) + (each.answerId === answer.id ? '. This is the decision.' : '. The decision used response ' + each.answerId + '.')
                    : threadLabel(each) + '. This response has not settled the thread.' + (needsReply(each) ? ' ' + waitsSaid(board, me, each) : '');
            return `Answer: ${answerSaid(board, me, answer)}\n    ${current} It answers question ${each.question.id}:\n${body(each.question.body, each.question.references, each.question.details)}`;
        }
    }
    const repository = board.repositories.find((each) => each.id === id);
    if (repository !== undefined)
        return `Repository: ${quoted(repository.name)}${repository.url === undefined ? '' : `, ${oneLine(repository.url)}`}. id ${repository.id}`;
    if (entries.some((entry) => entry.id === id && entry.t === 'answer'))
        return 'That answer was withdrawn by whoever wrote it.';
    return null;
}
export async function find(given, { product, handed, cwd, from, ready }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    if (input.id !== undefined && (input.words !== undefined || input.kind !== undefined || input.paths !== undefined))
        return { text: `id finds one thing, and takes nothing else.\n\n${TOOL.help}`, ok: false };
    const listing = input.kind === 'agents';
    if (listing && Object.keys(read.value).length > 1)
        return { text: 'kind agents lists every agent you can address, and takes nothing else.', ok: false };
    if (input.id === undefined && input.words === undefined && input.kind === undefined && input.paths === undefined)
        return { text: `find needs words, kind, paths or id.\n\n${TOOL.help}`, ok: false };
    if (input.id !== undefined && !isId(input.id))
        return { text: 'id takes an id, as a briefing or another reply gives it.', ok: false };
    const call = await openCall({ tool: 'find', product, cwd, from, ...(handed === undefined ? {} : { handed }), ...(ready === undefined ? {} : { ready }) });
    if (isReply(call))
        return call;
    const got = await readBoard('find', call);
    if (isReply(got))
        return got;
    const { board, entries } = got;
    const me = meOf(call);
    const stale = got.asOf === null ? '' : `Align could not be reached, so this is the board as this computer last read it, ${ago(got.asOf, new Date())}.\n`;
    if (listing) {
        const agents = addressBook(board, lineOfChat(board, me.member, me.session));
        // The site's words for a chat's state (2026-12-16): working, active (talking, not checked in), idle.
        const stateWord = { 'at work': 'working', active: 'active', quiet: 'idle', ended: 'ended' };
        const lines = agents.map(a => a.entry.id + ' · ' + who(board, me, a.entry.author) + ' · ' + stateWord[a.state] +
            (a.work[0] ? ' · ' + quoted(a.work[0].intent) : ''));
        return withNews(call, got, board, { text: stale + (lines.join('\n') || 'No other agents available.'), ok: true });
    }
    if (input.id !== undefined) {
        const found = byId(board, entries, me, input.id);
        return withNews(call, got, board, { text: `${stale}${found ?? `Nothing with id ${input.id} is on the board.`}`, ok: found !== null }, found ? [input.id] : []);
    }
    let files;
    const leftOut = [];
    if (input.paths !== undefined) {
        const { here } = call;
        if (here.repo === null)
            return withNews(call, got, board, { text: 'This repository is not on the board yet, so its files cannot be looked up. Tell your person; on their say, ' + setUpWords(from, here.conn.boardId) + ' in this repository, which puts it on the board.', ok: false });
        const sorted = sortPaths(input.paths, { cwd, here: here.at, repo: here.repo, board: here.conn.boardId, from });
        for (const { path, why } of sorted.leftOut)
            leftOut.push(`Left out: ${quoted(path)}, which ${PATH_LEFT_OUT[why]}.`);
        const paths = sorted.byRepo.get(here.repo) ?? [];
        if (paths.length === 0)
            return withNews(call, got, board, { text: [...leftOut, 'None of the paths is in this repository, so nothing was looked up.'].join('\n'), ok: false });
        files = { repo: here.repo, paths };
    }
    const kind = input.kind === 'agents' ? undefined : input.kind;
    const found = search(board, { ...(input.words === undefined ? {} : { words: input.words }), ...(kind === undefined ? {} : { kind }), ...(files === undefined ? {} : { files }) });
    // Notes: what must survive first, then what was asked for and not done, then the rest, each newest
    // first, so that what a briefing counted under each is in reach of the call it names.
    const rank = (hit) => (hit.kind !== 'notes' ? 0 : hit.note.intent === true ? 0 : hit.note.unmet === true ? 1 : 2);
    const hits = kind === 'notes' ? [...found].sort((a, b) => rank(a) - rank(b)) : found;
    const asked = [
        ...(input.kind === undefined ? [] : [input.kind]),
        ...(input.words === undefined ? [] : [`holding ${quoted(input.words)}`]),
        ...(files === undefined ? [] : [`about ${some(files.paths, 4)}, ${placesSaid(board, files.repo, files.paths)}`]),
    ].join(', ');
    const listed = hits.slice(FOUND_MOST, FOUND_LISTED);
    const first = kind === 'notes' ? 'those that must survive first, then what was asked for and not done' : 'the newest first';
    const lines = [
        `${stale}FOUND ${hits.length === 0 ? 'nothing' : hits.length === 1 ? 'one thing' : `${hits.length} things`}, ${asked}${hits.length > FOUND_MOST ? `; ${first}: ${FOUND_MOST} whole, then ${listed.length} in one line each, which find with its id gives whole` : ''}.`,
        ...leftOut,
        ...hits.slice(0, FOUND_MOST).map((hit) => `  - ${said(board, me, hit).replace(/\n/g, '\n  ')}`),
        ...listed.map((hit) => `  - ${lineOf(board, me, hit)}`),
        ...(hits.length > FOUND_LISTED ? [`  (${hits.length - FOUND_LISTED} more: narrow it with kind, words or paths.)`] : []),
        ...(hits.length === 0 ? [`Kinds there are: ${KINDS.join(', ')}. Every word given must be in what is found.`] : []),
    ];
    return withNews(call, got, board, { text: lines.join('\n'), ok: true }, hits.slice(0, FOUND_MOST).map(hit => hit.id));
}
