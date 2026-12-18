// resource: "The team uses this." A link that is not a repository: a
// title and an https address, with when it was added and who added it, which the relay never reads.
// Any member's agent adds, changes or removes one. A change is an edit; removing deletes its blob
// where this account wrote it, and is a `removed` otherwise (things.ts). At most 50 count.
import { LIMITS, isId, newId, oneLine, quoted } from './shared/index.js';
import { failed, isReply, openCall, readBoard, readGiven, withNews } from './call.js';
import { authorFor } from './on-board.js';
import { boardAfter, editOf, noChanges, removeThing, unreached } from './things.js';
import { toolNamed } from './tool-table.js';
import { put } from './write.js';
const TOOL = toolNamed('resource');
const NOT_SAVED = 'NOT SAVED';
/** Why an address cannot be kept, or null: https only, and never a user name or a token in it. */
export function addressProblem(url) {
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch {
        return `${quoted(url)} is not a web address. Give the whole address, starting https://.`;
    }
    if (parsed.protocol !== 'https:')
        return `${quoted(url)} is not an https address. Only https addresses are kept.`;
    if (parsed.username !== '' || parsed.password !== '')
        return 'That address holds a user name or a token, which is never kept on the board. Give it without them.';
    return null;
}
/**
 * Whether two resources are one address: the host without case, the rest exact, since the case of a
 * document's or a design file's id tells two apart. Not `sameAddress`, which is for repositories.
 */
export function sameResource(a, b) {
    try {
        const [x, y] = [new URL(a), new URL(b)];
        return x.protocol === y.protocol && x.host === y.host && x.pathname === y.pathname && x.search === y.search && x.hash === y.hash;
    }
    catch {
        return a === b;
    }
}
function modeOf(input) {
    if (input.change !== undefined && input.remove !== undefined)
        return 'Give change or remove, not both.';
    const id = input.change ?? input.remove;
    if (id !== undefined && !isId(id))
        return `${input.change !== undefined ? 'change' : 'remove'} takes the id of a resource, as find, with kind resources, gives it.`;
    if (input.remove !== undefined)
        return input.title !== undefined || input.url !== undefined ? 'remove takes nothing else: it removes the resource whose id it is given.' : { mode: 'remove', id: input.remove };
    if (input.change !== undefined)
        return input.title === undefined && input.url === undefined ? 'change needs title or url: what to change it to.' : { mode: 'change', id: input.change };
    if (input.title === undefined || input.url === undefined)
        return 'resource needs title and url to add one. Or change or remove, with a resource\'s id.';
    return { mode: 'add' };
}
export async function resource(given, { product, handed, cwd, from, ready }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    const mode = modeOf(input);
    if (typeof mode === 'string')
        return { text: `${NOT_SAVED}\n${mode}\n\n${TOOL.help}`, ok: false };
    const problem = input.url === undefined ? null : addressProblem(input.url);
    if (problem !== null)
        return { text: `${NOT_SAVED}\n${problem}`, ok: false };
    const call = await openCall({ tool: 'resource', product, cwd, from, ...(handed === undefined ? {} : { handed }), ...(ready === undefined ? {} : { ready }) });
    if (isReply(call))
        return call;
    const got = await readBoard('resource', call);
    if (isReply(got))
        return got;
    if (got.asOf !== null)
        return unreached('resource', 'The resource was');
    const { board, entries } = got;
    const { here } = call;
    const reply = (text, ok = true) => withNews(call, got, board, { text, ok });
    const changes = noChanges();
    const said = (each) => `${quoted(each.title)}, ${oneLine(each.url)}, id ${each.id}`;
    try {
        if (mode.mode === 'add') {
            const same = board.resources.find((each) => sameResource(each.url, input.url));
            if (same !== undefined)
                return reply(`That address is on the board already, so nothing was saved again: ${said(same)}. To change its title, call resource with change ${same.id}.`);
            if (board.resources.length >= LIMITS.resources)
                return reply(`${NOT_SAVED}\nThe board holds its ${LIMITS.resources} resources, the most that count. Ask your person which to remove (resource, remove its id). find, with kind resources, lists them.`, false);
            const saved = await put(here, { t: 'resource', id: newId(), author: await authorFor(here, call.chat), title: input.title, url: input.url });
            return reply(`Added to the board's resources: ${said({ title: input.title, url: input.url, id: saved.id })}. Your teammates see it on the board, with who added it.`);
        }
        const thing = board.resources.find((each) => each.id === mode.id);
        if (thing === undefined)
            return reply(`${NOT_SAVED}\nNo resource with id ${mode.id} is on the board. find, with kind resources, lists them.`, false);
        if (mode.mode === 'change') {
            const title = input.title ?? thing.title;
            const url = input.url ?? thing.url;
            if (title === thing.title && url === thing.url)
                return reply(`That resource says that already, so nothing was saved again: ${said(thing)}.`);
            changes.written.push(await put(here, editOf(entries, await authorFor(here, call.chat), thing.id, { what: 'resource', title, url })));
            const now = boardAfter(got, changes).resources.find((each) => each.id === thing.id);
            return reply(`Changed the resource: ${said(now)}. It was ${quoted(thing.title)}, ${oneLine(thing.url)}.`);
        }
        const how = await removeThing(here, got, await authorFor(here, call.chat), entries.find((entry) => entry.id === thing.id), 'resource', changes);
        return reply(how === 'already' ? `Your person removed that resource already, so nothing was saved again: ${said(thing)}.` : `Removed from the board's resources: ${said(thing)}.`);
    }
    catch (error) {
        return failed('resource', error);
    }
}
