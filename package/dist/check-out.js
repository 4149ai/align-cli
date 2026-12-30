// check_out: "I have stopped." The chat's one open piece of work is rewritten as finished, with its
// summary and what it used. On each repository touch with an explicit ready claim,
// check the recorded commit and any proved continuation after one quiet fetch
// of the main branch, whether it or its change is in that main branch (`mergesOf`, `mergedIn`); the work
// is merged once every touch is (`workMerged`, shared), and the reply says which is not in yet, or why
// git cannot tell. Each pull request given goes on
// the touch of the repository its address names. Each `keep` line becomes a note marked `intent`, and
// each of `notes` a note, both where the work is (its first `LIMITS.wherePaths` parts). What must not be
// undone is not on the work: keeping it in both places would let them differ. Each `not_done` line
// (2026-12-16) is a note marked `unmet`, with the id of the work it was left at: what the agent's
// person asked for that it did not do, by the agent's own account.
import { reportedReads, withReads } from './resources/verified.js';
import { plainOf } from './say.js';
import { recordShown } from './delivery.js';
import { uncoveredSaid } from './uncovered.js';
import { IMPACTS, LIMITS, boardOf, canReport, usedAgentInput, checkoutChoices, cutTo, isId, lineOfChat, newId, notMergedYet, oneLine, questionsOf, quoted, sameAddress, some, workMerged } from './shared/index.js';
import { keepWords, keepsByWords, keepsFirstLeft, keptSaid } from './keeps.js';
import { currentWork } from './work-state.js';
import { answerHints, endsAtCheckout, handoffReview, NOTHING_SEEN, news, openOf, seenAfter, withOwed } from './briefing.js';
import { failed, isReply, openCall, readBoard, readGiven, meOf, stillOpenElsewhere, whereOfWork, withNews } from './call.js';
import { copyOfTouch } from './check-in.js';
import { partsSaid, resourceName } from './resources/index.js';
import { offerCheckpoint } from './feedback-checkpoint.js';
import { weeklyLine } from './feedback-call.js';
import { seenByGit } from './git-facts.js';
import { chatsOf, holdChoice, noteHeldWork, noteOpenWork } from './chat.js';
import { git, mainRef } from './paths.js';
import { branchTip, isMerged, mergesOf, ownAuthored } from './git-evidence.js';
import { claimAt, copyShared, followRecord, notClaimable, ownInCopy, theirsAmong } from './claims.js';
import { withActiveWork } from './work-lock.js';
import { who } from './say.js';
import { branchOf, commitSaid, recordedFields, recordedOf, uncommittedUnder, withoutReady } from './resources/repository.js';
import { toolNamed } from './tool-table.js';
import { authorFor, keepOnBoard } from './on-board.js';
import { put, withWritten } from './write.js';
const TOOL = toolNamed('check_out');
/** A pull request's address with its number taken off: the repository it is in. */
const repositoryOfPr = (url) => url.replace(/\/(?:-\/)?(?:pull|pulls|merge_requests|pull-requests|pullrequest)\/\d+.*$/, '');
// Only a single-repository checkout can disambiguate a fork or an aliased remote
// by context. Never use the current copy to break a tie or override a known address.
function prsPlaced(board, where, here, urls) {
    const placed = new Map();
    const touches = where.filter((touch) => touch.repository !== undefined);
    for (const url of urls) {
        const repository = repositoryOfPr(url);
        const known = board.resources.filter(r => r.kind === 'repository' && r.address && sameAddress(r.address, repository));
        const matches = touches.filter(t => known.some(r => r.id === t.resource));
        const target = known.length === 0 && touches.length === 1 && touches[0]?.resource === here
            ? touches[0] : matches.length === 1 ? matches[0] : undefined;
        if (!target)
            return `NOT CHECKED OUT: Could not match ${quoted(url)} to one repository this work touches. Correct or remove that link and retry check_out.`;
        if (placed.has(target.resource))
            return `NOT CHECKED OUT: More than one pull request for ${quoted(resourceName(board, target.resource))}. Keep one link for that repository and retry check_out.`;
        placed.set(target.resource, url);
    }
    return placed;
}
/**
 * The asking line's acts at check-out (board.ts, how a question ends): each open question it does not
 * keep goes on with what it said it would, by an accept that names no answer; each it keeps in
 * still_asking is renewed by a `want` of its own, which starts its day again. A retry writes the same
 * accept; a question open again since an earlier check-out ended it gets a new one.
 * Never overwrite a confirmed renewal. Its change time starts the quiet period.
 */
async function endOrKeep(here, held, author, chat, work, ending, renewals, went) {
    const written = [];
    for (const each of ending) {
        const again = await here.sealer.callKey(JSON.stringify(['checkout-end', here.member, chat, work, each.question.id]));
        const id = held.some((entry) => entry.id === again) ? newId() : again;
        const did = cutTo(oneLine(each.question.goingWith ?? `Went on: ${went}`), LIMITS.did);
        written.push(await put(here, { t: 'accept', id, author, parent: each.question.id, did, changedCourse: false }));
    }
    for (const [parent, id] of renewals)
        written.push(await put(here, { t: 'want', id, author, parent }));
    return written;
}
/** What a check-out says of the questions it ended. */
// One line each: ended, what the asker went on with, and that a person may still answer.
const endedSaid = (ending, summary) => ending.slice(0, 3).map((each) => `Ended without a decision: ${quoted(cutTo(each.question.body, LIMITS.line))} (${each.question.id}). You went on with ${each.question.goingWith === undefined ? (summary === undefined ? 'your work as it stood' : quoted(summary)) : quoted(each.question.goingWith)}. A person can still answer it.`)
    .concat(ending.length > 3 ? [`And ${ending.length - 3} more ended so.`] : []).join('\n');
/** What a check-out says of the questions it kept open with still_asking. */
const stillSaid = (still, writes) => `Kept open, as you asked: ${some(still, 5)}. ${still.length === 1 ? 'It stays' : 'Each stays'} open until this chat checks out without keeping it, the chat ends, or a day passes with nothing more from you on it.`
    + (writes.size < still.length ? ' Previously confirmed renewals keep their original deadlines.' : '');
/** What stopped a commit of a copy being recorded as the work's, by the rule a ready claims by (`claimAt`). */
function unclaimedWhy(board, me, root, work, start, since) {
    if (since === undefined)
        return 'this chat did not keep when the work was first checked in, so none can be judged its';
    const claim = claimAt(root, board, work, start, since);
    if (claim.is === 'claim')
        return 'a commit is recorded when the work says ready after making it, and it did not say ready since';
    if (claim.is === 'theirs')
        return `the newest that could be its, ${commitSaid(root, claim.tip)}, is recorded as the work ${quoted(claim.work.intent)} of ${who(board, me, claim.work.author)}`;
    if (claim.is === 'none')
        return "none of them can be its: a commit is a work's only where this copy's git user wrote it after the work began, and never a merge commit or one the main branch already holds";
    return `Align cannot tell which is its: ${claim.why}`;
}
/** What a copy holds of a touch that never said ready: commits made there since the work's first check-in, none, or cannot tell. */
function unclaimed(board, work, resource, root, since, branch) {
    if (since === undefined)
        return { is: 'cannot tell', why: 'this chat did not keep when the work was first checked in' };
    const own = ownInCopy(root, board, { id: work.id, resource, ...(branch === undefined ? {} : { branch }) }, since);
    // A commit another work recorded at ready is that work's: whose record has it is said.
    return own.is === 'committed' ? { is: 'commits' } : own;
}
/**
 * Whether a work's branch (else the head) holds commits that can be the work's (`ownAuthored`), since it
 * began there and not main's, recorded on no work of the repository, by commit or patch id.
 */
function unrecordedOn(board, root, work, was, since) {
    const tip = (was.branch === undefined ? null : branchTip(root, was.branch)) ?? 'HEAD';
    const from = was.startSha ?? mainRef(root);
    const range = git(root, 'rev-list', '--no-merges', '--ignore-missing', '--max-count=200', tip, ...(from === null ? [] : [`^${from}`]), ...notClaimable(root, board, work))?.split('\n').filter(Boolean) ?? [];
    const own = ownAuthored(root, range, since ?? 0);
    const theirs = theirsAmong(root, board, work, range);
    return range.some((commit) => own.has(commit) && commit !== was.readySha && !theirs.has(commit));
}
/** Of a work that never said ready from a copy holding commits since its first check-in: what to do before checking out. */
const UNCLAIMED_BEFORE = (name) => `This copy of ${name} has commits made since you checked in. If they are this work's, check in with state ready, then check out, and it will be marked when it merges.`;
// Include every handoff field, even those stored separately from the work. No words go in the chat file.
function checkoutKey({ here, chat }, id, finishedAt, input) {
    return here.sealer.callKey(JSON.stringify(['checkout', here.member, chat, id, finishedAt,
        input.summary, input.details, input.headline, input.used ?? [], input.keep ?? [], input.notes ?? [],
        input.not_done ?? [], input.pr_url ?? [], input.still_asking ?? [], ...(input.verified ? [input.verified] : []), ...(input.impact ? [input.impact] : [])]));
}
// Two identical calls are a retry only while the first checkout remains unconfirmed.
// Plan before any writes so an expired retry cannot quietly reopen or partially end questions.
async function pendingRenewals(call, work, input, held, keepable) {
    const writes = new Map();
    if (!input.still_asking?.length)
        return writes;
    const { here, chat, chats, file } = call;
    const key = await checkoutKey(call, work ?? '', 'renewals', input);
    const pending = file?.questionCheckout;
    const attempt = pending?.key === key && isId(pending.id) ? pending : { key, id: newId() };
    if (attempt !== pending)
        await chats.change(chat, here.product.id, was => ({ ...was, questionCheckout: attempt }));
    for (const parent of input.still_asking) {
        const id = await here.sealer.callKey(JSON.stringify(['checkout-want', here.member, chat, attempt.id, parent]));
        if (!held.some(entry => entry.id === id && entry.t === 'want'))
            writes.set(parent, id);
        else if (keepable.some(q => q.question.id === parent && q.status === 'ended')) {
            await chats.change(chat, here.product.id, was => ({ ...was, questionCheckout: null }));
            return { ok: false, text: `NOT CHECKED OUT. The previous renewal was saved but question ${parent} has already ended. This retry did not renew it. Call check_out again to reopen it, or remove it from still_asking.` };
        }
    }
    return writes;
}
async function finishLocal(call, id, finished, seen) {
    const { here, chat, chats, file } = call;
    // Where this work finished with no commit recorded in a repository it began in, the chat's next work there starts where it began.
    const since = file?.since[id];
    const starts = Object.fromEntries(finished.flatMap((touch) => touch.repository?.startSha !== undefined && touch.repository.readySha === undefined && touch.repository.mergedIn === undefined ? [[touch.resource, touch.repository.startSha]] : []));
    await chats.change(chat, here.product.id, (was) => ({
        ...was,
        heardAt: new Date().toISOString(),
        work: null,
        since: {},
        carried: since === undefined || Object.keys(starts).length === 0 ? null : { since, starts },
        met: [],
        lastCall: null,
        questionCheckout: null,
        ...(seen && seenAfter(was, seen.shownThrough, seen.shown, seen.held)),
    }));
    holdChoice(here.home, here.product, chat, here.conn.boardId, !!file?.pendingSources?.length);
    noteOpenWork(here.home, here.product, chat, here.conn.boardId, null);
    noteHeldWork(here.home, here.product, chat, here.conn.boardId, id);
}
export async function checkOut(given, { product, handed, cwd, from, ready }) {
    // A preview must never commit. Catch a mixed call before field validation
    // suggests a retry that still contains preview:true or echoes the work text.
    if (given.preview === true && Object.keys(given).some(k => k !== 'preview' && given[k] != null)) {
        return { ok: false, text: 'Nothing saved. To finish, change preview to false. Keep summary, used IDs and any known impact. To review only, send {"preview":true} alone.' };
    }
    const read = readGiven(TOOL, given);
    if (!read.ok) {
        const hint = given.used && given.preview !== true
            ? 'Keep the source IDs in used and set impact when known. Omit preview to finish.'
            : TOOL.help;
        return { text: `${read.error}\n\n${hint}`, ok: false };
    }
    const input = read.value;
    if (input.still_asking)
        input.still_asking = [...new Set(input.still_asking)].sort();
    const preview = read.value.preview === true;
    const used = input.used ?? [];
    if (input.impact && !used.length)
        return { text: 'Cite the input in used or omit impact. Nothing was checked out.', ok: false };
    if (input.headline && !used.length)
        return { text: 'Cite the input that shaped the outcome in used, or omit headline. Nothing was checked out.', ok: false };
    if (used.some((id) => !isId(id)))
        return { text: "used takes ids, as the briefing and find give them: of answers, notices, notes, rules and others' work.", ok: false };
    if (input.details !== undefined && input.summary === undefined)
        return { text: 'details goes with summary: give the summary line too. Nothing was checked out.', ok: false };
    const notDone = input.not_done ?? [];
    if (notDone.some((line) => /[\r\n]/.test(line)))
        return { text: 'not_done takes one plain line each. Nothing was checked out.', ok: false };
    if ((input.pr_url ?? []).some((url) => !/^https:\/\//.test(url)))
        return { text: 'pr_url takes https addresses. Nothing was checked out.', ok: false };
    const call = await openCall({ tool: 'check_out', product, cwd, from, reads: preview, ...(handed === undefined ? {} : { handed }), ...(ready === undefined ? {} : { ready }) });
    if (isReply(call))
        return call;
    const args = { read, input, preview, used, notDone };
    if (preview || call.readOnly !== undefined)
        return checkOutHeld(call, args);
    try {
        return await withActiveWork(call, 'check_out', current => checkOutHeld(current, args));
    }
    catch (error) {
        return failed('check_out', error);
    }
}
async function checkOutHeld(call, { read, input, preview, used, notDone }) {
    const { here, chat, chats, file } = call;
    const got = await readBoard('check_out', call);
    if (isReply(got))
        return got;
    if (got.asOf !== null)
        return { text: 'ALIGN COULD NOT BE REACHED\nYour check-out was NOT SAVED, so teammates still see you working. Call check_out again later.', ok: false };
    const { board, members } = got;
    // A shell in a process two chats share reads as neither: no chat's work or questions are listed.
    if (call.readOnly !== undefined)
        return withNews(call, got, board, { text: 'Before checkout · No chat is named, so nothing of a chat is listed.', ok: true });
    // The chat's work left open on boards it is not on now, as after its repository moved board.
    const elsewhere = await stillOpenElsewhere(here, chat);
    const boardsThere = some(elsewhere.map((each) => `the board ${each.board}`), 3);
    const onHere = currentWork(board, here.member, chat, file?.work);
    if (preview) {
        const mine = onHere;
        // First what is new for this chat or its person, as align wait gives it: an answer to its question
        // not yet given comes here, never first in the check-out's own reply. A question whose answer it
        // gives now is not listed as ending: the chat has not had the answer to act on.
        const told = news(board, meOf(call), openOf(mine ?? null, file, seenByGit(here, chat, call.from, mine?.id)), file ?? NOTHING_SEEN, got.readAt, [], 'mine');
        if (told.emitted.length > 0)
            await chats.change(chat, here.product.id, (was) => ({ ...was, ...seenAfter(was, told.seen.shownThrough, told.seen.shown, told.seen.held) }));
        const answered = endsAtCheckout(board, meOf(call)).filter((each) => each.current !== null && told.emitted.includes(each.current.id)).map((each) => each.question.id);
        const review = handoffReview(board, meOf(call), [], { answered });
        await recordShown(here, chat, board, [...told.emitted, ...review.shown]);
        const claims = mine === undefined ? [] : mine.where.flatMap((touch) => {
            const was = touch.repository;
            const root = was === undefined || was.mergedIn !== undefined ? null : copyOfTouch(call, chat, mine.id, touch.resource);
            if (root === null)
                return [];
            const name = quoted(resourceName(board, touch.resource));
            // Where the record could not follow (the chain ended, another work's recorded commit on the branch)
            // and the branch holds commits recorded as no one's, said as for work that never said ready.
            if (was.readySha !== undefined) {
                const follow = followRecord(board, root, { id: mine.id, resource: touch.resource }, was, file?.since[mine.id], copyShared(here, board, chat, root, { id: mine.id, resource: touch.resource }));
                return (follow.is === 'ended' || follow.is === 'theirs') && unrecordedOn(board, root, { id: mine.id, resource: touch.resource }, was, file?.since[mine.id]) ? [UNCLAIMED_BEFORE(name)] : [];
            }
            // Ready said before any commit claimed nothing: commits made since are told as for work that never said it.
            return unclaimed(board, mine, touch.resource, root, file?.since[mine.id], was.branch).is === 'commits' ? [UNCLAIMED_BEFORE(name)] : [];
        });
        const hints = mine ? answerHints(board, lineOfChat(board, here.member, chat), mine.at, told.seen) : [];
        const opening = elsewhere.length === 0 ? 'Before checkout'
            : `Before checkout · Nothing is closed yet: check_out finishes this chat's work ${mine === undefined ? '' : 'here and '}on ${boardsThere}, where it checked in before.`;
        const shell = call.from === 'shell';
        const flag = shell ? '--' : '';
        const next = mine ? [
            shell ? 'Finish with --summary and omit --preview.' : 'Finish with preview=false and summary.',
            `Whose input did you use, and what did it change? In ${flag}used, cite only sources you relied on by exact ID. Citing an open answer can accept it.`,
            `If another participant helped, give the concrete outcome in ${flag}headline and add ${flag}impact when known (${IMPACTS.join('|')}). Otherwise omit both.`,
        ] : [];
        return { text: [...call.once, told.text, [opening, ...claims, review.text || 'No outstanding requests.', ...hints, ...next].join('\n')].filter(Boolean).join('\n\n'), ok: true };
    }
    const keep = input.keep ?? [];
    const notes = input.notes ?? [];
    const still = input.still_asking ?? [];
    const asking = endsAtCheckout(board, meOf(call));
    if (!onHere) {
        const last = board.agents.find(a => a.member === here.member && a.session === chat)?.work[0];
        const handoff = (input.verified?.length ?? 0) + keep.length + notes.length + notDone.length + (input.pr_url?.length ?? 0);
        // A fresh question-only checkout still needs to end or keep its questions.
        const workOnly = handoff > 0 || input.headline || used.length > 0;
        const resume = workOnly || file?.work || (!asking.length && !elsewhere.length && !still.length);
        // Once the work pointer clears, a matching summary can still identify a replay.
        // A different summary or a bare still_asking may be a new question-only request.
        const checkReceipt = resume || (still.length > 0 && input.summary !== undefined);
        if (checkReceipt && last?.state === 'finished' && last.checkedOut && (!file?.work || file.work === last.id)) {
            if (file?.checkoutKey === await checkoutKey(call, last.id, last.finishedAt, input)) {
                // A lost response leaves the local pointer open. Do not mark unseen news as delivered.
                if (file.work === last.id) {
                    await finishLocal(call, last.id, last.where);
                    for (const each of elsewhere)
                        await finishThere(chat, each);
                }
                const ended = board.questions.filter(q => still.includes(q.question.id) && q.status === 'ended').map(q => q.question.id);
                const notice = ended.length ? ` Already ended since that checkout: ${some(ended, 5)}. To reopen, call check_out with just still_asking.` : '';
                return { ok: true, text: 'Already checked out. Nothing was saved again for this work.' + notice };
            }
            if (resume && file?.checkoutKey && (workOnly || input.summary)) {
                return { ok: false, text: 'This work was already checked out with different arguments. Nothing was saved. Retry with the original arguments.' };
            }
            // Older clients left no local receipt. Only confirm a headline whose fields are all on the work.
            if (!file?.checkoutKey && input.headline && !handoff && !still.length && last.headline === input.headline && last.impact === input.impact &&
                last.summary === input.summary && last.details === input.details &&
                last.used?.length === used.length && last.used.every((id, i) => id === used[i])) {
                return { ok: true, text: 'Already checked out with this headline and sources. Nothing was saved again.' };
            }
        }
        if (input.verified?.length)
            return { ok: false, text: 'Reporting a direct read needs an open piece of work. Nothing was checked out.' };
        if (input.impact)
            return { ok: false, text: 'An impact needs open work. Nothing was checked out.' };
        if (input.headline)
            return { ok: false, text: 'A headline needs an open piece of work. Nothing was checked out.' };
    }
    if ((input.headline || input.impact) && onHere && !canReport(board, onHere.author, used)) {
        if (input.impact)
            return { ok: false, text: 'Nothing was checked out. Cite current input from another participant in used or omit impact and headline.' };
        return { ok: false, text: 'Nothing was checked out. A headline needs current sources in used, including another participant’s answer, notice, note or work. Check the ids or omit headline.' };
    }
    const choices = checkoutChoices(board, lineOfChat(board, here.member, chat), used);
    // One it keeps may have ended already, a day after its last act: keeping it is an act, and opens it again.
    const keepable = questionsOf(board, lineOfChat(board, here.member, chat)).asked.filter((each) => each.status === 'open' || each.status === 'discussing' || each.status === 'ended');
    const strange = still.filter((id) => !keepable.some((each) => each.question.id === id));
    if (strange.length > 0) {
        const kept = still.filter((id) => !strange.includes(id));
        return { ok: false, text: [`NOT CHECKED OUT: still_asking takes the ids of your questions still open, and ${some(strange.map(quoted), 3)} ${strange.length === 1 ? 'is' : 'are'} not one.${keepable.length === 0 ? ' You have none.' : ` Yours: ${some(keepable.map((each) => each.question.id), 5)}.`}`,
                `Check out without ${strange.length === 1 ? 'it' : 'them'}: check_out ${JSON.stringify({ ...read.value, still_asking: kept.length === 0 ? undefined : kept })}`].join('\n') };
    }
    if (onHere === undefined) {
        const renewals = await pendingRenewals(call, undefined, input, got.entries, keepable);
        if (isReply(renewals))
            return renewals;
        // With no work, its questions still end, as its ask reply said they would at check-out.
        const ending = asking.filter((each) => !still.includes(each.question.id));
        try {
            if (ending.length + renewals.size > 0)
                await endOrKeep(here, got.entries, await authorFor(here, chat), chat, null, ending, renewals, input.summary ?? 'checked out');
        }
        catch (error) {
            const failure = failed('check_out', error);
            return { ...failure, text: `Your questions may not all have ended. Retry check_out with the same arguments.\n${error instanceof Error ? error.message : ''}` };
        }
        const asked = [...(ending.length > 0 ? [endedSaid(ending, input.summary)] : []), ...(still.length > 0 ? [stillSaid(still, renewals)] : [])];
        // Its work left open on a board it is not on now is finished there.
        for (const each of elsewhere)
            await finishThere(chat, each);
        if (still.length || file?.questionCheckout)
            await chats.change(chat, here.product.id, was => ({ ...was, questionCheckout: null }));
        if (elsewhere.length > 0) {
            return { text: [...call.once, `Checked out. This chat's work on ${boardsThere}, where it checked in before, is finished.`, ...asked].join('\n'), ok: true };
        }
        const given = keep.length + notes.length + notDone.length;
        const what = given > 0 ? ' This call saved nothing new of that work: keep, notes and not_done are about a piece of work, so check in to that work first, then check out.' : '';
        return { text: [...call.once, `You were not checked in to any work, so there was none to check out.${what}`, ...asked].join('\n'), ok: given === 0 };
    }
    const reports = reportedReads(board, onHere.where, input.verified);
    if (typeof reports === 'string')
        return { text: 'Nothing was checked out. ' + reports, ok: false };
    const prs = prsPlaced(board, onHere.where, here.repo, input.pr_url ?? []);
    if (typeof prs === 'string')
        return { text: prs, ok: false };
    // Notes go where the work is, on its first parts.
    const where = whereOfWork(onHere);
    const placed = where !== undefined;
    const written = [];
    const renewals = await pendingRenewals(call, onHere.id, input, got.entries, keepable);
    if (isReply(renewals))
        return renewals;
    let finished = onHere.where;
    // Uncertain authorship without a ready claim is separate from an uncertain merge of a recorded commit.
    const unknownCommit = [];
    const unknownMerge = new Map();
    // Repositories where git will never find the work's change: why, for each.
    const gaveUp = new Map();
    // Repositories where the work has no commit of its own: changes left uncommitted, or none made since its first check-in.
    const notCommitted = [];
    const noCommit = [];
    const noCopy = new Set();
    // Repositories whose copy has commits since the work's first check-in, none recorded as the work's.
    const unclaimedIn = [];
    // Repositories whose newest commit since the check-in another work recorded, and the record moved to the head.
    const theirsIn = [];
    const movedIn = [];
    // Repositories with changes not committed besides the commit recorded, and whose recorded commit this copy no longer holds.
    const besides = [];
    // Repositories where another work's recorded commit sits on this work's branch.
    const sharedBranch = [];
    const unfound = [];
    let neverMerged = false;
    const fetched = new Set();
    const ending = asking.filter((each) => !still.includes(each.question.id) && !choices.some((choice) => choice.question === each.question.id));
    try {
        const author = await authorFor(here, chat);
        // Save the handoff first. Keep its anchor work open until every other
        // repository is closed, so an identical retry derives the same note ids.
        if (placed) {
            const lines = [...keep, ...notes];
            for (const [index, body] of lines.entries()) {
                const intent = index < keep.length;
                const id = await here.sealer.callKey(JSON.stringify(['checkout-note', here.member, chat, onHere.id, index, intent, body]));
                if (got.entries.some(entry => entry.id === id && entry.t === 'note'))
                    continue;
                // A line in words already on the board keeps when they were first left, so a copy never renews it.
                const first = intent ? keepsFirstLeft(board).get(keepWords(body)) : undefined;
                written.push(await put(here, { t: 'note', id, author, body, where, ...(intent ? { intent: true } : {}), ...(first === undefined ? {} : { since: new Date(first).toISOString() }) }));
            }
        }
        // What was asked for and not done: a note of its own kind, tied to the work, on its paths where it has any.
        for (const [index, body] of notDone.entries()) {
            const id = await here.sealer.callKey(JSON.stringify(['checkout-unmet', here.member, chat, onHere.id, index, body]));
            if (got.entries.some(entry => entry.id === id && entry.t === 'note'))
                continue;
            written.push(await put(here, { t: 'note', id, author, body, ...(placed ? { where } : {}), unmet: true, work: onHere.id }));
        }
        // Preserve the same id across retries. A saved choice makes the
        // thread settled, so a retry after a partial handoff won't choose again.
        for (const choice of choices) {
            const id = await here.sealer.callKey(JSON.stringify(['checkout-choice', here.member, chat, onHere.id, choice.answer]));
            if (got.entries.some(entry => entry.id === id))
                continue;
            // The summary describes the entire work. Only an explicit accept can say what this answer changed.
            written.push(await put(here, { t: 'accept', id, author, parent: choice.question, answer: choice.answer, changedCourse: false }));
        }
        written.push(...await endOrKeep(here, got.entries, author, chat, onHere.id, ending, renewals, input.summary || onHere.intent));
        const agentEntry = await keepOnBoard(here, chat, { model: file?.model ?? null });
        if (agentEntry !== null)
            written.push(agentEntry);
        const finishedAt = new Date().toISOString();
        {
            const work = onHere;
            const since = file?.since[work.id];
            finished = work.where.map((touch) => {
                const was = touch.repository;
                if (was === undefined)
                    return touch;
                const root = copyOfTouch(call, chat, work.id, touch.resource);
                const pr = prs.get(touch.resource) ?? was.pr;
                const kept = { ...was, ...(pr === undefined ? {} : { pr }) };
                if (was.mergedIn !== undefined)
                    return { ...touch, repository: kept };
                // No copy of it on this computer: no commit is recorded, it is never marked merged, and nothing is said of merging there.
                if (root === null) {
                    noCopy.add(touch.resource);
                    return { ...touch, repository: pr === undefined ? {} : { pr } };
                }
                // Changes not committed under the work's parts: with a commit recorded at ready, that commit stands
                // and the changes are no part of it; with none, nothing is recorded and the work is never called merged.
                const dirty = uncommittedUnder(root, touch.parts);
                if (dirty && was.readySha !== undefined)
                    besides.push(touch.resource);
                else if (dirty) {
                    notCommitted.push(touch.resource);
                    neverMerged = true;
                    return { ...touch, repository: withoutReady(kept) };
                }
                // No commit recorded at ready (never said, or none of its own then): a commit here is whoever says so,
                // and this work did not. Nothing is recorded; where the copy has commits since its first check-in
                // that no work claimed, the work is never called merged.
                if (was.readySha === undefined) {
                    const held = unclaimed(board, work, touch.resource, root, since, was.branch);
                    if (held.is === 'not committed yet')
                        noCommit.push(touch.resource);
                    else if (held.is === 'theirs')
                        theirsIn.push(`No commit of yours in ${quoted(resourceName(board, touch.resource))}: ${commitSaid(root, held.tip)} is recorded as the work ${quoted(held.work.intent)} of ${who(board, meOf(call), held.work.author)}.`);
                    else {
                        neverMerged = true;
                        if (held.is === 'commits')
                            unclaimedIn.push({ resource: touch.resource, why: unclaimedWhy(board, meOf(call), root, { id: work.id, resource: touch.resource }, was.startSha, since) });
                        else
                            unknownCommit.push(`No commit recorded for this work in ${quoted(resourceName(board, touch.resource))}. Git history was inconclusive: ${held.why}.`);
                    }
                    return { ...touch, repository: withoutReady(kept) };
                }
                // Ready claimed the work's branch in this copy: a newer commit of its own there since (a review fix,
                // an amend) is recorded now, where no other chat works in the copy (`followRecord`). A commit
                // another work recorded is never taken. Only with what is recorded can any later chat find it merged.
                const follow = followRecord(board, root, { id: work.id, resource: touch.resource }, was, since, copyShared(here, board, chat, root, { id: work.id, resource: touch.resource }));
                if (follow.is === 'theirs' || (follow.is === 'moved' && follow.shared))
                    sharedBranch.push(touch.resource);
                if (follow.is === 'moved')
                    movedIn.push(`Recorded as yours in ${quoted(resourceName(board, touch.resource))}: ${commitSaid(root, follow.own.tip)}.`);
                const found = follow.is === 'moved' ? follow.own : recordedOf(was);
                const branch = follow.is === 'moved' ? branchOf(root, follow.own.tip) : was.branch;
                const merge = mergesOf(root, here.home, [found], { fetch: !fetched.has(root) })[0];
                fetched.add(root);
                // The commit recorded no longer in the head, nor on its branch here or at a remote: the record
                // stays as claimed and is judged as it is, but no later marking is promised. Its branch gone
                // from the remote and its change not found: git will not find it later either.
                const tips = [...(branch === undefined ? [] : [branchTip(root, branch)]), 'HEAD'].filter((each) => each !== null);
                if (merge.is !== 'merged' && !tips.some((ref) => isMerged(root, found.tip, ref)))
                    unfound.push(touch.resource);
                const final = merge.is === 'cannot tell' && merge.why.startsWith('its branch is gone') ? merge.why : null;
                if (final !== null)
                    gaveUp.set(touch.resource, final);
                else if (merge.is === 'cannot tell')
                    unknownMerge.set(touch.resource, merge.why);
                const { readySha: _r, readyBase: _b, readyChange: _c, readyChanges: _cs, branch: _branch, ...rest } = kept;
                return { ...touch, repository: { ...rest, ...(branch === undefined ? {} : { branch }), ...recordedFields(found), ...(merge.is === 'merged' ? { mergedIn: merge.commit } : {}) } };
            });
            // A touch git will never match, or one that may hold the work's commits with none recorded: nothing is
            // kept on any touch to judge again, so the work stays finished and is never called merged by its other repositories alone.
            if (gaveUp.size > 0 || neverMerged)
                finished = finished.map((touch) => touch.repository === undefined ? touch : { ...touch, repository: withoutReady(touch.repository) });
            // Work a hook showed meeting this since the last call, written now (hook-run.ts).
            const met = [...(work.met ?? [])];
            for (const each of file?.met ?? [])
                if (met.length < LIMITS.met && !met.some((held) => held.work === each.work))
                    met.push(each);
            const { at: _at, changed: _changed, ...stored } = work;
            const done = {
                ...stored,
                where: finished,
                ...withReads(work, reports),
                ...(met.length === 0 ? {} : { met }),
                state: 'finished',
                finishedAt, checkedOut: true,
                ...(input.summary === undefined ? {} : { summary: input.summary }),
                ...(input.details === undefined ? {} : { details: input.details }),
                ...(used.length === 0 ? {} : { used }),
                ...(input.headline && { headline: input.headline }),
                ...(input.impact && { impact: input.impact }),
            };
            // Persist before the final write so a dropped response can be reconciled against the board.
            const key = await checkoutKey(call, work.id, finishedAt, input);
            await chats.change(chat, here.product.id, was => ({ ...was, checkoutKey: key }));
            written.push(await put(here, done));
        }
    }
    catch (error) {
        const failure = failed('check_out', error);
        return { ...failure, text: `Check-out incomplete or unconfirmed. Some changes may already be saved. Retry check_out with the same arguments before starting new work.\n${error instanceof Error ? error.message : ''}` };
    }
    const saved = placed ? keep.length + notes.length : 0;
    const works = quoted(onHere.intent);
    // What is said of merging leaves out the repositories with no copy here.
    const judged = finished.filter((touch) => !noCopy.has(touch.resource));
    const allMerged = workMerged({ state: 'finished', where: finished });
    // A detached copy with no ahead count can block a merge verdict. Only a recorded commit
    // known to be pending belongs in the list of repositories still waiting for a merge.
    const pending = notMergedYet({ where: judged })
        .filter((touch) => touch.repository?.readySha !== undefined && !unknownMerge.has(touch.resource));
    const notYet = pending.map((touch) => quoted(resourceName(board, touch.resource)));
    const mergedSome = judged.some((touch) => touch.repository?.mergedIn !== undefined);
    const state = allMerged ? 'merged: git says its commits are in the main branch'
        : notYet.length === 0 ? (mergedSome ? 'finished: merged in part' : 'finished')
            : mergedSome ? `finished: merged in part, not yet in ${some(notYet, 3)}` : 'finished, until it merges';
    const cannotTell = [...unknownMerge].map(([resource, why]) => `Cannot tell whether it merged in ${quoted(resourceName(board, resource))}: ${why}.`);
    const neverTold = [...gaveUp].map(([resource, why]) => `Cannot tell whether it merged in ${quoted(resourceName(board, resource))}: ${why}. It stays finished: Align will not mark it merged.`);
    const on = placed ? partsSaid(board, where, here.repo) : [];
    const lines = [
        ...call.once,
        `Checked out. Your work, ${works}, is ${state}.`,
        ...unknownCommit,
        ...cannotTell,
        ...neverTold,
        ...notCommitted.map((resource) => `The selected copy of ${quoted(resourceName(board, resource))} has uncommitted changes in this work’s paths. This work is not marked merged.`),
        ...besides.map((resource) => `The selected copy of ${quoted(resourceName(board, resource))} has uncommitted changes outside the recorded commit.`),
        ...sharedBranch.map((resource) => `Work in ${quoted(resourceName(board, resource))} shares a copy or branch. Only the recorded change is tracked for this work.`),
        ...unfound.map((resource) => `This copy no longer holds the commit recorded as yours in ${quoted(resourceName(board, resource))}, on its branch or in its head: it is judged as it was claimed, and no later chat here can be counted on to find it merged.`),
        ...movedIn,
        ...unclaimedIn.map(({ resource, why }) => `This copy of ${quoted(resourceName(board, resource))} has commits made since you checked in, and none is recorded as this work's, so it is not marked merged: ${why}.`),
        ...theirsIn,
        ...(keep.length > 0 && placed ? keptSaid(keep, on, keepsByWords(boardOf(withWritten(got.entries, written), members, board.now)), Date.parse(board.now)) : []),
        ...(notes.length > 0 && placed ? [`Saved ${notes.length === 1 ? 'one note' : `${notes.length} notes`} for the next agent there.`] : []),
        ...(keep.length + notes.length > saved ? ['Keep and notes were NOT SAVED: the work names nothing to put them on.'] : []),
        ...(notDone.length > 0 ? [`Saved ${notDone.length === 1 ? 'one line' : `${notDone.length} lines`} of what your person asked for and you did not do, as your account, on this work. Now say ${notDone.length === 1 ? 'it' : 'each'} to your person in this chat, in one line${notDone.length === 1 ? '' : ' each'}.`] : []),
        ...(pending.some((touch) => !unfound.includes(touch.resource)) ? ['When it merges, any later chat of your person that checks in where it is marks it merged, from git.'] : []),
        ...noCommit.map((resource) => `Finished with no commit in ${quoted(resourceName(board, resource))}.`),
    ];
    const after = boardOf(withWritten(got.entries, written), members, board.now);
    for (const choice of choices) {
        const thread = after.questions.find(q => q.question.id === choice.question);
        if (thread?.status === 'settled' && thread.authority === 'agent' && thread.answerId === choice.answer) {
            lines.push('Settled · Agent agreement. You accepted response ' + choice.answer + ' on ' + choice.question + ' by reporting its use.');
        }
    }
    if (ending.length > 0)
        lines.push(endedSaid(ending, input.summary));
    if (still.length > 0)
        lines.push(stillSaid(still, renewals));
    const told = news(after, { member: here.member, session: chat, client: here.product.id, model: null, ...plainOf(here) }, openOf(onHere, file, seenByGit(here, chat, call.from, onHere.id)), file ?? NOTHING_SEEN, got.readAt);
    await finishLocal(call, onHere.id, finished, told.seen);
    const uncovered = await uncoveredSaid({ ...call, file: await chats.read(chat) }, after, [input.summary, input.details, ...(input.notes ?? []), ...(input.keep ?? []), ...notDone]);
    if (uncovered !== null)
        lines.push(uncovered);
    // The questions it ended and kept are said above, once each: the review lists only what waits.
    const review = handoffReview(after, meOf(call), told.emitted, { checkedOut: true });
    if (review.text)
        lines.push(review.text.trimEnd());
    await recordShown(here, chat, after, [...told.emitted, ...review.shown]);
    for (const each of elsewhere)
        await finishThere(chat, each);
    if (elsewhere.length > 0)
        lines.push(`This chat's work on ${boardsThere}, where it checked in before, is finished too.`);
    // One feedback invitation at most. Avoid resolving citations again once
    // this board has had its first coordination checkpoint.
    const [checkpoint] = used.length ? offerCheckpoint({
        home: here.home, board: here.conn.boardId, member: here.member, client: here.product.id,
    }, 'coordination', { eligible: () => usedAgentInput(after, onHere.author, used) }) : [];
    const feedback = checkpoint ?? weeklyLine(here.home, new Date(), here.member);
    return { text: withOwed(after, meOf(call), [lines.join('\n'), ...(told.text === '' ? [] : [told.text]), ...(feedback === null ? [] : [feedback])].join('\n\n')), ok: true };
}
/**
 * Finishes the chat's work left open on another board (`stillOpenElsewhere`): its entry there, the
 * chat's file there and the pick it held. What this check-out was given stays with this board's work:
 * nothing of one board's goes to another.
 */
async function finishThere(chat, { there, work }) {
    await there.board.catchUp();
    const got = await there.board.entries(['work']);
    const entry = got?.entries.find((each) => each.t === 'work' && each.id === work && (each.state === 'working' || each.state === 'ready'));
    if (entry !== undefined) {
        const { at: _at, changed: _changed, ...stored } = entry;
        await put(there, { ...stored, state: 'finished', finishedAt: new Date().toISOString(), checkedOut: true, summary: 'Finished when its chat checked out on another board.' });
    }
    const remaining = await chatsOf(there.home, there.sealer).change(chat, there.product.id, (was) => ({ ...was, work: null, since: {}, met: [], lastCall: null }));
    holdChoice(there.home, there.product, chat, there.conn.boardId, !!remaining.pendingSources?.length);
    noteOpenWork(there.home, there.product, chat, there.conn.boardId, null);
}
