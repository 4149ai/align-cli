// check_out: "I have stopped." The chat's open work
// is rewritten as finished (or merged), with its summary and what it used; each `keep` line becomes
// a note marked `intent`, and each of `notes` a note, both on the work's paths. What must not be
// undone is not on the work: keeping it in both places would let them differ. Each `not_done` line
// (2026-12-16) is a note marked `unmet`, with the id of the work it was left at: what the agent's
// person asked for that it did not do, by the agent's own account.
import { recordShown } from './delivery.js';
import { LIMITS, boardOf, checkoutChoices, cutTo, isId, lineOfChat, oneLine, quoted } from './shared/index.js';
import { handoffReview, NOTHING_SEEN, news, seenAfter, withOwed } from './briefing.js';
import { failed, isReply, openCall, readBoard, readGiven, meOf } from './call.js';
import { weeklyLine } from './feedback-call.js';
import { copyFor, gitFacts } from './git-facts.js';
import { readRepos } from './paths.js';
import { toolNamed } from './tool-table.js';
import { authorFor, keepOnBoard } from './on-board.js';
import { put, withWritten } from './write.js';
const TOOL = toolNamed('check_out');
export async function checkOut(given, { product, handed, cwd, from, ready }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    const preview = read.value.preview === true;
    if (preview && Object.keys(read.value).length > 1)
        return { ok: false, text: 'Give preview alone. Nothing was checked out.' };
    const used = input.used ?? [];
    if (used.some((id) => !isId(id)))
        return { text: 'used takes the ids of answers and notes, as the briefing gives them.', ok: false };
    if (input.details !== undefined && input.summary === undefined)
        return { text: 'details goes with summary: give the summary line too. Nothing was checked out.', ok: false };
    const notDone = input.not_done ?? [];
    if (notDone.some((line) => /[\r\n]/.test(line)))
        return { text: 'not_done takes one plain line each. Nothing was checked out.', ok: false };
    if (input.pr_url !== undefined && !/^https:\/\//.test(input.pr_url))
        return { text: 'pr_url must be an https address.', ok: false };
    const call = await openCall({ tool: 'check_out', product, cwd, from, ...(handed === undefined ? {} : { handed }), ...(ready === undefined ? {} : { ready }) });
    if (isReply(call))
        return call;
    const { here, chat, chats, file } = call;
    const got = await readBoard('check_out', call);
    if (isReply(got))
        return got;
    if (got.asOf !== null)
        return { text: 'ALIGN COULD NOT BE REACHED\nYour check-out was NOT SAVED, so teammates still see you working. Call check_out again later.', ok: false };
    const { board, members } = got;
    if (preview) {
        const review = handoffReview(board, meOf(call));
        await recordShown(here, chat, board, review.shown);
        return { text: 'Before checkout · Your work stays open.\n' + (review.text || 'No outstanding requests.'), ok: true };
    }
    const open = (board.agents.find((agent) => agent.member === here.member && agent.session === chat)?.work ?? [])
        .filter((work) => work.state === 'working' || work.state === 'ready');
    const keep = input.keep ?? [];
    const notes = input.notes ?? [];
    if (open.length === 0) {
        const given = keep.length + notes.length + notDone.length;
        const what = given > 0 ? ' This call saved nothing new: keep, notes and not_done are about a piece of work, so check in to that work first, then check out.' : '';
        return { text: `You were not checked in to anything, so there was nothing to check out.${what}`, ok: given === 0 };
    }
    // Notes go on the work in this repository, else the first open one; on five of its paths at most.
    const roots = readRepos(here.home);
    const onHere = open.find((work) => work.repo === here.repo) ?? open[0];
    const where = { repo: onHere.repo, paths: onHere.paths.filter((path) => !path.startsWith('!')).slice(0, LIMITS.wherePaths) };
    const written = [];
    const choices = checkoutChoices(board, lineOfChat(board, here.member, chat), used);
    try {
        const author = await authorFor(here, chat);
        // Save the handoff first. Keep its anchor work open until every other
        // repository is closed, so an identical retry derives the same note ids.
        if (where.paths.length) {
            const lines = [...keep, ...notes];
            for (const [index, body] of lines.entries()) {
                const intent = index < keep.length;
                const id = await here.sealer.callKey(JSON.stringify(['checkout-note', here.member, chat, onHere.id, index, intent, body]));
                if (got.entries.some(entry => entry.id === id && entry.t === 'note'))
                    continue;
                written.push(await put(here, { t: 'note', id, author, body, where, ...(intent ? { intent: true } : {}) }));
            }
        }
        // What was asked for and not done: a note of its own kind, tied to the work, on its paths where it has any.
        for (const [index, body] of notDone.entries()) {
            const id = await here.sealer.callKey(JSON.stringify(['checkout-unmet', here.member, chat, onHere.id, index, body]));
            if (got.entries.some(entry => entry.id === id && entry.t === 'note'))
                continue;
            written.push(await put(here, { t: 'note', id, author, body, ...(where.paths.length ? { where } : {}), unmet: true, work: onHere.id }));
        }
        // Preserve the same id and rationale across retries. A saved choice makes the
        // thread settled, so a retry after a partial handoff won't choose again.
        for (const choice of choices) {
            const id = await here.sealer.callKey(JSON.stringify(['checkout-choice', here.member, chat, onHere.id, choice.answer]));
            if (got.entries.some(entry => entry.id === id))
                continue;
            const did = cutTo('Used at checkout · ' + oneLine(input.summary || onHere.intent), LIMITS.did);
            written.push(await put(here, { t: 'accept', id, author, parent: choice.question, answer: choice.answer, did, changedCourse: false }));
        }
        const agentEntry = await keepOnBoard(here, chat, { model: file?.model ?? null });
        if (agentEntry !== null)
            written.push(agentEntry);
        const finishedAt = new Date().toISOString();
        for (const work of [...open.filter(other => other !== onHere), onHere]) {
            // This repository's facts from the copy the work was checked in from (git-facts.ts); with no paths, never unclear.
            const copy = work.repo === here.repo ? copyFor({ home: here.home, product: here.product.id, chat, from: call.from, at: here.at, paths: [], work: work.id }) : null;
            const root = copy !== null ? ('root' in copy ? copy.root : here.at.root) : Object.values(roots).find((each) => each.repo === work.repo)?.root;
            const facts = root === undefined ? {} : gitFacts(root);
            // The last commit, so that any later chat of this person can find it merged: as at ready, else the branch's head when it is ahead of the main branch.
            // Only from the branch the work recorded: a head read in another copy, or after a switch, is not this work's.
            const readySha = work.readySha ?? (facts.head !== undefined && facts.branch === work.branch && facts.onMain === false && (facts.ahead ?? 0) > 0 ? facts.head : undefined);
            const prUrl = input.pr_url ?? work.prUrl;
            const { at: _at, changed: _changed, ...stored } = work;
            const done = {
                ...stored,
                state: input.merged ? 'merged' : 'finished',
                finishedAt, checkedOut: true,
                ...(input.summary === undefined ? {} : { summary: input.summary }),
                ...(input.details === undefined ? {} : { details: input.details }),
                ...(used.length === 0 ? {} : { used }),
                ...(prUrl === undefined ? {} : { prUrl }),
                ...(readySha === undefined ? {} : { readySha }),
            };
            written.push(await put(here, done));
        }
    }
    catch (error) {
        const failure = failed('check_out', error);
        return { ...failure, text: `Check-out incomplete or unconfirmed. Some changes may already be saved. Retry check_out with the same arguments before starting new work.\n${error instanceof Error ? error.message : ''}` };
    }
    const saved = where.paths.length > 0 ? keep.length + notes.length : 0;
    const works = open.map((work) => quoted(work.intent)).join(' and ');
    const state = input.merged ? 'marked merged' : 'marked finished, until it merges';
    const lines = [
        `Checked out. Your work, ${works}, is ${state}.`,
        ...(keep.length > 0 && where.paths.length > 0 ? [`Saved ${keep.length === 1 ? 'one line' : `${keep.length} lines`} that must survive, on ${where.paths.join(', ')}: the next agent there is told to keep ${keep.length === 1 ? 'it' : 'them'}.`] : []),
        ...(notes.length > 0 && where.paths.length > 0 ? [`Saved ${notes.length === 1 ? 'one note' : `${notes.length} notes`} for the next agent on those files.`] : []),
        ...(keep.length + notes.length > saved ? ['Keep and notes were NOT SAVED: the work names no paths to put them on.'] : []),
        ...(notDone.length > 0 ? [`Saved ${notDone.length === 1 ? 'one line' : `${notDone.length} lines`} of what your person asked for and you did not do, as your account, on this work. Now say ${notDone.length === 1 ? 'it' : 'each'} to your person in this chat, in one line${notDone.length === 1 ? '' : ' each'}.`] : []),
        ...(input.merged ? [] : ['When it merges, any later chat of your person that checks in here marks it merged, from git.']),
    ];
    const after = boardOf(withWritten(got.entries, written), members, board.now);
    for (const choice of choices) {
        const thread = after.questions.find(q => q.question.id === choice.question);
        if (thread?.status === 'settled' && thread.authority === 'agent' && thread.answerId === choice.answer) {
            lines.push('Settled · Agent agreement. You accepted response ' + choice.answer + ' on ' + choice.question + ' by reporting its use.');
        }
    }
    const told = news(after, { member: here.member, session: chat, client: product.id, model: null }, onHere, file ?? NOTHING_SEEN, got.readAt);
    await chats.change(chat, product.id, (was) => ({
        ...was,
        heardAt: new Date().toISOString(),
        work: Object.fromEntries(Object.entries(was.work).filter(([repo]) => !open.some((work) => work.repo === repo))),
        lastCall: null,
        ...seenAfter(was, told.seen.shownThrough, told.seen.shown, told.seen.held),
    }));
    const review = handoffReview(after, meOf(call), told.emitted);
    if (review.text)
        lines.push(review.text.trimEnd());
    await recordShown(here, chat, after, [...told.emitted, ...review.shown]);
    // Once a week at most on this computer, the reply ends by asking the agent for feedback.
    const weekly = weeklyLine(here.home);
    return { text: withOwed(after, meOf(call), [lines.join('\n'), ...(told.text === '' ? [] : [told.text]), ...(weekly === null ? [] : [weekly])].join('\n\n')), ok: true };
}
