// What the site draws and the briefing says, worked out from the board as it reads now (TYPES.md,
// section 4; CHANGES.md, "What the site works out in the browser"): the count on the Questions tab
// and the order of "Waiting on you"; the filters over "Latest"; a place's card and its foot line;
// which waiting questions a briefing gives an agent; which answers are news to a chat.
import { newestFirst } from './board.js';
import { agentKey, keyOf, needsReply, waitsFor } from './delivery.js';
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
/** Whether an agent is drawn on a place of a repository (null: its "Elsewhere"). */
const drawnOn = (agent, repo, place) => agent.where.some((each) => each.repo === repo && each.places.includes(place));
/**
 * A repository's section in Places: its places in the board's order (alphabetical), then "Elsewhere" while an agent is
 * at work outside every named place; and the heading's two counts, of places and of agents at work.
 * An agent is on every place its work touches, and a question waits on every place its `where`
 * touches (the owner, 2026-12-13); the count of agents at work counts each agent once, whatever
 * number of the repository's places it touches. A chat that has not said what it is working on is in
 * no place, and not here.
 */
export function placesIn(board, repo) {
    const waitingIn = new Map();
    for (const each of board.questions) {
        if (!needsReply(each))
            continue;
        for (const place of each.places)
            if (place !== null)
                waitingIn.set(place, (waitingIn.get(place) ?? 0) + 1);
    }
    const card = (place) => {
        const here = board.agents.filter((agent) => drawnOn(agent, repo, place?.id ?? null));
        const atWork = here.filter((agent) => agent.state === 'at work');
        const quiet = place === null ? [] : here.filter((agent) => agent.state === 'quiet' || agent.state === 'active');
        const waiting = place === null ? 0 : waitingIn.get(place.id) ?? 0;
        return { place, atWork, quiet, waiting, lit: atWork.length > 0 };
    };
    const cards = board.places.filter((place) => place.repo === repo).map(card);
    const outside = card(null);
    const elsewhere = outside.atWork.length > 0 ? outside : null;
    const atWork = board.agents.filter((agent) => agent.state === 'at work' && agent.where.some((each) => each.repo === repo)).length;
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
 * The waiting questions a briefing gives an agent. Asked of its person by name: "for your person", to
 * be put to them now. Asked of its person's agents, of a role its person carries, or of everyone (and
 * one that names nobody who is there): "for you", to answer from what is settled or known. Never its
 * own question, nor one asked by a chat in its line (second review of U1).
 */
export function forAgent(board, agent) {
    const mine = lineOf(board, agentKey(agent.member, agent.session));
    const waiting = board.questions.filter((each) => needsReply(each) && waitsFor(each.attention, agent.member) &&
        lineOf(board, keyOf(each.question)) !== mine &&
        (each.question.asked.to !== 'selected' || board.deliveries.get(each.question.id)?.some(r => r.line === mine && r.stage !== 'Answered')));
    const byName = (each) => each.question.asked.to === 'person' && needsReply(each) && each.attention.on !== 'everyone';
    return { forPerson: waiting.filter(byName), forYou: waiting.filter((each) => !byName(each)) };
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
/** An ended agent's dialog, once its `agent` entry is gone: when it began and when it was last heard from. */
export const spanOf = (agent) => ({ began: agent.began, ended: agent.last });
