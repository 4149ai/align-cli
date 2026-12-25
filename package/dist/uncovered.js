// The map keeps filling from real use: a tracker, design or document a check-in, a question or a
// check-out names, by its address, that no resource of the board covers is said to the chat once, with
// the call that adds it. Read from the words the chat gave, on this computer; nothing is fetched.
// Align advises and does not block: an address in a check-in's `on` that no resource covers is left
// out, and the rest is saved.
import { createHash } from 'node:crypto';
import { addressIdentity, named, rulesFor, withoutSecrets } from './shared/index.js';
import { issueTarget } from './resources/issues.js';
import { letsIn, resourceAt } from './resources/addresses.js';
import { linksIn } from './resources/repository.js';
/** The call that adds an address to the map, without its secrets. */
export const addCall = (from, address) => {
    const kept = withoutSecrets(address).address;
    return from === 'server' ? `map ${JSON.stringify({ title: '<a few words>', address: kept })}` : `align map --title "<a few words>" --address ${JSON.stringify(kept)}`;
};
const covered = (board, address) => board.resources.some((each) => each.address !== undefined && rulesFor(each.kind).sameAddress(each.address, address));
/** What the chat's file keeps of an address said: a hash of its identity, never the address. */
const mark = (address) => createHash('sha256').update(JSON.stringify(['align/v1/address-said', addressIdentity(address)])).digest('base64url').slice(0, 22);
/** Marks what a line named as said to this chat. */
async function said(call, marks) {
    if (marks.length > 0)
        await call.chats.change(call.chat, call.here.product.id, (was) => ({ ...was, addressesSaid: [...(was.addressesSaid ?? []), ...marks].slice(-50) }));
}
/** The line to say, or null: every address not yet said, named in one line, and kept in the chat's file as said. */
export async function uncoveredSaid(call, board, texts) {
    const seen = new Set(call.file?.addressesSaid ?? []);
    const found = new Map();
    for (const text of texts) {
        for (const link of text === undefined ? [] : linksIn(text)) {
            const at = resourceAt(link);
            if (at === null)
                continue;
            const id = mark(at.address);
            if (seen.has(id) || found.has(id))
                continue;
            if (!covered(board, at.address) && !covered(board, link))
                found.set(id, at);
        }
    }
    if (found.size === 0)
        return null;
    await said(call, [...found.keys()]);
    const all = [...found.values()];
    return [`Not on the board's map: ${all.map((each) => `the ${each.kind} ${each.address}`).join('; ')}.`,
        `If the team works in ${all.length === 1 ? 'it' : 'one'}, ${addCall(call.from, all[0].address)} adds it; then tell your person in one line.`].join(' ');
}
/** The entries of `on` whose name is an address that names nothing on the board. */
export function uncoveredOn(board, on) {
    return on.flatMap((given) => {
        const name = given.split(/\s*>\s*/)[0].trim();
        if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(name) || named(board, name) !== null || issueTarget(board, name) !== null)
            return [];
        let url;
        try {
            url = new URL(name);
        }
        catch {
            return [];
        }
        const lets = letsIn(url);
        return [{ given, address: withoutSecrets(name).address, ...(lets === null ? {} : { lets }), ...(url.protocol === 'https:' ? {} : { notHttps: true }) }];
    });
}
/**
 * What a check-in says of the addresses it left out, in at most three lines, each address once to the
 * chat: those on no resource, with the call that adds one; those that cannot be added, and why; those
 * that let someone in, which are never kept, even as said. `always`: said whatever was said before
 * (nothing else was saved).
 */
export async function leftOutSaid(call, left, { always = false } = {}) {
    const seen = new Set(call.file?.addressesSaid ?? []);
    const fresh = left.filter((each) => always || each.lets !== undefined || !seen.has(mark(each.address)));
    if (fresh.length === 0)
        return null;
    const keep = fresh.filter((each) => each.lets === undefined);
    if (!always)
        await said(call, keep.map((each) => mark(each.address)));
    const lets = [...new Set(fresh.flatMap((each) => (each.lets === undefined ? [] : [each.lets])))];
    const plain = keep.filter((each) => each.notHttps === undefined);
    const notHttps = keep.filter((each) => each.notHttps !== undefined);
    return [
        ...(plain.length === 0 ? [] : [`Left out of on: ${plain.map((each) => each.address).join(', ')}, on no resource of the board. If the team works in ${plain.length === 1 ? 'it' : 'one'}: ${addCall(call.from, plain[0].address)}, then check in with it, and tell your person in one line.`]),
        ...(notHttps.length === 0 ? [] : [`Left out of on: ${notHttps.map((each) => each.address).join(', ')}, which the map cannot hold: it keeps https addresses only.`]),
        ...(lets.length === 0 ? [] : [`Left out of on: ${lets.join(', ')}, which ${lets.length === 1 ? 'lets' : 'let'} someone in, so Align never keeps ${lets.length === 1 ? 'it' : 'them'}.`]),
    ].join('\n');
}
