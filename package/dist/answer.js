// answer: "Here is the answer, in these words." (CHANGES.md, section 2.2; TYPES.md, section 3,
// "Whose words"). An agent's answer is saved as an agent's (`voice: 'agent'`); its person's words are
// saved as the person's only when the agent says they are (`from_person`), and the reply says which
// was saved, so that an agent's words never pass for a person's. A changed answer is a new answer;
// withdrawing is the one rewrite. With `rule`, a person's answer becomes a rule too, on its writer's
// say: the rule's words are given apart from the answer's, as they stand without the question, and the
// rule points back at the answer (TYPES.md, section 3, "Rules").
import { LIMITS, boardOf, isId, lineOfChat, newId, oneLine, ownAnswerCounts, quoted, some, whoseAnswer, threadLabel, needsReply, sameReferences } from './shared/index.js';
import { failed, isReply, meOf, openCall, readBoard, readGiven, withNews } from './call.js';
import { awaitingDelivery } from './delivery.js';
import { authorFor } from './on-board.js';
import { resolveReferences } from './references.js';
import { answerSaid, body, ruleSaid, waitsSaid, whoseSaid } from './say.js';
import { sameWords } from './things.js';
import { Refused, Unreachable, WontSend } from './relay.js';
import { toolNamed } from './tool-table.js';
import { put, withWritten } from './write.js';
const TOOL = toolNamed('answer');
const NOT_SAVED = 'NOT SAVED';
/** What is wrong with how the call was given, in words, or null. */
function problemOf(input) {
    if (input.withdraw !== undefined) {
        if (!isId(input.withdraw))
            return 'withdraw takes the id of an answer of yours, as the reply that saved it or find gives it.';
        return input.references !== undefined || input.question !== undefined || input.answer !== undefined || input.details !== undefined || input.from_person !== undefined || input.cites !== undefined || input.rule !== undefined
            ? 'withdraw takes nothing else: it takes back the answer whose id it is given.' : null;
    }
    if (input.question === undefined || input.answer === undefined)
        return 'answer needs question (its id) and answer (the words). Or withdraw, with the id of an answer of yours.';
    if (!isId(input.question))
        return 'question takes the id of a question, as the briefing or find gives it.';
    if ((input.cites ?? []).some((id) => !isId(id)))
        return 'cites takes the ids of rules, as find with kind rules gives them.';
    // A person's words go on the board whole and alone: details would be the agent's words under the person's (2026-12-16).
    if (input.details !== undefined && input.from_person === true)
        return 'answer takes no details with from_person: give your person\'s words whole in answer, as said.';
    if (input.rule !== undefined && input.from_person !== true) {
        return 'answer takes rule only with from_person true, for your person\'s own answer. To make a rule from an answer in your own words, your person says so first: then save your answer, and call rule with the rule\'s words and from that answer\'s id. The rule says it began as an agent\'s answer, in the agent\'s own words.';
    }
    return null;
}
/** Every answer on the board, withdrawn ones too, with its question. */
function answerNamed(board, entries, id) {
    const answer = entries.find((entry) => entry.t === 'answer' && entry.id === id);
    const question = answer === undefined ? undefined : board.questions.find((each) => each.question.id === answer.parent);
    return answer === undefined || question === undefined ? null : { answer, question };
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
export async function answer(given, { product, handed, cwd, from }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    const problem = problemOf(input);
    if (problem !== null)
        return { text: `${NOT_SAVED}\n${problem}\n\n${TOOL.help}`, ok: false };
    const call = await openCall({ tool: 'answer', product, cwd, from, ...(handed === undefined ? {} : { handed }) });
    if (isReply(call))
        return call;
    const got = await readBoard('answer', call);
    if (isReply(got))
        return got;
    if (got.asOf !== null)
        return { text: `ALIGN COULD NOT BE REACHED\nYour answer was ${NOT_SAVED}: nothing is queued. Go on with your work, and call answer again later.`, ok: false };
    const { board, members, entries } = got;
    const refs = resolveReferences(call.here.at.root, input.references);
    if ('error' in refs)
        return { text: NOT_SAVED + '\n' + refs.error, ok: false };
    const me = meOf(call);
    const reply = (text, ok = true, view = board) => withNews(call, got, view, { text, ok });
    try {
        if (input.withdraw !== undefined) {
            const found = answerNamed(board, entries, input.withdraw);
            if (found === null)
                return reply(`${NOT_SAVED}\nNo answer with id ${input.withdraw} is on the board.`, false);
            if (found.answer.author.member !== call.here.member)
                return reply(`${NOT_SAVED}\nThat answer is not your person's: only whoever wrote it takes it back.`, false);
            if (found.answer.withdrawn)
                return reply('That answer was withdrawn already, so nothing was saved again.');
            const { at: _at, changed: _changed, ...stored } = found.answer;
            const saved = await put(call.here, { ...stored, withdrawn: true });
            const after = boardOf(withWritten(entries, [saved]), members, board.now);
            const now = after.questions.find((each) => each.question.id === found.question.question.id);
            return reply([
                `Withdrew answer ${found.answer.id}.`,
                now.current === null ? 'The question has no answer now, so it waits again.'
                    : `${threadLabel(now)}. ${now.status === 'settled' ? 'The decision' : 'The latest suggestion'} is in ${whoseSaid(after, me, now.current)}, id ${now.current.id}.${needsReply(now) ? ` ${waitsSaid(after, me, now)}` : ''}`,
            ].join(' '), true, after);
        }
        const each = board.questions.find((question) => question.question.id === input.question);
        if (!each && board.notices.some(n => n.id === input.question)) {
            return reply('A notice takes no answer. Use ask with acknowledge and its id to confirm receipt.', false);
        }
        if (each === undefined)
            return reply(`${NOT_SAVED}\nNo question with id ${input.question} is on the board. find, with kind questions, lists those that are.`, false);
        if (each.status === 'withdrawn')
            return reply(`${NOT_SAVED}\nThat question was withdrawn by its asker, so it takes no answer.`, false);
        const voice = input.from_person === true ? 'person' : 'agent';
        const line = lineOfChat(board, call.here.member, call.chat);
        if (!ownAnswerCounts(board, each, line, voice)) {
            return reply(`${NOT_SAVED}\nYou asked that question (this chat, or the chat it carries on from), so an answer in your own words would not count. If your person answers it, give your person's words with from_person true. If you no longer need it, withdraw it (ask, withdraw ${each.question.id}).`, false);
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
        // Two selected agents may legitimately report the same result under one account.
        const again = each.answers.find((answer) => answer.author.member === call.here.member && answer.author.agent !== undefined &&
            (each.question.asked.to !== 'selected' || lineOfChat(board, answer.author.member, answer.author.agent.session) === line) && answer.voice === voice && sameWords(answer.body, input.answer) && (answer.details ?? '') === (input.details ?? '') && sameReferences(answer.references, refs.references));
        if (again !== undefined && input.rule === undefined)
            return reply(`That answer is saved already, in the same words, so nothing was saved again: id ${again.id}.`);
        // A rule with it: the board's rules are full, or the rule is there in these words, before anything is written.
        if (input.rule !== undefined && board.rules.length >= LIMITS.rulesThatCount) {
            return reply(`${NOT_SAVED}\nNeither the answer nor the rule was saved: the board holds its ${LIMITS.rulesThatCount} rules, the most that count. Ask your person which rule to remove or change (rule, with its id), or answer without rule.`, false);
        }
        const sameRule = input.rule === undefined ? undefined : board.rules.find((rule) => sameWords(rule.body, input.rule));
        if (again !== undefined && sameRule !== undefined)
            return reply(`That answer is saved already, id ${again.id}, and rule ${sameRule.number} says that already, id ${sameRule.id}, so nothing was saved again.`);
        const author = await authorFor(call.here, call.chat);
        const saved = again ?? await put(call.here, { t: 'answer', id: newId(), author, parent: each.question.id, revision: each.question.changed, body: input.answer, ...(input.details === undefined ? {} : { details: input.details }), ...refs, cites, voice });
        // The answer is saved first; a rule that then fails is said plainly, with how to make it from that answer.
        let ruleFailed = null;
        let madeRule = null;
        if (input.rule !== undefined && sameRule === undefined) {
            try {
                madeRule = await put(call.here, { t: 'rule', id: newId(), author, body: input.rule, from: { answer: saved.id, question: each.question.id, asked: each.question.body, words: 'person' } });
            }
            catch (error) {
                if (!(error instanceof Unreachable || error instanceof Refused || error instanceof WontSend))
                    throw error;
                ruleFailed = error instanceof Unreachable ? 'Align could not be reached' : oneLine(error.message).replace(/\.$/, '');
            }
        }
        const after = boardOf(withWritten(entries, [saved, ...(madeRule === null ? [] : [madeRule])]), members, board.now);
        const now = after.questions.find((question) => question.question.id === each.question.id);
        const mine = now.answers.find((answer) => answer.id === saved.id);
        const lines = [
            voice === 'person'
                ? `Saved as your person's words, answering question ${each.question.id}: id ${saved.id}. Only your person's own words are given with from_person; if these are yours, withdraw this answer (answer, withdraw ${saved.id}) and answer again without it.`
                : `Saved as your own answer, an agent's words and not your person's, answering question ${each.question.id}: id ${saved.id}.`,
            `It answers: ${quoted(each.question.body)}`,
            body(mine.body, mine.references, mine.details),
            threadLabel(now),
            needsReply(now)
                ? `${waitsSaid(after, me, now)} Yours is shown under it to its asker's agent and to whoever it waits on. The asker's agent is told in the reply to its next call.`
                : now.status === 'discussing'
                    ? 'The asking agent can accept a response, or a person can decide.'
                    : now.current?.id === saved.id
                        ? `It is the question's current answer${before(board, me, each)}${each.question.goingWith === undefined || each.accepted !== null ? '' : `; its asker went with ${quoted(each.question.goingWith)} meanwhile`}. The asker's agent is told in the reply to its next call.`
                        : `${standing(now)} stands as its current answer, so yours is kept beside it: ${answerSaid(after, me, now.current)}`,
        ];
        if (again !== undefined)
            lines.splice(0, lines.length, `That answer is saved already, in the same words, so it was not saved again: id ${again.id}.`);
        if (sameRule !== undefined)
            lines.push(`Rule ${sameRule.number} says that already, so no rule was saved again. id ${sameRule.id}`);
        if (ruleFailed !== null) {
            lines.push(`The rule was ${NOT_SAVED} (${ruleFailed}); the answer above is saved. To make the rule from it, call answer again the same way, or call rule with text ${quoted(input.rule)} and from ${saved.id}.`);
        }
        if (madeRule !== null) {
            const made = madeRule;
            const rule = after.rules.find((one) => one.id === made.id);
            lines.push(`And saved as a rule, your person's word for the whole board, which every agent is given at its next check-in. ${ruleSaid(after, me, rule)}`);
        }
        return reply(lines.join('\n'), ruleFailed === null, after);
    }
    catch (error) {
        return failed('answer', error);
    }
}
