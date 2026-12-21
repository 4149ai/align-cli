// rule: "My person settled this, for the whole board."
// Any board member’s agent may add, change or remove rules on their person’s explicit instructions.
// At most 100 rules count.
//
// Add with text, change by id and text, or remove by id. A narrow rule says what it bears on (bears_on, through
// `named`): shown whole for work there and counted elsewhere. Left out, on an add or a change, it bears
// on all the work. Either way its authority is the whole board's.
import { LIMITS, isId, named, newId, quoted, some } from './shared/index.js';
import { failed, isReply, meOf, openCall, readBoard, readGiven, withNews } from './call.js';
import { authorFor } from './on-board.js';
import { deleteBlob } from './relay.js';
import { body, ruleHow, ruleSaid } from './say.js';
import { boardAfter, editOf, noChanges, unreached } from './things.js';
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
        return input.text !== undefined || input.bears_on !== undefined ? 'remove takes nothing else: it removes the rule whose id it is given.' : { mode: 'remove', id: input.remove };
    }
    if (input.change !== undefined) {
        if (!isId(input.change))
            return 'change takes the id of a rule, as the briefing or find gives it.';
        if (input.text === undefined)
            return 'change needs text: the rule\'s new words.';
        return { mode: 'change', id: input.change };
    }
    if (input.text === undefined)
        return "Give text in your person's words to add a rule, or a rule id to change or remove.";
    return { mode: 'add' };
}
/** The ids `bears_on` names, or why one names nothing on the board. */
function bearsOnOf(board, names) {
    if (names === undefined)
        return undefined;
    const ids = [];
    for (const name of names) {
        const found = named(board, name);
        if (found === null)
            return { why: `Nothing on the board is called ${quoted(name)}. find, with kind resources, lists the resources and their places.` };
        if ('unclear' in found)
            return { why: `${quoted(name)} could be ${some(found.unclear.map((each) => `${each.what} ${quoted(each.title)}, id ${each.id}`), 4)}. Name it by id.` };
        const id = found.place ?? found.resource;
        if (!ids.includes(id))
            ids.push(id);
    }
    return ids;
}
/** What a rule bears on, in words: all the work, or its places and resources by name. */
const bearsSaid = (board, bearsOn) => bearsOn === undefined ? 'all the work'
    : some(bearsOn.map((id) => quoted(board.places.find((each) => each.id === id)?.name ?? board.resources.find((each) => each.id === id)?.title ?? 'something no longer on the board')), 5);
const sameIds = (a, b) => (a === undefined) === (b === undefined) && (a ?? []).length === (b ?? []).length && (a ?? []).every((id) => (b ?? []).includes(id));
export async function rule(given, { product, handed, cwd, from, ready }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    const mode = modeOf(input);
    if (typeof mode === 'string')
        return { text: `${NOT_SAVED}\n${mode}\n\n${TOOL.help}`, ok: false };
    const call = await openCall({ tool: 'rule', product, cwd, from, ...(handed === undefined ? {} : { handed }), ...(ready === undefined ? {} : { ready }) });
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
    const bears = bearsOnOf(board, input.bears_on);
    if (bears !== undefined && 'why' in bears)
        return reply(`${NOT_SAVED}\n${bears.why}`, false);
    try {
        if (mode.mode === 'add') {
            const words = input.text;
            const same = board.rules.find((each) => each.body === words);
            if (same !== undefined)
                return reply(`That is a rule already, in the same words, so nothing was saved again: rule ${same.number}, id ${same.id}. It bears on ${bearsSaid(board, same.bearsOn)}.${sameIds(same.bearsOn, bears) ? '' : ` To have it bear on ${bearsSaid(board, bears)}: rule ${JSON.stringify({ change: same.id, text: same.body, ...(bears === undefined ? {} : { bears_on: input.bears_on }) })}`}`);
            if (board.rules.length >= LIMITS.rulesThatCount) {
                return reply(`${NOT_SAVED}\nThe board holds its ${LIMITS.rulesThatCount} rules, the most that count, so a 101st is not saved. Ask your person which rule to remove (rule, remove its id) or to change (rule, change its id) to say this too. find, with kind rules, lists them.`, false);
            }
            const saved = await put(here, { t: 'rule', id: newId(), author: await authorFor(here, call.chat), body: words, ...(bears === undefined ? {} : { bearsOn: bears }) });
            changes.written.push(saved);
            const now = boardAfter(got, changes).rules.find((each) => each.id === saved.id);
            return reply([
                `Saved as a rule, your person's word for the whole board: rule ${now.number} of ${board.rules.length + 1}, id ${saved.id}. It reads as ${ruleHow(boardAfter(got, changes), me, now)}. It bears on ${bearsSaid(board, bears)}${bears === undefined ? '' : ': shown whole for work there, and counted elsewhere'}.`,
                body(now.body),
                'Every agent on the board is given it at its next check-in. Cite it by its id.',
            ].join('\n'));
        }
        const each = board.rules.find((one) => one.id === mode.id);
        if (each === undefined)
            return reply(`${NOT_SAVED}\nNo rule with id ${mode.id} holds on the board. find, with kind rules, lists those that do.`, false);
        if (mode.mode === 'change') {
            const edit = editOf(entries, await authorFor(here, call.chat), each.id, { what: 'rule', body: input.text, ...(bears === undefined ? {} : { bearsOn: bears }) });
            if (each.body === input.text && sameIds(each.bearsOn, bears))
                return reply(`Rule ${each.number} says that already, and bears on ${bearsSaid(board, bears)}, so nothing was saved again. id ${each.id}`);
            changes.written.push(await put(here, edit));
            const now = boardAfter(got, changes).rules.find((one) => one.id === each.id);
            return reply([
                `Changed. Who settled it and how stay as they were: a change never alters them. ${ruleSaid(boardAfter(got, changes), me, now)}`,
                `It bears on ${bearsSaid(board, now.bearsOn)} now; before, on ${bearsSaid(board, each.bearsOn)}.`,
                'Every agent on the board is given the new words at its next check-in.',
            ].join('\n'));
        }
        await deleteBlob(here.conn, each.id);
        // The chat that removed it is never told of its own removal: the rules it holds no longer name it.
        await call.chats.change(call.chat, here.product.id, (was) => ({ ...was, rulesShown: was.rulesShown.filter((shown) => shown.id !== each.id) }));
        return reply([`Removed rule ${each.number}, id ${each.id}. It no longer holds, and every agent on the board is told at its next check-in. It said:`, body(each.body)].join('\n'));
    }
    catch (error) {
        return failed('rule', error);
    }
}
