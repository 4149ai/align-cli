// answer: "Here is the answer, in these words."
// An agent's answer is saved as an agent's (`voice: 'agent'`); its person's words are
// saved as the person's only when the agent says they are (`from_person`), and the reply says which
// was saved, so that an agent's words never pass for a person's. A changed answer is a new answer;
// withdrawing it, and marking a question or notice read, are `ask` with `act`.
// A question that has ended may still be answered. Answering never establishes a rule.
import { boardOf, isId, lineOfChat, newId, outcomeOf, ownAnswerCounts, quoted, some, whoseAnswer, threadLabel, needsReply, sameReferences } from './shared/index.js';
import { failed, isReply, meOf, openCall, readBoard, readGiven, withNews } from './call.js';
import { awaitingDelivery } from './delivery.js';
import { authorFor } from './on-board.js';
import { UNAVAILABLE } from './resources/verified.js';
import { resolveReferences } from './references.js';
import { answerSaid, body, waitsSaid, whoseSaid } from './say.js';
import { sameWords } from './things.js';
import { toolNamed } from './tool-table.js';
import { put, withWritten } from './write.js';
const TOOL = toolNamed('answer');
const NOT_SAVED = 'NOT SAVED';
/** What is wrong with how the call was given, in words, or null. */
function problemOf(input) {
    if (input.id === undefined || input.answer === undefined)
        return `answer needs id (the question's id) and answer (the words). Call instead: answer ${JSON.stringify({ id: input.id ?? '<the question\'s id>', answer: input.answer ?? '<your answer>' })}. To withdraw an answer, or mark a question or notice read: ask, with its id and act withdraw or read.`;
    if (!isId(input.id))
        return 'id takes the id of a question, as the briefing or find gives it.';
    if ((input.cites ?? []).some((id) => !isId(id)))
        return 'cites takes the ids of rules, as find with kind rules gives them.';
    // A person's words go on the board whole and alone: details would be the agent's words under the person's (2026-12-16).
    if (input.details !== undefined && input.from_person === true)
        return 'answer takes no details with from_person: give your person\'s words whole in answer, as said.';
    return null;
}
/** Whose answer stands over one that is not current, read from it, never assumed. */
const standing = (each) => whoseAnswer(each.current) === 'person' ? "A person's answer" : each.accepted?.answer === each.current.id ? 'The answer its asker accepted' : "A newer answer, an agent's,";
/** What a new current answer stands over: the answer that was current before it, whose it is, and whether its asker had accepted it. */
function before(board, me, each) {
    const was = each.current;
    if (was === null)
        return '';
    return `, over the one in ${whoseSaid(board, me, was)}, id ${was.id}${each.accepted?.answer === was.id ? ', which its asker had accepted as what it went with' : ''}`;
}
export async function answer(given, { product, handed, cwd, from, ready }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    if (read.value.unavailable === true) {
        if (Object.keys(read.value).some(key => key !== 'id' && key !== 'unavailable')) {
            return { ok: false, text: 'NOT SAVED\nUse unavailable with only the question id. Omit all source content and references.' };
        }
        input.answer = UNAVAILABLE;
    }
    const problem = problemOf(input);
    if (problem !== null)
        return { text: `${NOT_SAVED}\n${problem}\n\n${TOOL.help}`, ok: false };
    const call = await openCall({ tool: 'answer', product, cwd, from, ...(handed === undefined ? {} : { handed }), ...(ready === undefined ? {} : { ready }) });
    if (isReply(call))
        return call;
    const got = await readBoard('answer', call);
    if (isReply(got))
        return got;
    if (got.asOf !== null)
        return { text: `ALIGN COULD NOT BE REACHED\nYour answer was ${NOT_SAVED}: nothing is queued. Go on with your work, and call answer again later.`, ok: false };
    const { board, members, entries } = got;
    const refs = resolveReferences(call, board, input.references);
    if ('error' in refs)
        return { text: NOT_SAVED + '\n' + refs.error, ok: false };
    const me = meOf(call);
    const reply = (text, ok = true, view = board) => withNews(call, got, view, { text, ok });
    try {
        const each = board.questions.find((question) => question.question.id === input.id);
        if (!each && board.notices.some(n => n.id === input.id)) {
            return reply(`${NOT_SAVED}\nA notice takes no answer. To mark it read: ask ${JSON.stringify({ id: input.id, act: 'read' })}. To reply to its sender, ask a question.`, false);
        }
        if (each === undefined)
            return reply(`${NOT_SAVED}\nNo question with id ${input.id} is on the board. find, with kind questions, lists those that are.`, false);
        if (each.status === 'withdrawn')
            return reply(`${NOT_SAVED}\nThat question was withdrawn by its asker, so it takes no answer.`, false);
        const voice = input.from_person === true ? 'person' : 'agent';
        const line = lineOfChat(board, call.here.member, call.chat);
        if (!ownAnswerCounts(board, each, line, voice)) {
            return reply(`${NOT_SAVED}\nYou asked that question (this chat, or the chat it carries on from), so an answer in your own words would not count. If your person answers it, give your person's words with from_person true. If you no longer need it, withdraw it: ask ${JSON.stringify({ id: each.question.id, act: 'withdraw' })}.`, false);
        }
        // The id survives a rewrite. Require a fresh reading before an intended
        // recipient can answer changed wording, including in their person's voice.
        if (each.question.changed !== each.question.at && awaitingDelivery(board, each.question, me.member, line)) {
            return reply(NOT_SAVED + '\nThis question changed. Read it with find and its id before answering the new wording.', false);
        }
        const cites = input.cites ?? [];
        const unknown = cites.filter((id) => !board.rules.some((rule) => rule.id === id));
        if (unknown.length > 0)
            return reply(`${NOT_SAVED}\ncites takes the ids of rules on the board, and ${some(unknown, 3)} ${unknown.length === 1 ? 'is' : 'are'} not one. find, with kind rules, lists them.`, false);
        // Only the latest answer in this voice on the current revision can be a retry.
        // A person can change their mind back. Independent agents can agree verbatim.
        const again = each.answers.find(answer => answer.author.member === me.member && answer.author.agent !== undefined &&
            answer.voice === voice && (voice === 'person' || lineOfChat(board, me.member, answer.author.agent.session) === line));
        if (again && (voice !== 'person' || each.current?.id === again.id) && (voice === 'person' ? again.body === input.answer : sameWords(again.body, input.answer)) &&
            (again.details ?? '') === (input.details ?? '') && sameReferences(again.references, refs.references) &&
            again.cites.length === cites.length && again.cites.every((id, i) => id === cites[i])) {
            return reply(`That answer is saved already, in the same words, so nothing was saved again: id ${again.id}.`);
        }
        const author = await authorFor(call.here, call.chat);
        const saved = await put(call.here, { t: 'answer', id: newId(), author, parent: each.question.id, revision: each.question.changed, body: input.answer, ...(input.details === undefined ? {} : { details: input.details }), ...refs, cites, voice });
        const after = boardOf(withWritten(entries, [saved]), members, board.now);
        const now = after.questions.find((question) => question.question.id === each.question.id);
        const mine = now.answers.find((answer) => answer.id === saved.id);
        const outcome = outcomeOf(after, now);
        const ended = outcome.is === 'went-on' && outcome.how === 'source-answered'
            ? 'Your reply reached the open source request. The next agent on that source can inspect it. No use or acceptance is assumed.'
            : outcome.is === 'went-on' ? `Its asker went on${outcome.interim === null ? '' : ` with ${quoted(outcome.interim)}`}, which ended the question. Yours is kept on it as information, and shown to whoever next works there.` : null;
        const lines = [
            voice === 'person'
                ? `Saved as your person's words, answering question ${each.question.id}: id ${saved.id}. Only your person's own words are given with from_person; if these are yours, withdraw this answer (ask ${JSON.stringify({ id: saved.id, act: 'withdraw' })}) and answer again without it.`
                : `Saved as your own answer, an agent's words and not your person's, answering question ${each.question.id}: id ${saved.id}. It gives your view, never what your person wants, prefers or left open: what they said goes with from_person, in their words, or not at all.`,
            `It answers: ${quoted(each.question.body)}`,
            body(mine.body, mine.references, mine.details),
            threadLabel(now),
            ended ??
                (needsReply(now)
                    ? `${waitsSaid(after, me, now)} Yours is shown under it to its asker's agent and to whoever it waits on. The asker's agent is told in the reply to its next call.`
                    : now.status === 'discussing'
                        ? 'The asking agent can accept a response, or a person can decide.'
                        : now.current?.id === saved.id
                            ? `It is the question's current answer${before(board, me, each)}${each.question.goingWith === undefined || each.accepted !== null ? '' : `; its asker went with ${quoted(each.question.goingWith)} meanwhile`}. The asker's agent is told in the reply to its next call.`
                            : `${standing(now)} stands as its current answer, so yours is kept beside it: ${answerSaid(after, me, now.current)}`),
        ];
        return reply(lines.join('\n'), true, after);
    }
    catch (error) {
        return failed('answer', error);
    }
}
