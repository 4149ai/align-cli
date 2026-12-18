// What every tool call does before its own work: read what it was given
// against the tool table, find where it stands and which chat it is, and read the board. A tool's
// own file then makes its entries and says its reply.
import { newerLine } from './notices.js';
import { recordShown } from './delivery.js';
import { LIMITS, RELAY_KINDS, boardOf } from './shared/index.js';
import { NOTHING_SEEN, news, seenAfter, owedLine } from './briefing.js';
import { cleanUp } from './clean-up.js';
import { afterRefusal, hereFor, homeOf, isHere } from './context.js';
import { chatOf, chatsOf, rememberChatRepo } from './chat.js';
import { Refused, Unreachable, WontSend } from './relay.js';
import { notHereReply, refusedReply } from './replies.js';
/** What a call was given, checked against its tool's table: each value of the kind and size the table says. A problem is said in words. */
export function readGiven(tool, given) {
    const out = {};
    for (const name of Object.keys(given)) {
        if (given[name] === undefined || tool.params.some((param) => param.name === name))
            continue;
        // A name this tool had before is refused with where it is now, never taken (tool-table.ts, `was`).
        const now = tool.was?.[name];
        return { ok: false, error: now === undefined ? `${tool.name} takes no ${name}.` : `${tool.name} takes no ${name}: ${now}` };
    }
    for (const param of tool.params) {
        const value = given[param.name];
        if (value === undefined || value === null) {
            if (tool.required.includes(param.name))
                return { ok: false, error: `${tool.name} needs ${param.name}.` };
            continue;
        }
        if (param.kind === 'text') {
            if (typeof value !== 'string' || value.trim() === '')
                return { ok: false, error: `${param.name} must be some text.` };
            const whole = param.whole !== undefined && given[param.whole] === true; // a person's own words, not held to one line
            if (param.line !== undefined && !whole && (value.trim().length > param.line || /[\r\n]/.test(value.trim()))) {
                return { ok: false, error: `${param.name} is ${value.trim().length > param.line ? `${value.trim().length} characters` : 'more than one line'}: give one plain line of at most ${param.line} characters, for a person who has not seen the code, and put the rest in details.` };
            }
            if (param.most !== undefined && value.length > param.most)
                return { ok: false, error: `${param.name} must be at most ${param.most} characters.` };
            out[param.name] = value.trim();
        }
        else if (param.kind === 'texts') {
            const list = typeof value === 'string' ? [value] : value;
            if (!Array.isArray(list) || !list.every((each) => typeof each === 'string'))
                return { ok: false, error: `${param.name} must be a list of texts.` };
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
                return { ok: false, error: `${param.name} must be true or false.` };
            out[param.name] = value;
        }
        else if (param.kind === 'objects') {
            const list = Array.isArray(value) ? value : [value];
            if (param.most !== undefined && list.length > param.most)
                return { ok: false, error: `${param.name} takes at most ${param.most}.` };
            const kept = [];
            for (const [i, each] of list.entries()) {
                const read = readObject(param, each);
                if (typeof read === 'string')
                    return { ok: false, error: `${param.name}, the ${ordinal(i + 1)}: ${read}` };
                kept.push(read);
            }
            out[param.name] = kept;
        }
        else {
            if (typeof value !== 'string' || !param.values.includes(value))
                return { ok: false, error: `${param.name} must be one of ${param.values.join(', ')}.` };
            out[param.name] = value;
        }
    }
    return { ok: true, value: out };
}
const ordinal = (n) => (['first', 'second', 'third', 'fourth', 'fifth'][n - 1] ?? `${n}th`);
/** One object of a list a tool takes: given as an object to the server, as JSON in the shell. Its fields checked by the table; a problem in words. */
function readObject(param, given) {
    let value = given;
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        }
        catch {
            return `must be a JSON object, such as {${param.fields.filter((each) => each.needed).map((each) => `"${each.name}": …`).join(', ')}}.`;
        }
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return 'must be an object.';
    const fields = value;
    const out = {};
    for (const name of Object.keys(fields)) {
        if (fields[name] !== undefined && fields[name] !== null && !param.fields.some((each) => each.name === name))
            return `takes no ${name}: only ${param.fields.map((each) => each.name).join(', ')}.`;
    }
    for (const each of param.fields) {
        const got = fields[each.name];
        if (got === undefined || got === null) {
            if (each.needed)
                return `needs ${each.name}.`;
            continue;
        }
        if (each.kind === 'text') {
            if (typeof got !== 'string' || got.trim() === '')
                return `${each.name} must be some text.`;
            if (each.most !== undefined && got.trim().length > each.most)
                return `${each.name} must be at most ${each.most} characters.`;
            out[each.name] = got.trim();
        }
        else if (each.kind === 'texts') {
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
            out[each.name] = kept;
        }
        else {
            if (typeof got !== 'boolean')
                return `${each.name} must be true or false.`;
            out[each.name] = got;
        }
    }
    return out;
}
/** Where a tool call stands, and which chat it is; or the reply that says why it cannot go on. */
export async function openCall({ tool, product, handed, cwd, from, ready }) {
    const home = homeOf();
    const given = ready?.folder === cwd ? ready : undefined;
    let here;
    try {
        here = given?.here ?? await hereFor({ home, folder: cwd, product });
    }
    catch (error) {
        return failed(tool, error);
    }
    if (!isHere(here))
        return notHereReply(tool, here);
    const { chat, from: source } = given?.chat ?? chatOf({ home, boardId: here.conn.boardId, product, ...(handed === undefined ? {} : { handed }) });
    if (source === 'missing') {
        return {
            text: [
                'NOT SAVED',
                `Align's MCP server could not identify this exact ${product.name} chat: ${product.name} shares one host process across chats and sent no conversation ID in MCP request metadata, so ${tool} did nothing instead of attributing it to another chat.`,
                'Tell your person that MCP conversation metadata is missing from the host, or use the `align` CLI where the chat environment carries its conversation ID.',
            ].join('\n'),
            ok: false,
        };
    }
    if (from === 'shell' && source === 'env')
        rememberChatRepo(home, product, chat, here);
    const chats = chatsOf(home, here.sealer);
    return { here, chat, chats, file: await chats.read(chat), cwd, from, source };
}
/** A failure to reach the relay, or a refusal, in words for the agent. Anything else is a bug, and thrown. */
export function failed(tool, error) {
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
    if (asOf === null && !options.observeOnly && options.noWhole !== true)
        await cleanUp(here, got.entries, members, { leftOut });
    return { board: boardOf(got.entries, members, now), entries: got.entries, members, asOf, readAt, leftOut };
}
export const isReply = (value) => typeof value === 'object' && value !== null && 'text' in value && 'ok' in value;
/** This chat's open work, as the board holds it: in this repository first, else any. Null where it has none. */
export function openWorkOf(board, call) {
    const { here, chat, file } = call;
    const mine = board.agents.find((agent) => agent.member === here.member && agent.session === chat)?.open ?? [];
    const held = new Set(Object.values(file?.work ?? {}));
    return mine.find((each) => held.has(each.id) && each.repo === here.repo) ?? mine.find((each) => each.repo === here.repo) ?? mine[0] ?? null;
}
/** Where this chat is working, for a question's `where`: its open work's repository and first five paths, exclusions aside. */
export function whereOf(board, call) {
    const work = openWorkOf(board, call);
    const paths = work?.paths.filter((path) => !path.startsWith('!')).slice(0, LIMITS.wherePaths) ?? [];
    return work === null || paths.length === 0 ? undefined : { repo: work.repo, paths };
}
/** Who this chat is, for the words. */
export const meOf = (call) => ({ member: call.here.member, session: call.chat, client: call.here.product.id, model: call.file?.model ?? null });
/**
 * A tool's reply, with what is new for the chat since its last call after it, and what the chat has
 * then been shown kept in its file. A call that is not a check-in ends any run of the same check-in.
 */
export async function withNews(call, read, board, reply, shown = []) {
    const { here, chat, chats, file } = call;
    const told = news(board, meOf(call), openWorkOf(board, call), file ?? NOTHING_SEEN, read.readAt, shown);
    await chats.change(chat, here.product.id, (was) => ({
        ...was,
        heardAt: new Date().toISOString(),
        lastCall: null,
        ...seenAfter(was, told.seen.shownThrough, told.seen.shown, told.seen.held),
    }));
    if (read.asOf === null)
        await recordShown(here, chat, board, [...shown, ...told.emitted]);
    return { ...reply, text: [owedLine(board, meOf(call), shown), reply.text, told.text, await newerLine(call)].filter(Boolean).join('\n\n') };
}
