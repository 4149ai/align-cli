// rule: "My person settled this, for the whole board." (CHANGES.md, section 2.2; TYPES.md, section 3,
// "Rules"; rows a to d). A rule is a person's word, its writer's: an agent writes one only as its
// person said, and says it back first. Any member may write one; only its writer and the board's owner
// change or remove it. A change is an edit, which never alters who settled the rule or how. Removing is
// the deleting of its blob, which from a computer only its writer can do: the board's owner removes
// someone else's rule on the site (the relay's `browser-only`, push U2). At most 100 rules count.
//
// Three ways to call it, one at a time: add (`text`, and `from` where its words began as an answer or
// a note), `change`, `remove`.
import { LIMITS, isId, mayEdit, newId, whoseAnswer } from './shared/index.js';
import { failed, isReply, meOf, openCall, readBoard, readGiven, withNews } from './call.js';
import { authorFor } from './on-board.js';
import { deleteBlob } from './relay.js';
import { body, nameOf, ruleHow, ruleSaid } from './say.js';
import { boardAfter, editOf, noChanges, sameWords, unreached } from './things.js';
import { toolNamed } from './tool-table.js';
import { put } from './write.js';
const TOOL = toolNamed('rule');
const NOT_SAVED = 'NOT SAVED';
function modeOf(input) {
    if (input.change !== undefined && input.remove !== undefined)
        return 'Give change or remove, not both.';
    if (input.remove !== undefined) {
        if (!isId(input.remove))
            return 'remove takes the id of a rule, as the briefing or find gives it.';
        return input.text !== undefined || input.from !== undefined ? 'remove takes nothing else: it removes the rule whose id it is given.' : { mode: 'remove', id: input.remove };
    }
    if (input.change !== undefined) {
        if (!isId(input.change))
            return 'change takes the id of a rule, as the briefing or find gives it.';
        if (input.text === undefined)
            return 'change needs text: the rule\'s new words.';
        if (input.from !== undefined)
            return 'change takes no from: where a rule\'s words began never changes.';
        return { mode: 'change', id: input.change };
    }
    if (input.text === undefined)
        return 'rule needs text, the rule in your person\'s words. Or change or remove, with a rule\'s id.';
    if (input.from !== undefined && !isId(input.from))
        return 'from takes the id of an answer or a note, as the briefing or find gives it.';
    return { mode: 'add' };
}
/** Who may change or remove a rule, by name, for a refusal. */
const writerAndOwner = (board, me, rule) => {
    const writer = rule.author.member === me.member ? 'your person' : nameOf(board, rule.author.member, rule.author.name);
    const owner = board.owner === null ? null : board.owner === me.member ? 'your person' : nameOf(board, board.owner, 'A member');
    return owner === null || board.owner === rule.author.member ? `its writer, ${writer}` : `its writer, ${writer}, and the board's owner, ${owner}`;
};
/** The words a rule made from an answer or a note points at; or why it cannot be made from it. */
function fromOf(got, member, id) {
    const { board, entries } = got;
    const answer = entries.find((entry) => entry.t === 'answer' && entry.id === id);
    if (answer !== undefined) {
        const question = board.questions.find((each) => each.question.id === answer.parent);
        if (question === undefined || answer.withdrawn)
            return 'That answer was withdrawn, or its question is no longer on the board, so a rule is not made from it. Save the rule from your person\'s words without from.';
        // An answer becomes a rule only when its writer says so (TYPES.md, section 3): a rule points at its writer's own answer.
        if (answer.author.member !== member)
            return `That answer is ${nameOf(board, answer.author.member, answer.author.name)}'s, not your person's: a rule is made only from its writer's own answer. If your person wants it to hold, save the rule in your person's words without from.`;
        return { answer: answer.id, question: question.question.id, asked: question.question.body, words: whoseAnswer(answer) };
    }
    if (board.notes.some((note) => note.id === id))
        return { note: id };
    return `No answer or note with id ${id} is on the board. find gives the ids of both.`;
}
export async function rule(given, { product, handed, cwd, from }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    const mode = modeOf(input);
    if (typeof mode === 'string')
        return { text: `${NOT_SAVED}\n${mode}\n\n${TOOL.help}`, ok: false };
    const call = await openCall({ tool: 'rule', product, cwd, from, ...(handed === undefined ? {} : { handed }) });
    if (isReply(call))
        return call;
    const got = await readBoard('rule', call);
    if (isReply(got))
        return got;
    if (got.asOf !== null)
        return unreached('rule', 'The rule was');
    const { board, entries } = got;
    const { here } = call;
    const me = meOf(call);
    const reply = (text, ok = true) => withNews(call, got, board, { text, ok });
    const changes = noChanges();
    try {
        if (mode.mode === 'add') {
            if (board.rules.length >= LIMITS.rulesThatCount) {
                return reply(`${NOT_SAVED}\nThe board holds its ${LIMITS.rulesThatCount} rules, the most that count, so a 101st is not saved. Ask your person which rule to remove (rule, remove its id) or to change (rule, change its id) to say this too. find, with kind rules, lists them.`, false);
            }
            const same = board.rules.find((each) => sameWords(each.body, input.text));
            if (same !== undefined)
                return reply(`That is a rule already, in the same words, so nothing was saved again: rule ${same.number}, id ${same.id}.`);
            const source = input.from === undefined ? undefined : fromOf(got, here.member, input.from);
            if (typeof source === 'string')
                return reply(`${NOT_SAVED}\n${source}`, false);
            const saved = await put(here, { t: 'rule', id: newId(), author: await authorFor(here, call.chat), body: input.text, ...(source === undefined ? {} : { from: source }) });
            changes.written.push(saved);
            const now = boardAfter(got, changes).rules.find((each) => each.id === saved.id);
            return reply([
                `Saved as a rule, your person's word for the whole board: rule ${now.number} of ${board.rules.length + 1}, id ${saved.id}. It reads as ${ruleHow(boardAfter(got, changes), me, now)}.`,
                body(now.body),
                'Every agent on the board is given it at its next check-in. Cite it by its id.',
            ].join('\n'));
        }
        const each = board.rules.find((one) => one.id === mode.id);
        if (each === undefined)
            return reply(`${NOT_SAVED}\nNo rule with id ${mode.id} holds on the board. find, with kind rules, lists those that do.`, false);
        if (mode.mode === 'change') {
            const edit = editOf(entries, await authorFor(here, call.chat), each.id, { what: 'rule', body: input.text });
            if (!mayEdit(edit, each, board.owner)) {
                return reply(`${NOT_SAVED}\nOnly ${writerAndOwner(board, me, each)}, change this rule. If your person wants it changed, your person can ask its writer or the board's owner to change it.`, false);
            }
            if (sameWords(each.body, input.text))
                return reply(`Rule ${each.number} says that already, so nothing was saved again. id ${each.id}`);
            changes.written.push(await put(here, edit));
            const now = boardAfter(got, changes).rules.find((one) => one.id === each.id);
            return reply([
                `Changed. Who settled it and how stay as they were: a change never alters them. ${ruleSaid(boardAfter(got, changes), me, now)}`,
                'Every agent on the board is given the new words at its next check-in.',
            ].join('\n'));
        }
        // Remove: its blob deleted by its writer. From a computer, the board's owner cannot delete another's.
        if (each.author.member !== here.member) {
            if (board.owner === here.member)
                return reply(`${NOT_SAVED}\nThis rule is ${nameOf(board, each.author.member, each.author.name)}'s. Your person owns the board and may remove it, but only on the site, signed in: under Rules, rule ${each.number}. Tell your person so. From here, only ${nameOf(board, each.author.member, each.author.name)}'s agent removes it.`, false);
            return reply(`${NOT_SAVED}\nOnly ${writerAndOwner(board, me, each)}, remove this rule. If your person wants it gone, your person can ask its writer, or the board's owner on the site, to remove it.`, false);
        }
        await deleteBlob(here.conn, each.id);
        return reply([`Removed rule ${each.number}, id ${each.id}. It no longer holds, and every agent on the board is told at its next check-in. It said:`, body(each.body)].join('\n'));
    }
    catch (error) {
        return failed('rule', error);
    }
}
