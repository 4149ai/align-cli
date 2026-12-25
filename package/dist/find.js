// find: "What does the board know about this?" By words, by kind, about where (a resource or a place
// by `on`, files here by `paths`: their place, its notes, who is in them, what was asked there), or
// one thing by its id. A resource comes with its places.
// The search is shared's (`search`), over the board as this process holds it, in memory: nothing it
// opens is written in plaintext. Showing an addressed post records delivery.
import { setBy } from './map.js';
import { LIMITS, cutTo, lateUses, workLinks, lineOfChat, ago, isId, oneLine, quoted, search, some, needsReply, threadLabel, workMerged, hasToMerge } from './shared/index.js';
import { isReply, meOf, openCall, readBoard, readGiven, withNews } from './call.js';
import { KEEPS_FADE_DAYS, keepState, liveKeep } from './keeps.js';
import { narrowness } from './briefing.js';
import { addressBook, checkedOut, deliverySaid, noticeSaid } from './delivery.js';
import { setUpWords } from './check-in.js';
import { PATH_LEFT_OUT, refusedSaid, sortPaths } from './paths.js';
import { sourceLead } from './resources/verified.js';
import { joined, onTouches, partsSaid, resourceName, whereSaid } from './resources/index.js';
import { answerSaid, lateHint, body, detailsSaid, noAnswerSaid, referencesSaid, questionSaid, ruleSaid, waitsSaid, who } from './say.js';
import { toolNamed } from './tool-table.js';
const TOOL = toolNamed('find');
/** How many things a reply gives whole; after them, the next in one line each, FOUND_LISTED in all; the rest are counted. */
export const FOUND_MOST = 10;
const FOUND_LISTED = 25;
/** A single scope already has the right order. With both, preserve resource order at the intersection. */
export function scopedHits(on, files, lookup) {
    const hits = lookup(on ?? files);
    if (on === undefined || files === undefined)
        return hits;
    const inFiles = new Set(lookup(files).map(hit => hit.id));
    return hits.filter(hit => inFiles.has(hit.id));
}
/** Page the ordered results locally. A missing cursor must not silently restart the search. */
export function pageOf(rows, id, after) {
    const start = after === undefined ? 0 : rows.findIndex(row => id(row) === after) + 1;
    if (after !== undefined && !start)
        return null;
    const page = rows.slice(start, start + FOUND_LISTED);
    const more = rows.length - start - page.length;
    const next = more > 0 ? [`  (${more} more. Repeat this find with after "${id(page[page.length - 1])}".)`] : [];
    return { page, next };
}
const missingCursor = { ok: false, text: 'That after id is no longer in these results. Repeat the same search without after.' };
/** The kinds find is asked for: the board's, a place under its resource. */
const ASKED_KINDS = ['questions', 'notices', 'rules', 'resources', 'notes', 'work', 'agents'];
/** A resource, by kind, with its places. */
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
function resourceSaid(board, resource) {
    const places = board.places.filter((place) => place.resource === resource.id);
    return [`${resource.kind === 'repository' ? 'Repository' : `${resource.kind[0].toUpperCase()}${resource.kind.slice(1)}`}: ${quoted(resource.title)}${resource.address === undefined ? '' : `, ${oneLine(resource.address)}`}. ${capital(setBy(resource, board))}. id ${resource.id}`,
        ...(places.length === 0 ? ['    No places yet.'] : places.map((place) => `    Place ${quoted(place.name)}: ${some(place.parts, 6)}. ${capital(setBy(place, board))}. id ${place.id}`))].join('\n');
}
/** One thing found, as an agent reads it, with its id. */
export function said(board, me, hit, here) {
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
            return `Question: ${questionSaid(board, me, each)}${needsReply(each) ? `\n    ${each.current === null ? noAnswerSaid(each) + ' ' : ''}${waitsSaid(board, me, each)}` : ''}`;
        }
        case 'rules': return `${hit.rule.cameFrom.how === 'file' ? 'Repository instruction.' : "A person's word."} ${ruleSaid(board, me, hit.rule)}`;
        case 'resources': return resourceSaid(board, hit.resource);
        case 'notes': {
            const { note } = hit;
            const where = note.where === undefined ? '' : ` on ${some(partsSaid(board, note.where, here), 3)}, ${whereSaid(board, note.where, here)}`;
            const kept = keepState(board, note.id);
            const end = kept?.state === 'faded' ? `, faded: first left over ${KEEPS_FADE_DAYS} days ago,` : '';
            return `${note.intent === true ? `Must survive${end} from` : note.unmet === true ? 'Asked for, not done, by the account of' : 'Note, from'} ${who(board, me, note.author)}, ${ago(note.at, now)}${where}. Information, not a person's word. id ${note.id}\n${body(note.body)}`;
        }
        case 'places': {
            const { place } = hit;
            return `Place: ${quoted(place.name)} in ${quoted(resourceName(board, place.resource))}, ${some(place.parts, 6)}${place.was.length > 0 ? `; it used to have ${some(place.was, 4)}` : ''}. ${capital(setBy(place, board))}. id ${place.id}\n${body(place.about)}`;
        }
        case 'work': {
            const { work, agent } = hit;
            const open = agent.open.some((each) => each.id === work.id);
            // As the briefing says it: open work by its chat's state, finished work by whether it merged.
            // Work closed with no check-out was left when its chat ended, not finished by it.
            const left = !('checkedOut' in work && work.checkedOut === true);
            const state = open ? (work.state === 'ready' ? (me.plain ? 'ready to hand over' : 'ready for a pull request') : agent.state) : workMerged(work) ? 'merged'
                : left ? `left open when its chat ended${hasToMerge(work) ? ', not merged' : ''}` : hasToMerge(work) ? 'finished, not merged' : 'finished';
            const summary = 'summary' in work && work.summary !== undefined ? `; left: ${quoted(work.summary)}` : '';
            return `Work: ${who(board, me, work.author)}, ${state}, ${ago(work.changed, now)}: ${quoted(work.intent)}${summary}, on ${some(partsSaid(board, work.where, here), 4)}, ${whereSaid(board, work.where, here)}. id ${work.id}${'details' in work ? detailsSaid(work.details) : ''}${referencesSaid(workLinks(board, work).urls)}`;
        }
    }
}
/**
 * Notes as find lists them: what must survive first, closest to what was asked about first; then what
 * was asked for and not done, then the rest, each newest first; last, "must survive" lines that faded. So what a briefing counted under each is in reach of the call it names.
 */
export function notesInOrder(board, found, on) {
    const rank = (hit) => (hit.kind !== 'notes' ? 0 : hit.note.intent !== true ? (hit.note.unmet === true ? 1 : 2) : liveKeep(board, hit.id) ? 0 : 3);
    const close = (hit) => (hit.kind === 'notes' && hit.note.intent === true && hit.note.where !== undefined ? narrowness(board, hit.note.where, on) : 0);
    return [...found].sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? close(a) - close(b) : 0));
}
/** One thing in one line, with its id: its first line, and a note's words cut short. */
function lineOf(board, me, hit, here) {
    const first = said(board, me, hit, here).split('\n')[0];
    return hit.kind === 'notes' ? `${first}: ${quoted(cutTo(oneLine(hit.note.body), LIMITS.line))}` : first;
}
/** The answers `byId` shows with a question, its current one and the first others, so news does not give one again. */
function answersShown(board, id) {
    const thread = board.questions.find((each) => each.question.id === id);
    if (thread === undefined)
        return [];
    return [...(thread.current === null ? [] : [thread.current.id]), ...thread.answers.filter((a) => a.id !== thread.current?.id).slice(0, FOUND_MOST).map((a) => a.id)];
}
/** One thing by its id: anything `find` can give, or an answer with its question. */
function byId(board, entries, me, id, here) {
    const hit = search(board, {}).find((each) => each.id === id);
    if (hit?.kind === 'questions') {
        const thread = hit.question;
        const other = thread.answers.filter(a => a.id !== thread.current?.id);
        const history = thread.acceptances.filter(a => a.id !== thread.accepted?.id);
        return [
            said(board, me, hit, here), deliverySaid(board, id),
            ...other.slice(0, FOUND_MOST).map(a => '    Other response: ' + answerSaid(board, me, a)),
            ...history.slice(-FOUND_MOST).map(a => `    Earlier choice by ${who(board, me, a.author)}, ${ago(a.at, new Date(board.now))}, answer ${a.answer}.${a.did === undefined ? '' : ` ${quoted(a.did)}`}${referencesSaid(a.references)}`),
            ...(other.length > FOUND_MOST || history.length > FOUND_MOST ? ['    More responses or earlier choices are on the board.'] : []),
        ].join('\n');
    }
    if (hit?.kind === 'work') {
        // Use the same live chat lines as ask, including continuations after compaction.
        const recipient = addressBook(board, lineOfChat(board, me.member, me.session)).find(a => a.line === hit.agent.line);
        const to = recipient ? `\nAsk this agent with to: ["agent:${recipient.entry.id}"].` : '';
        const effects = lateUses(board).get(id) ?? [];
        const linked = effects.slice(0, FOUND_MOST).map(use => `\n    Agent-reported after checkout at ${use.at} · answer ${use.answer} · ${quoted(use.did)}`).join('');
        const more = effects.length > FOUND_MOST ? `\n    ${effects.length - FOUND_MOST} more on the board.` : '';
        return said(board, me, hit, here) + linked + more + to;
    }
    if (hit !== undefined)
        return [said(board, me, hit, here), deliverySaid(board, id)].filter(Boolean).join('\n');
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
            return `Answer: ${answerSaid(board, me, answer)}\n    ${current}${lateHint(board, me, each, answer)} It answers question ${each.question.id}:\n${body(each.question.body, each.question.references, each.question.details)}`;
        }
    }
    if (entries.some((entry) => entry.id === id && entry.t === 'answer'))
        return 'That answer was withdrawn by whoever wrote it.';
    return null;
}
export async function find(given, { product, handed, cwd, from, ready }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    if (input.id !== undefined && Object.keys(read.value).length > 1)
        return { text: `id finds one thing, and takes nothing else.\n\n${TOOL.help}`, ok: false };
    const listing = input.kind === 'agents';
    if (listing && Object.keys(read.value).some(key => key !== 'kind' && key !== 'after'))
        return { text: 'kind agents takes only after for the next page.', ok: false };
    if (input.id === undefined && input.words === undefined && input.kind === undefined && input.on === undefined && input.paths === undefined)
        return { text: `find needs words, kind, on, paths or id.\n\n${TOOL.help}`, ok: false };
    if (input.id !== undefined && !isId(input.id))
        return { text: 'id takes an id, as a briefing or another reply gives it.', ok: false };
    if (input.after !== undefined && !isId(input.after))
        return missingCursor;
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
        // An open check-in can outlive a host process. Only report what the board observed.
        const result = pageOf(agents, a => a.entry.id, input.after);
        if (!result)
            return missingCursor;
        const now = new Date(board.now);
        const lines = result.page.map(a => {
            const work = a.open[0];
            const status = work ? `checked in · work updated ${ago(work.changed, now)} · ${quoted(work.intent)}`
                : checkedOut(a) ? 'checked out' : a.state === 'quiet' ? 'idle' : 'active';
            return `${a.entry.id} · ${who(board, me, a.entry.author)} · ${status}`;
        });
        return withNews(call, got, board, { text: stale + ([...lines, ...result.next].join('\n') || 'No other agents available.'), ok: true });
    }
    if (input.id !== undefined) {
        const found = byId(board, entries, me, input.id, call.here.repo);
        return withNews(call, got, board, { text: `${stale}${found ?? `Nothing with id ${input.id} is on the board.`}`, ok: found !== null }, found && !mergedWork(board, input.id) ? [input.id, ...answersShown(board, input.id)] : []);
    }
    // on and paths narrow one another: each is searched for, and only what both find is given.
    let on;
    let files;
    const leftOut = [];
    if (input.on !== undefined) {
        const named = onTouches(board, [input.on], { work: false });
        if (named.problems.length > 0)
            return withNews(call, got, board, { text: `${named.problems.join('\n')}\nmap with nothing lists the board's resources and places.`, ok: false });
        on = named.where;
    }
    if (input.paths !== undefined) {
        const { here } = call;
        if (here.at === null)
            return withNews(call, got, board, { text: "This chat runs in no folder of a repository, on the board it chose with boards use. Name the repository's paths through on, as \"<repository> > <path>\", or work from the repository's folder.", ok: false });
        if (here.repo === null)
            return withNews(call, got, board, { text: 'This repository is not on the board yet, so its files cannot be looked up. Tell your person; on their say, ' + setUpWords(from, here.conn.boardId) + ' in this repository, which puts it on the board.', ok: false });
        const sorted = sortPaths(input.paths, { cwd, here: here.at, repo: here.repo, board: here.conn.boardId, from, home: here.home });
        if (sorted.refused.length > 0)
            return withNews(call, got, board, { text: refusedSaid('find', sorted.refused), ok: false });
        for (const { path, why } of sorted.leftOut)
            leftOut.push(`Left out: ${quoted(path)}, which ${PATH_LEFT_OUT[why]}.`);
        // As check_in places them: this repository's, and each other repository's of the board by its own.
        if (sorted.byRepo.size === 0)
            return withNews(call, got, board, { text: [...leftOut, 'None of the paths is in a repository of this board, so nothing was looked up.'].join('\n'), ok: false });
        files = [...sorted.byRepo].map(([resource, parts]) => ({ resource, parts: [...new Set(parts)] }));
    }
    const kind = input.kind === 'agents' ? undefined : input.kind;
    const asking = { ...(input.words === undefined ? {} : { words: input.words }), ...(kind === undefined ? {} : { kind }) };
    const narrowed = on ?? files;
    const found = scopedHits(on, files, scope => search(board, scope === undefined ? asking : { ...asking, on: scope }));
    const both = joined(on ?? [], files ?? []);
    const hits = kind === 'notes' ? notesInOrder(board, found, both) : found;
    const asked = [
        ...(input.kind === undefined ? [] : [input.kind]),
        ...(input.words === undefined ? [] : [`holding ${quoted(input.words)}`]),
        ...(narrowed === undefined ? [] : [`about ${[some(partsSaid(board, both, call.here.repo), 4), whereSaid(board, both, call.here.repo)].filter((each) => each !== '').join(', ')}`]),
    ].join(', ');
    const result = pageOf(hits, hit => hit.id, input.after);
    if (!result)
        return missingCursor;
    const { page, next } = result;
    const listed = page.slice(FOUND_MOST);
    const first = kind === 'notes' ? 'those that must survive first, then what was asked for and not done, and faded notes last' : 'the newest first';
    const lines = [
        `${stale}FOUND ${hits.length === 0 ? 'nothing' : hits.length === 1 ? 'one thing' : `${hits.length} things`}, ${asked}${listed.length ? `; ${first}: ${FOUND_MOST} whole, then ${listed.length} in one line each, which find with its id gives whole` : ''}.`,
        ...leftOut,
        ...(on && !files && !input.words && !input.after && (kind === 'resources' || !kind)
            ? sourceLead(board, me, on, got.asOf !== null) : []),
        ...page.slice(0, FOUND_MOST).map((hit) => `  - ${said(board, me, hit, call.here.repo).replace(/\n/g, '\n  ')}`),
        ...listed.map((hit) => `  - ${lineOf(board, me, hit, call.here.repo)}`),
        ...next,
        ...(hits.length === 0 ? [`Kinds there are: ${ASKED_KINDS.join(', ')}. Every word given must be in what is found.`] : []),
    ];
    return withNews(call, got, board, { text: lines.join('\n'), ok: true }, page.slice(0, FOUND_MOST).flatMap(shownBy));
}
/** Whether an id is a merged work's: reading it is not being told it merged onto your work (`shownBy`). */
const mergedWork = (board, id) => board.agents.some((agent) => agent.work.some((work) => work.id === id && workMerged(work)));
/**
 * The ids a hit given whole shows: a question's current answer with it, so news does not give that answer
 * again. Never a merged work: reading it is not being told it merged onto your work, which only the
 * routes that give that warning mark given.
 */
const shownBy = (hit) => (hit.kind === 'work' && workMerged(hit.work) ? []
    : hit.kind === 'questions' && hit.question.current !== null ? [hit.id, hit.question.current.id] : [hit.id]);
