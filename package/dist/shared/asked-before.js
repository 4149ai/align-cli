// "Asked before": earlier questions that are plausibly the one an agent is about to ask, or bear on what
// it is about to do. Two shared words was the whole test until 2026-12-18, and it showed unrelated
// questions, several thousand characters of them, under a one-line ask. Now (the coordinating session,
// 2026-12-18): words found in more than a fifth of the board's questions say nothing of which question
// this is, so they are left out; what remains must share at least two words and half the words of the
// shorter text. And only a question that is still open, or that a person's word or a rule settled, is
// offered, and only where it shares the asker's subject or the new question's addressee: one the agents
// settled between them, or that went on, on other work, never. At most three, each one line, which
// `find` with its id reads whole. An open question in the same place with the same words is always
// offered, however common its words, and the same place is the place, never the whole repository it is
// in. Align still does not judge likeness: the agent decides.
import { newestFirst } from './board.js';
import { wordsOf } from './search.js';
/** A word without a plural ending, so that "invoices" and "invoice" are one word. */
const stem = (word) => (word.length > 4 && word.endsWith('ies') ? `${word.slice(0, -3)}y` : word.length > 3 && word.endsWith('es') && /(s|x|z|ch|sh)es$/.test(word) ? word.slice(0, -2) : word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);
export const termsOf = (text) => new Set(wordsOf(text).map(stem));
/** What a question is about: the resources and places it was asked of, and those its asker worked in. */
export const subjectOf = (each) => [
    ...(each.question.asked.to === 'subject' ? each.question.asked.on ?? [] : []),
    ...each.resources, ...each.places.filter((place) => place !== null),
];
const asked = (each) => `${each.question.body}\n${each.question.goingWith ?? ''}`;
/** Whether a question still stands to be offered: open, or settled by a person's word or by a rule. */
const offered = (each) => each.status === 'open' || each.status === 'discussing'
    || (each.status === 'settled' && (each.authority === 'human' || (each.current?.cites.length ?? 0) > 0));
/** Whether two questions were asked of the same: one role, one person, or a subject they share. */
const sameAddressee = (a, b) => (a.to === 'role' && b.to === 'role' && a.role === b.role)
    || (a.to === 'person' && b.to === 'person' && a.person.member === b.person.member)
    || (a.to === 'subject' && b.to === 'subject' && (a.on ?? []).some((id) => (b.on ?? []).includes(id)));
/**
 * Earlier questions that match `intent` and still stand (`offered`), on the asker's subject or asked of the
 * new question's addressee: same subject first, then most words shared, then newest; at most `most`. `near`
 * is the asker's subject, and `on` each question's (`subjectOf`), as ids of resources and places; `asked`,
 * whom the new question is asked of. `except` leaves some out (the chat's own, those already shown).
 */
export function askedBefore(board, intent, { except = () => false, most = 3, near = [], on = subjectOf, asked: to } = {}) {
    const live = board.questions.filter((each) => each.status !== 'withdrawn');
    const terms = new Map(live.map((each) => [each, termsOf(asked(each))]));
    const mine = termsOf(intent);
    // The same place: a place both name; only where neither is in any place, the same resource.
    const isPlace = new Set(board.places.map((place) => place.id));
    const nearPlaces = near.filter((id) => isPlace.has(id));
    const samePlace = (theirs) => {
        const places = theirs.filter((id) => isPlace.has(id));
        if (nearPlaces.length > 0 || places.length > 0)
            return places.some((id) => nearPlaces.includes(id));
        return theirs.some((id) => near.includes(id));
    };
    // The same words as an open question in the same place: offered first, whatever else shares them.
    const same = (each) => (each.status === 'open' || each.status === 'discussing') && samePlace(on(each))
        && (() => { const body = termsOf(each.question.body); return body.size === mine.size && [...mine].every((word) => body.has(word)); })();
    const twins = live.filter((each) => !except(each) && same(each));
    // How many questions hold each word. A word in more than a fifth of them, and in more than two, tells none apart.
    const held = new Map();
    for (const words of terms.values())
        for (const word of words)
            held.set(word, (held.get(word) ?? 0) + 1);
    const common = (word) => (held.get(word) ?? 0) > Math.max(2, live.length / 5);
    const wanted = [...mine].filter((word) => !common(word));
    const found = twins.map((each) => ({ each, shared: Infinity, same: true }));
    for (const each of wanted.length < 2 ? [] : live) {
        if (except(each) || !offered(each) || twins.includes(each))
            continue;
        const theirs = [...terms.get(each)].filter((word) => !common(word));
        const shared = wanted.filter((word) => theirs.includes(word)).length;
        if (shared < 2 || shared * 2 < Math.min(wanted.length, theirs.length))
            continue;
        const here = samePlace(on(each));
        if (!here && (to === undefined || !sameAddressee(to, each.question.asked)))
            continue;
        found.push({ each, shared, same: here });
    }
    return found
        .sort((a, b) => Number(b.same) - Number(a.same) || b.shared - a.shared || newestFirst(a.each.question, b.each.question))
        .slice(0, most)
        .map(({ each }) => each);
}
