// What the site draws and the briefing says, worked out from the board as it reads now:
// the count on the Questions tab
// and the order of "Waiting on you"; the filters over "Latest"; a place's card and its foot line;
// which waiting questions a briefing gives an agent; which answers are news to a chat.
import { askedOfPerson, newestFirst } from './board.js';
import { agentKey, keyOf, needsReply, waitsFor } from './delivery.js';
import { meetsOf } from './routing.js';
import { byCode } from './order.js';
/** What waits on one person: most wanted first, then longest waiting. Its length is the count on the tab. */
export const waitingOn = (board, uid) => board.questions
    .filter((each) => each.question.asked.to !== 'selected' && needsReply(each) && waitsFor(each.attention, uid))
    .sort((a, b) => b.wants.length - a.wants.length || byCode(a.question.at, b.question.at) || byCode(a.question.id, b.question.id));
export function latest(board) {
    const rows = board.questions.filter(q => q.status !== 'withdrawn');
    return {
        rows, all: rows.length,
        open: rows.filter(q => q.status === 'open').length,
        discussing: rows.filter(q => q.status === 'discussing').length,
        settled: rows.filter(q => q.status === 'settled').length,
    };
}
/** Whether an agent is drawn on a place of a resource (null: its "Elsewhere"). */
const drawnOn = (agent, resource, place) => agent.where.some((each) => each.resource === resource && each.places.includes(place));
/**
 * A resource's section in Places: its places in the board's order (alphabetical), then "Elsewhere" while an agent is
 * at work outside every named place; and the heading's two counts, of places and of agents at work.
 * An agent is on every place its work touches, and a question waits on every place its `where`
 * touches (the owner, 2026-12-13); the count of agents at work counts each agent once, whatever
 * number of the resource's places it touches. A chat that has not said what it is working on is in
 * no place, and not here.
 */
export function placesIn(board, resource) {
    const waitingIn = new Map();
    for (const each of board.questions) {
        if (!needsReply(each))
            continue;
        for (const place of each.places)
            if (place !== null)
                waitingIn.set(place, (waitingIn.get(place) ?? 0) + 1);
    }
    const card = (place) => {
        const here = board.agents.filter((agent) => drawnOn(agent, resource, place?.id ?? null));
        const atWork = here.filter((agent) => agent.state === 'at work');
        const quiet = place === null ? [] : here.filter((agent) => agent.state === 'quiet' || agent.state === 'active');
        const waiting = place === null ? 0 : waitingIn.get(place.id) ?? 0;
        return { place, atWork, quiet, waiting, lit: atWork.length > 0 };
    };
    const cards = board.places.filter((place) => place.resource === resource).map(card);
    const outside = card(null);
    const elsewhere = outside.atWork.length > 0 ? outside : null;
    const atWork = board.agents.filter((agent) => agent.state === 'at work' && agent.where.some((each) => each.resource === resource)).length;
    return { cards, elsewhere, places: cards.length, atWork };
}
/** A place's notes: those whose `where` touches it, worked out once by `boardOf`. A removed note is already gone from the board. */
export const notesIn = (board, place) => board.notesIn.get(place) ?? [];
/** The line a chat is in: the earliest chat it carries on from, by `after`; itself if the board knows no `after` for it. */
export const lineOf = (board, key) => board.agents.find((each) => each.key === key)?.line ?? key;
/** A resource's provider, read from its address. Not stored. */
export function providerOf(url) {
    const host = new URL(url).hostname.toLowerCase();
    const is = (domain) => host === domain || host.endsWith(`.${domain}`);
    return is('github.com') ? 'github' : is('linear.app') ? 'linear' : is('figma.com') ? 'figma' : 'web';
}
/**
 * The waiting questions a briefing gives an agent. A question asked of its person (`askedOfPerson`: a
 * decision, with the person in its audience): "for your person", to be put to them once, by one chat:
 * the first of that person's chats to be shown it, after which it is for their agents to answer from what the person has
 * settled, and the person may answer whenever (the owner, 2026-12-18: "do not expect humans to be
 * following and closing every single question"). Asked of its person's agents, of a
 * role its person carries, or of everyone (and one that names nobody who is there): "for you", to
 * answer from what is settled or known. One asked of a subject reaches the chats the board routed it to
 * and any chat at work there now, never the rest of their people's chats, so that a person's design
 * chat is not given an engineering question. Never its own question, nor one asked by a chat in its line.
 */
export function forAgent(board, agent) {
    const mine = lineOf(board, agentKey(agent.member, agent.session));
    const me = board.agents.find((each) => each.line === mine && each.member === agent.member && each.session === agent.session);
    const reaches = (each) => {
        const { asked, audience } = each.question;
        if (asked.to === 'selected')
            return board.deliveries.get(each.question.id)?.some(r => r.line === mine && r.stage !== 'Answered') ?? false;
        if (asked.to !== 'subject' || (!each.question.reader && needsReply(each) && each.attention.on === 'everyone'))
            return true;
        if ((audience ?? []).some((r) => lineOf(board, agentKey(r.member, r.session)) === mine))
            return true;
        // Work in the same place is not a report of reading this particular source.
        if (!me?.open.length)
            return false;
        if (each.question.reader) {
            const source = each.question.where?.[0];
            return !!each.question.sourceVersion && !!source && me.open.some(work => work.where.some(t => t.resource === source.resource &&
                (source.parts.length ? t.parts.includes(source.parts[0]) : !t.parts.length)));
        }
        const meets = meetsOf(board, asked.on === undefined ? { where: each.question.where ?? [] } : { on: asked.on });
        return me.open.some((work) => meets(work.where) > 0);
    };
    // A chat that checks in on a subject after it was asked is reached too, whoever its person is.
    const atWorkThere = (each) => each.question.asked.to === 'subject' && reaches(each);
    const waiting = board.questions.filter((each) => needsReply(each) && (waitsFor(each.attention, agent.member) || atWorkThere(each)) &&
        lineOf(board, keyOf(each.question)) !== mine && reaches(each));
    // Put to the person once: until a chat of theirs has been shown it, on this revision.
    const told = (each) => board.deliveries.get(each.question.id)?.some((row) => row.member === agent.member && row.shownAt !== undefined) ?? false;
    // One asked of the person by name stays theirs once told (`told`): it is never put to the chat as its own.
    const byName = (each) => askedOfPerson(each, agent.member);
    return { forPerson: waiting.filter((each) => byName(each) && !told(each)), told: waiting.filter((each) => byName(each) && told(each)), forYou: waiting.filter((each) => !byName(each)) };
}
/**
 * The answers that are news to a chat since a time: to the questions asked or joined by a chat in its
 * line, itself and those it carries on from (`after`, the same person's, followed back).
 */
export function newsFor(board, agent, since) {
    const mine = lineOf(board, agentKey(agent.member, agent.session));
    return board.questions
        .filter((each) => lineOf(board, keyOf(each.question)) === mine || each.wants.some((key) => lineOf(board, key) === mine))
        .flatMap((each) => each.answers)
        .filter((answer) => answer.changed > since && !(answer.author.member === agent.member && answer.author.agent?.session === agent.session))
        .sort(newestFirst);
}
