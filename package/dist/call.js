// What every tool call does before its own work: read what it was given
// against the tool table, find where it stands and which chat it is, and read the board. A tool's
// own file then makes its entries and says its reply.
import { plainOf } from './say.js';
import { seenByGit } from './git-facts.js';
import { newerLine } from './notices.js';
import { recordShown } from './delivery.js';
import { checkHeadline, LIMITS, RELAY_KINDS, boardOf } from './shared/index.js';
import { NOTHING_SEEN, news, seenAfter, owedLine, openOf } from './briefing.js';
import { cleanUp } from './clean-up.js';
import { afterRefusal, hereFor, hereOnBoard, homeOf, isHere } from './context.js';
import { chatOf, chatsOf, noteOpenWork, openWorkBoards, pickingChat, rememberChatRepo } from './chat.js';
import { Refused, Unreachable, WontSend } from './relay.js';
import { Busy } from './home.js';
import { takeOverPlain } from './on-board.js';
import { unknownSaid } from './tool-table.js';
import { notHereReply, notLinkedYet, refusedReply } from './replies.js';
/** Why a shell naming no chat in a process two named chats share did not write, or only read. */
const sharedSaid = (product, tool, read) => `Two ${product.name} chats share this process, so Align cannot tell which one ran this command, and align ${tool.replaceAll('_', '-')} ${read ? 'read the board as neither and ' : ''}wrote nothing: use the align tools here rather than the shell.`;
/**
 * What a call was given, checked against its tool's table: each value of the kind and size the table
 * says. A problem is said in words; where options are of the wrong kind, every one is said, with the
 * agent's own call handed back: what it gave right as given, and each wrong option a marked blank
 * (`blankOf`), never words of Align's.
 */
export function readGiven(tool, given) {
    const out = {};
    const said = [];
    const fixed = {};
    const wrong = (error, param, right = blankOf(param)) => {
        said.push(error);
        fixed[param.name] = right;
    };
    for (const name of Object.keys(given)) {
        if (given[name] === undefined || tool.params.some((param) => param.name === name))
            continue;
        return { ok: false, error: unknownSaid(tool, name) };
    }
    for (const param of tool.params) {
        const value = given[param.name];
        if (value === undefined || value === null) {
            if (tool.required.includes(param.name))
                return { ok: false, error: `${tool.name} needs ${param.name}.` };
            continue;
        }
        if (param.kind === 'text') {
            if (typeof value !== 'string' || value.trim() === '') {
                wrong(`${param.name} must be some text.`, param);
                continue;
            }
            const whole = param.whole !== undefined && given[param.whole] === true; // a person's own words, not held to one line
            if (param.name === 'headline' && checkHeadline(value))
                return { ok: false, error: `Give headline as one plain line of at most ${LIMITS.line} characters, or omit it.` };
            if (param.line !== undefined && !whole && (value.trim().length > param.line || /[\r\n]/.test(value.trim()))) {
                return { ok: false, error: `${param.name} is ${value.trim().length > param.line ? `${value.trim().length} characters` : 'more than one line'}: give one plain line of at most ${param.line} characters, for a person who has not seen the code, and put the rest in details.` };
            }
            if (param.most !== undefined && value.length > param.most)
                return { ok: false, error: `${param.name} must be at most ${param.most} characters.` };
            out[param.name] = value.trim();
        }
        else if (param.kind === 'texts') {
            const list = typeof value === 'string' ? [value] : value;
            if (!Array.isArray(list) || !list.every((each) => typeof each === 'string')) {
                wrong(`${param.name} must be a list of texts.`, param);
                continue;
            }
            const kept = list.map((each) => each.trim()).filter((each) => each !== '');
            if (param.most !== undefined && kept.length > param.most)
                return { ok: false, error: `${param.name} takes at most ${param.most}.` };
            if (param.each !== undefined && kept.some((each) => each.length > param.each))
                return { ok: false, error: `Each of ${param.name} must be at most ${param.each} characters.` };
            if (tool.required.includes(param.name) && kept.length === 0)
                return { ok: false, error: `${tool.name} needs at least one of ${param.name}.` };
            out[param.name] = kept;
        }
        else if (param.kind === 'yes') {
            if (typeof value !== 'boolean')
                wrong(`${param.name} must be true or false.`, param);
            else
                out[param.name] = value;
        }
        else if (param.kind === 'objects') {
            // Each object given wrong is said and marked; each given right stays as given. Too many: the first ones
            // are kept; too few: the rest are marked.
            const list = Array.isArray(value) ? value : [value];
            const problems = [];
            const back = [];
            const kept = [];
            for (const [i, each] of list.slice(0, param.most).entries()) {
                const read = readObject(param, each);
                if (typeof read === 'string')
                    problems.push(`${param.name}, the ${ordinal(i + 1)}: ${read}`);
                else
                    kept.push(read);
                back.push(typeof read === 'string' ? objectBack(param, each) : each);
            }
            if (param.most !== undefined && list.length > param.most)
                problems.unshift(`${param.name} takes at most ${param.most}, so the first ${param.most} are kept.`);
            if (param.least !== undefined && back.length < param.least) {
                problems.push(`${param.name} takes ${param.least}${param.most === param.least ? '' : ' or more'}.`);
                while (back.length < param.least)
                    back.push(blankOf(param, 'one'));
            }
            if (problems.length > 0)
                wrong(problems.join(' '), param, back);
            else
                out[param.name] = kept;
        }
        else {
            if (typeof value !== 'string' || !param.values.includes(value))
                wrong(`${param.name} must be one of ${param.values.join(', ')}.`, param);
            else
                out[param.name] = value;
        }
    }
    if (said.length === 0)
        return { ok: true, value: out };
    // A malformed sibling field must never echo a private invite or readable feedback.
    const retry = { ...given, ...fixed };
    if (tool.name === 'boards' && retry.join !== undefined)
        retry.join = '<board id or private invite>';
    if (tool.name === 'feedback' && retry.text !== undefined)
        retry.text = '<feedback>';
    const back = JSON.stringify(retry);
    return { ok: false, error: `${said.join(' ')} ${back.includes('"<') ? 'Again, with each <…> filled in' : 'Again'}: ${tool.name} ${back}` };
}
/** A marked blank for an option given wrong, of its kind: never an example's words. `one`: a single object of a list. */
function blankOf(param, one) {
    switch (param.kind) {
        case 'one-of': return `<one of ${param.values.join(', ')}>`;
        case 'objects': {
            const object = Object.fromEntries(param.fields.filter((field) => field.needed).map((field) => [field.name, fieldBlank(field)]));
            return one === 'one' ? object : Array.from({ length: param.least ?? 1 }, () => object);
        }
        default: return fieldBlank(param);
    }
}
/** A marked blank for one value of a kind: text, a list of texts, or true or false. */
const fieldBlank = (field) => field.kind === 'yes' ? '<true or false>' : field.kind === 'texts' ? [`<the ${field.name}, as text>`] : `<the ${field.name}, as text>`;
const ordinal = (n) => (['first', 'second', 'third', 'fourth', 'fifth'][n - 1] ?? `${n}th`);
/** One object of a list a tool takes: given as an object to the server, as JSON in the shell. Its fields checked by the table; a problem in words. */
function readObject(param, given) {
    const value = objectOf(param, given);
    if (typeof value === 'string')
        return value;
    for (const name of Object.keys(value)) {
        if (value[name] === undefined || value[name] === null || param.fields.some((each) => each.name === name))
            continue;
        const meant = param.fields.find((each) => each.aka === name);
        return meant === undefined ? `takes no ${name}: only ${param.fields.map((each) => each.name).join(', ')}.` : `takes no ${name}: here it is ${meant.name}.`;
    }
    const out = {};
    for (const each of param.fields) {
        const got = value[each.name];
        if (got === undefined || got === null) {
            if (each.needed)
                return `needs ${each.name}.`;
            continue;
        }
        const read = fieldOf(each, got);
        if (typeof read === 'string')
            return read;
        out[each.name] = read.value;
    }
    return out;
}
/** The object given, parsed where the shell gave JSON; a problem in words where it is not one. */
function objectOf(param, given) {
    let value = given;
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        }
        catch {
            return `must be a JSON object, such as {${param.fields.filter((each) => each.needed).map((each) => `"${each.name}": …`).join(', ')}}.`;
        }
    }
    return typeof value !== 'object' || value === null || Array.isArray(value) ? 'must be an object.' : value;
}
/** One field's value, checked by the table; a problem in words. */
function fieldOf(each, got) {
    if (each.kind === 'text') {
        if (typeof got !== 'string' || got.trim() === '')
            return `${each.name} must be some text.`;
        if (each.most !== undefined && got.trim().length > each.most)
            return `${each.name} must be at most ${each.most} characters.`;
        return { value: got.trim() };
    }
    if (each.kind === 'texts') {
        const list = typeof got === 'string' ? [got] : got;
        if (!Array.isArray(list) || !list.every((one) => typeof one === 'string'))
            return `${each.name} must be a list of texts.`;
        const kept = list.map((one) => one.trim()).filter((one) => one !== '');
        if (each.most !== undefined && kept.length > each.most)
            return `${each.name} takes at most ${each.most}.`;
        if (each.each !== undefined && kept.some((one) => one.length > each.each))
            return `each of ${each.name} must be at most ${each.each} characters.`;
        if (each.needed && kept.length === 0)
            return `needs at least one of ${each.name}.`;
        return { value: kept };
    }
    return typeof got !== 'boolean' ? `${each.name} must be true or false.` : { value: got };
}
/**
 * An object given wrong, handed back: each field given right as given, one given by another name
 * (`aka`) under its own, each given wrong or needed and missing a marked blank, and one the table does
 * not know left out. Where no object can be read, the needed fields to fill in.
 */
function objectBack(param, given) {
    const value = objectOf(param, given);
    const blanks = blankOf(param, 'one');
    if (typeof value === 'string')
        return blanks;
    const back = {};
    for (const [name, got] of Object.entries(value)) {
        const each = param.fields.find((one) => one.name === name) ?? param.fields.find((one) => one.aka === name);
        if (each === undefined || got === undefined || got === null)
            continue;
        back[each.name] = typeof fieldOf(each, got) === 'string' ? fieldBlank(each) : got;
    }
    for (const [name, blank] of Object.entries(blanks))
        if (!(name in back))
            back[name] = blank;
    return back;
}
/** Where a tool call stands, and which chat it is; or the reply that says why it cannot go on. */
/** `reads`: the call only reads (find, map with no change, check_out's preview), so a shell in a process two chats share may make it, as neither. */
export async function openCall({ tool, product, handed, cwd, from, ready, reads = tool === 'find' }) {
    const home = homeOf();
    const given = ready?.folder === cwd ? ready : undefined;
    let here;
    try {
        here = given?.here ?? await hereFor({ home, folder: cwd, product, chat: pickingChat(home, product, handed ?? {}) });
    }
    catch (error) {
        return failed(tool, error);
    }
    if (!isHere(here))
        return notLinkedYet(notHereReply(tool, here), tool, home, cwd, product.id);
    const { chat, from: source } = given?.chat ?? chatOf({ home, product, ...(handed === undefined ? {} : { handed }) });
    if (source === 'missing') {
        return {
            text: [
                'NOT SAVED',
                `Align could not tell which ${product.name} chat this is: ${product.name} runs several chats in one process and did not say which one made this call, so ${tool} did nothing rather than write it as another chat's.`,
                `Run it in a shell instead, where the chat's own id is in its environment: align ${tool.replace('_', '-')}.`,
            ].join('\n'),
            ok: false,
        };
    }
    if (source === 'shared' && !reads)
        return { text: ['NOT SAVED', sharedSaid(product, tool, false)].join('\n'), ok: false };
    if (source === 'shared')
        return { here, chat: '', chats: chatsOf(home, here.sealer), file: null, cwd, from, source, once: [], readOnly: tool };
    if (from === 'shell' && source === 'env')
        rememberChatRepo(home, product, chat, here);
    const chats = chatsOf(home, here.sealer);
    // A named chat takes over what its process's plain id left on this board, once.
    let tookOver = [];
    try {
        if (source !== 'plain')
            tookOver = await takeOverPlain(here, chat);
    }
    catch (error) {
        // Continue reading cached data offline, but never mutate work halfway through a handoff.
        if (!reads || !(error instanceof Unreachable || error instanceof Refused))
            return failed(tool, error);
    }
    const elsewhere = tool === 'check_out' ? [] : await openElsewhere(here, chat, chats);
    return { here, chat, chats, file: await chats.read(chat), cwd, from, source, once: [...tookOver, ...elsewhere] };
}
/**
 * Work this chat left open on a board it is not on now, as after its repository moved board: said
 * once for each piece, at the chat's next call (check_out says it as it finishes it). A note the board
 * no longer bears out is dropped.
 */
async function openElsewhere(here, chat, chats) {
    const lines = [];
    for (const { board, work } of await stillOpenElsewhere(here, chat)) {
        const key = `open-elsewhere:${board}:${work}`;
        const file = await chats.read(chat);
        if (file?.told?.includes(key))
            continue;
        await chats.change(chat, here.product.id, (was) => ({ ...was, told: [...(was.told ?? []), key].slice(-50) }));
        lines.push(`This chat still has work open on the board ${board}, where it checked in before: check_out finishes it there as well.`);
    }
    return lines;
}
/** This chat's work open on boards other than the call's, by this computer's note, each borne out by that board's own file for the chat. */
export async function stillOpenElsewhere(here, chat) {
    const found = [];
    for (const [board, work] of Object.entries(openWorkBoards(here.home, here.product, chat))) {
        if (board === here.conn.boardId)
            continue;
        const there = await hereOnBoard({ home: here.home, product: here.product, board }).catch(() => null);
        if (there === null)
            continue; // not reachable from here just now: asked again at a later call
        const file = isHere(there) ? await chatsOf(here.home, there.sealer).read(chat) : null;
        if (!isHere(there) || file?.work !== work) {
            noteOpenWork(here.home, here.product, chat, board, file?.work ?? null);
            continue;
        }
        found.push({ board, work, there });
    }
    return found;
}
/** A failure to reach the relay, or a refusal, in words for the agent. Anything else is a bug, and thrown. */
export function failed(tool, error) {
    if (error instanceof Busy)
        return { text: `Align is busy updating this work. Retry ${tool} with the same arguments.`, ok: false };
    if (error instanceof Unreachable || error instanceof WontSend)
        return { text: refusedReply(tool, error.message), ok: false };
    if (error instanceof Refused)
        return { text: refusedReply(tool, error.message), ok: false };
    throw error;
}
/**
 * Catches up and reads the board as it is now. Offline, the board as this computer last read it,
 * marked with its time. A refusal that the board is gone or the account is not in it forgets the board.
 */
export async function readBoard(tool, call, options = {}) {
    const { here } = call;
    let asOf = null;
    let arrivedLeftOut = 0;
    try {
        arrivedLeftOut = (await here.board.catchUp(options)).leftOut;
    }
    catch (error) {
        const gone = afterRefusal(here.home, here.conn.boardId, error);
        if (gone !== null)
            return notHereReply(tool, gone);
        if (!(error instanceof Unreachable))
            return failed(tool, error);
        asOf = here.board.store.cursor()?.now ?? null;
        if (asOf === null)
            return { text: `ALIGN COULD NOT BE REACHED\nThis computer holds nothing of the board yet, so ${tool} did nothing and was NOT SAVED. Carry on with your work, and call ${tool} again later.`, ok: false };
    }
    // Taken before the entries: the store holds at least what its cursor says.
    const readAt = here.board.store.cursor()?.read ?? null;
    const got = await here.board.entries(RELAY_KINDS, options);
    if (got === null)
        return { text: `${tool} could not read the board just now, so it did nothing and was NOT SAVED. Call it again in a moment.`, ok: false };
    const writers = [...new Set(got.entries.map((entry) => entry.author.member))];
    const members = (await here.board.members({ ...options, writers })) ?? [];
    const now = here.board.now() ?? new Date().toISOString();
    const leftOut = got.leftOut + arrivedLeftOut;
    // After a read that reached the relay, what no longer counts of this account's goes (clean-up.ts).
    if (asOf === null && !options.observeOnly && options.noWhole !== true && !call.readOnly)
        await cleanUp(here, got.entries, members, { leftOut });
    return { board: boardOf(got.entries, members, now), entries: got.entries, members, asOf, readAt, leftOut };
}
export const isReply = (value) => typeof value === 'object' && value !== null && 'text' in value && 'ok' in value;
/** This chat's open work, as the board holds it: the piece its file holds, else any open one. Null where it has none. */
export function openWorkOf(board, call) {
    const { here, chat, file } = call;
    const mine = board.agents.find((agent) => agent.member === here.member && agent.session === chat)?.open ?? [];
    return mine.find((each) => each.id === file?.work) ?? mine[0] ?? null;
}
/**
 * Where this chat is working, for a question's or a note's `where`: its open work's touches, exclusions
 * aside, with five parts at most across them and no git facts. Undefined where it has no open work.
 */
export function whereOf(board, call) {
    const work = openWorkOf(board, call);
    return work === null ? undefined : whereOfWork(work);
}
/** Where a piece of work is, as a note or a question holds it: no exclusions, no git facts, the first parts of it. */
export function whereOfWork(work) {
    let left = LIMITS.wherePaths;
    const where = work.where.map((touch) => {
        const parts = touch.parts.filter((part) => !part.startsWith('!')).slice(0, left);
        left -= parts.length;
        return { resource: touch.resource, parts };
    }).filter((touch, i) => touch.parts.length > 0 || work.where[i].parts.length === 0);
    return where.length === 0 ? undefined : where;
}
/** Who this chat is, for the words. */
export const meOf = (call) => ({ member: call.here.member, session: call.chat, client: call.here.product.id, model: call.file?.model ?? null, ...plainOf(call.here) });
/**
 * A tool's reply, with what is new for the chat since its last call after it, and what the chat has
 * then been shown kept in its file. A call that is not a check-in ends any run of the same check-in.
 */
export async function withNews(call, read, board, reply, shown = []) {
    const { here, chat, chats, file } = call;
    if (call.readOnly !== undefined)
        return { ...reply, text: [sharedSaid(here.product, call.readOnly, true), reply.text].join('\n\n') };
    const told = news(board, meOf(call), openOf(openWorkOf(board, call), file, seenByGit(call.here, call.chat, call.from, openWorkOf(board, call)?.id)), file ?? NOTHING_SEEN, read.readAt, shown);
    await chats.change(chat, here.product.id, (was) => ({
        ...was,
        heardAt: new Date().toISOString(),
        lastCall: null,
        ...seenAfter(was, told.seen.shownThrough, told.seen.shown, told.seen.held),
    }));
    if (read.asOf === null)
        await recordShown(here, chat, board, [...shown, ...told.emitted]);
    return { ...reply, text: [...call.once, owedLine(board, meOf(call), shown), reply.text, told.text, await newerLine(call)].filter(Boolean).join('\n\n') };
}
