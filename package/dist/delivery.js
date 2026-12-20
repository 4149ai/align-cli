import { forAgent, keyOf, lineOf, lineOfChat, newId, pastReceipts, waitsFor, waitsOn } from './shared/index.js';
import { authorFor } from './on-board.js';
import { body, nameOf, productName, who } from './say.js';
import { put } from './write.js';
// boardOf orders each chat's work newest first. A heartbeat after checkout does not undo it.
export function checkedOut(agent) {
    const last = agent.work[0];
    return agent.open.length === 0 && last?.state === 'finished' && last.checkedOut === true;
}
/** The same opaque handles are advertised by find and accepted by ask.
 * Exclude the sender (including a chat continued after compaction). */
export function addressBook(board, sender) {
    const members = new Set(board.people.map(p => p.uid));
    const current = new Map();
    for (const agent of board.agents) {
        if (!agent.entry || agent.state === 'ended' || agent.line === sender || !members.has(agent.member))
            continue;
        const prior = current.get(agent.line);
        if (!prior || prior.last < agent.last)
            current.set(agent.line, { ...agent, entry: agent.entry });
    }
    return [...current.values()];
}
export function resolveRecipients(board, sender, target) {
    const agents = addressBook(board, sender);
    const waiting = Array.isArray(target) ? null : waitsOn(target, board.people);
    return agents.filter(a => Array.isArray(target) ? target.includes(a.entry.id) : waitsFor(waiting, a.member))
        .map(({ member, session, client }) => ({ member, session, client }));
}
export function deliverySaid(board, id) {
    // A post older than the receipts kept counts as read for delivery (`pastReceipts`), but whether a chat
    // read it or was only shown it went with its receipts: it is not said to be acknowledged (`unkept`).
    return (board.deliveries.get(id) ?? []).map(row => {
        const agent = board.agents.find(a => a.key === row.key);
        const label = productName(row.client) + ' · ' + nameOf(board, row.member, 'Member');
        return '    ' + label + (agent?.entry ? ' · ' + agent.entry.id : '') + ' · ' + (row.unkept === true ? 'its receipts are no longer kept' : row.stage) +
            (row.checkout ? ' · checked out without answering' : '');
    }).join('\n');
}
export function noticesFor(board, me) {
    const line = lineOfChat(board, me.member, me.session);
    return board.notices.filter(n => board.deliveries.get(n.id)?.some(r => r.line === line && r.stage !== 'Acknowledged'));
}
export function noticeSaid(board, me, notice) {
    return 'Notice from ' + who(board, me, notice.author) + ', id ' + notice.id + '\n' + body(notice.body, notice.references, notice.details) +
        '\n    Mark it read: ask ' + JSON.stringify({ id: notice.id, act: 'read' }) + '. It takes no reply.';
}
function incoming(board, here, chat) {
    const me = { member: here.member, session: chat };
    const { forPerson, forYou } = forAgent(board, me);
    return [...noticesFor(board, me), ...forPerson.map(q => q.question), ...forYou.map(q => q.question)];
}
async function receipt(here, chat, post, stage, deadline) {
    const author = await authorFor(here, chat, { held: true });
    return put(here, { t: 'receipt', parent: post.id, revision: post.changed, id: newId(), stage, author }, { deadline });
}
// Delivery belongs to the recipient and revision, even if a different chat
// settled the question. Group membership can also extend past the snapshot.
export function awaitingDelivery(board, post, member, line) {
    if ((post.t === 'question' && post.withdrawn) || pastReceipts(board, post))
        return false;
    const row = board.deliveries.get(post.id)?.find(r => r.line === line);
    if (row)
        return row.stage === 'Sent';
    return post.t === 'question' && post.asked.to !== 'selected' &&
        lineOf(board, keyOf(post)) !== line && waitsFor(waitsOn(post.asked, board.people), member);
}
/** Only complete messages emitted by the renderer qualify. A slow or unavailable
 * relay must never swallow a briefing, hook, or successful checkout. */
export async function recordShown(here, chat, board, ids, deadline = Date.now() + 2500) {
    if (!ids.length)
        return;
    const line = lineOfChat(board, here.member, chat);
    const shown = new Set(ids);
    const posts = [...board.notices.filter(n => shown.has(n.id)),
        ...board.questions.filter(q => shown.has(q.question.id)).map(q => q.question)];
    for (const post of posts) {
        if (!awaitingDelivery(board, post, here.member, line))
            continue;
        if (Date.now() >= deadline)
            return;
        try {
            await receipt(here, chat, post, 'delivered', deadline);
        }
        catch {
            return;
        } // Leave as Sent. A later briefing can retry.
    }
}
export async function acknowledge(here, chat, board, id) {
    const line = lineOfChat(board, here.member, chat);
    const prior = board.deliveries.get(id)?.find(r => r.line === line);
    if (prior?.stage === 'Acknowledged' || prior?.stage === 'Answered')
        return { ok: true, text: 'Already ' + prior.stage.toLowerCase() + ' · ' + id };
    const post = incoming(board, here, chat).find(p => p.id === id);
    if (!post)
        return { ok: false, text: 'No pending notice or question addressed to this agent with that id.' };
    // An id can survive an edit. Never acknowledge replacement text unseen.
    if (post.t === 'question' && prior?.stage !== 'Delivered') {
        return { ok: false, text: 'Read the current question with find and its id before acknowledging this version.' };
    }
    const saved = await receipt(here, chat, post, 'acknowledged');
    return { ok: true, saved, text: 'Acknowledged ' + id + '. Receipt only.' + (post.t === 'question' ? ' The question still needs an answer.' : '') };
}
