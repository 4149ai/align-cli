// A chat on the board (CLIENT-STATE.md, section 3, "When a chat is on the board"; row i): its `agent`
// entry, written when the chat starts, rewritten as "still here" at most once every five minutes by
// the time the chat's file says it last wrote it, from the after-step hook and from any Align call,
// never on a timer, and marked ended when the product says the chat closed. A chat nobody uses writes
// nothing after its first entry.
import { LIMITS, oneLine } from './shared/index.js';
import { chatsOf } from './chat.js';
import { put } from './write.js';
/** How often "still here" is written at most. */
export const STILL_HERE_MS = 5 * 60_000;
/** A member's name as the entry keeps it, for when they have left: the member list's, else their email, else "A member". */
export function nameIn(members, uid) {
    const listed = members?.find((each) => each.uid === uid);
    return oneLine(listed?.name ?? listed?.email ?? '').slice(0, LIMITS.memberName) || 'A member';
}
/** Who this chat writes as. `held`: the member list as this computer holds it, whatever its age, so that a call with little time (the session-end hook's) makes no other call. */
export async function authorFor(here, chat, { held = false, ...options } = {}) {
    const members = held ? here.board.store.members()?.members ?? null : await here.board.members({ ...options, writers: [here.member] });
    return { member: here.member, name: nameIn(members, here.member), agent: { client: here.product.id, session: chat } };
}
/** The chat's `agent` entry as held, opened; null where there is none, or the store holds nothing yet. */
export async function heldAgent(here, chat, options = {}) {
    const blob = here.board.held('agent', options)?.get(await here.sealer.agentId(here.member, chat));
    if (blob === undefined || blob.gone)
        return null;
    const opened = await here.sealer.open(blob);
    return opened.ok && opened.value.t === 'agent' ? opened.value : null;
}
/**
 * How long ago an entry was written, as near as this computer can tell: by its own clock since the
 * write, where the chat's file says when that was, and by the relay's time as the store says it now.
 * The larger counts, so that a relay clock moved on is seen; a time this computer's clock went back
 * past counts as due.
 */
function ageOf(here, written) {
    const sinceHere = written.here === null ? null : Date.now() - Date.parse(written.here);
    if (sinceHere !== null && !(sinceHere >= 0))
        return Infinity;
    const relay = here.board.now();
    const byRelay = relay === null ? null : Date.parse(relay) - Date.parse(written.at);
    const age = Math.max(sinceHere ?? -Infinity, byRelay ?? -Infinity);
    return Number.isNaN(age) || age === -Infinity ? Infinity : age;
}
/**
 * Puts the chat on the board, or says it is still here. Writes its `agent` entry when there is none,
 * when what it says changes (the model, the chat it carries on from, ended), or when it was last
 * written five minutes ago or more. What was last written is what the chat's file says this chat
 * wrote, and only where it says nothing, the entry the store holds: so a store with no cursor, or a
 * kind file that will not parse, costs no extra write, and the kinds' files are not opened. Returns
 * the entry written, or null when nothing was due. `membersHeld`: the session end's, which names the
 * author from the member list held, whatever its age.
 */
export async function keepOnBoard(here, chat, { model = null, after = null, ended = false, membersHeld = false, ...options } = {}) {
    const chats = chatsOf(here.home, here.sealer);
    let before = (await chats.read(chat))?.agent ?? null;
    if (before === null) {
        const held = await heldAgent(here, chat, options);
        before = held === null ? null : { at: held.changed, here: null, model: held.model ?? null, after: held.after ?? null, ended: held.ended === true };
    }
    const wanted = {
        model: (model ?? before?.model ?? null)?.slice(0, LIMITS.model) || null,
        after: after ?? before?.after ?? null,
    };
    const due = before === null || before.ended !== ended || before.model !== wanted.model || before.after !== wanted.after || !(ageOf(here, before) < STILL_HERE_MS);
    if (!due || (before === null && ended))
        return null; // a chat never seen is not put on the board to say it ended
    const said = wanted.after === null || wanted.after === chat ? null : wanted.after;
    const entry = {
        t: 'agent',
        id: await here.sealer.agentId(here.member, chat),
        author: await authorFor(here, chat, { ...options, held: membersHeld }),
        ...(wanted.model === null ? {} : { model: wanted.model }),
        ...(said === null ? {} : { after: said }),
        ...(ended ? { ended: true } : {}),
    };
    const saved = (await put(here, entry, options));
    await chats.change(chat, here.product.id, (was) => ({ ...was, agent: { at: saved.changed, here: new Date().toISOString(), model: wanted.model, after: said, ended } }), options);
    return saved;
}
