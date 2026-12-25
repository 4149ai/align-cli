// Who a question goes to, when the asker says what it needs and what it is about and the board finds
// who (docs/design/agent-recommendations.md, recommendation 3; docs/design/general-shape/SHAPE.md §1.5).
// The relay cannot read a question, so the asker's client works this out from the board it holds and
// stores the result, ranked, as the question's `audience`: every computer then reads the same order,
// and only the first chat that is still open is woken (wake.ts). A pure function of what the board
// already knows: the chats' open and finished work, each person's roles, each chat's product.
//
// In order: chats at work in the subject now; then chats that worked there before, newest first;
// then the other chats of people whose roles fit. A role given fits; with none, the roles most of the
// people whose chats worked there carry (`rolesOfPlace`). A chat whose person fits no role given is never reached, so an
// engineering question does not reach a design agent. A decision goes to agents like any other
// question (the owner, 2026-12-18: "do not expect humans to be following and closing every single
// question"): within each tier, a chat whose person carries a role that fits comes first, and those
// people are shown it, since a person's word, whenever it comes, overrules what the agents settled.
// A review prefers another person's agent, and another product where there is one.
import { ENDED_MS } from './limits.js';
import { finishedAt, keyOf } from './delivery.js';
import { placesByResource, placesOf, partsMeet } from './kinds/index.js';
/** What a question needs: a fact about the work, a second view, or a decision it would like a person's word on. Absent on a question: a fact. */
export const NEEDS = ['fact', 'review', 'decision'];
/**
 * The roles of a subject, read from the people who worked there: those most of them carry. Someone who
 * carries engineering and design, working beside two engineers, does not make it a place for design.
 */
function rolesOfPlace(workers) {
    const count = new Map();
    for (const each of workers)
        for (const role of new Set(each.roles.map((r) => r.normalize('NFC').trim().toLowerCase()))) {
            const was = count.get(role);
            count.set(role, { role, n: (was?.n ?? 0) + 1 });
        }
    const top = Math.max(0, ...[...count.values()].map((each) => each.n));
    return [...count.values()].filter((each) => each.n === top).map((each) => each.role);
}
const same = (a, b) => a.normalize('NFC').trim().toLowerCase() === b.normalize('NFC').trim().toLowerCase();
/**
 * How closely a piece of work meets a subject: the ids it shares with one chosen by id; or, for the
 * asker's `where`, the places both are in, and on top of that the parts where the two meet, each
 * resource met as a whole counting one. "Where the asker works" is its place, not only its files: a
 * question from one file of a place reaches the agent in another, and the one in the same file first.
 * Zero: it does not meet.
 */
export function meetsOf(map, about) {
    if ('on' in about) {
        const on = new Set(about.on);
        return (where) => idsOf(where, map).filter((id) => on.has(id)).length;
    }
    const places = new Set(placesOf(about.where, map).filter((id) => id !== null));
    const parts = partsMeet(map, about.where);
    return (where) => placesOf(where, map).filter((id) => id !== null && places.has(id)).length + parts(where);
}
/** The chats a question goes to, best placed first, at most `most`. `meets` is `meetsOf` the question's subject. */
export function route(ask, chats, people, most, meets) {
    const meeting = (wheres) => wheres.reduce((n, where) => n + meets(where), 0);
    const carries = (uid, role) => people.find((each) => each.uid === uid)?.roles.some((each) => same(each, role)) ?? false;
    // The roles that fit: the one given, else those of the people who worked in the subject.
    const workedThere = new Set(chats.filter((chat) => meeting(chat.now) > 0 || chat.before.some((work) => meets(work.where) > 0)).map((chat) => chat.member));
    const fitting = ask.role !== undefined ? [ask.role] : rolesOfPlace(people.filter((each) => workedThere.has(each.uid)));
    const fits = (uid) => ask.role === undefined || carries(uid, ask.role);
    const allowed = (chat) => chat.open && chat.line !== ask.asker.line && fits(chat.member) &&
        (ask.member === undefined || chat.member === ask.member);
    const ranked = new Map();
    const offer = (chat, tier, meets, at) => {
        const was = ranked.get(chat.line);
        if (!was || tier < was.tier || (tier === was.tier && (meets > was.meets || (meets === was.meets && at > was.at))))
            ranked.set(chat.line, { chat, tier, meets, at });
    };
    for (const chat of chats) {
        if (!allowed(chat))
            continue;
        const now = meeting(chat.now);
        if (now > 0)
            offer(chat, 0, now, chat.last);
        for (const work of chat.before) {
            const met = meets(work.where);
            if (met > 0)
                offer(chat, 1, met, work.at);
        }
        if (fitting.some((role) => carries(chat.member, role)))
            offer(chat, 2, 0, chat.last);
        // A person's agents asked by name reach all of theirs, the nearest first.
        else if (ask.member !== undefined)
            offer(chat, 2, 0, chat.last);
        // A second view can come from any teammate's agent.
        else if (ask.needs === 'review' && chat.member !== ask.asker.member)
            offer(chat, 3, 0, chat.last);
    }
    // A review: another person's agent before one's own, whatever its tier; within a tier, another product first.
    const review = ask.needs === 'review';
    const theirs = (each) => (review && each.chat.member === ask.asker.member ? 1 : 0);
    const product = (each) => (review && each.chat.client === ask.asker.client ? 1 : 0);
    // A decision: within a tier, the agent of a person whose role fits first.
    const unfit = (each) => (ask.needs === 'decision' && !fitting.some((role) => carries(each.chat.member, role)) ? 1 : 0);
    return [...ranked.values()]
        .sort((a, b) => theirs(a) - theirs(b) || a.tier - b.tier || unfit(a) - unfit(b) || product(a) - product(b) || b.meets - a.meets || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0) || (a.chat.line < b.chat.line ? -1 : 1))
        .slice(0, most)
        .map((each) => each.chat);
}
/**
 * How a wake widens when the chat best placed stays silent (the owner, 2026-12-18: "Build the widening").
 * A first try the owner chose to test: change them after real use. Every time is the relay's.
 */
export const WIDENING = {
    unseenMs: 5 * 60_000, // a chat woken that has shown no sign of the question by then is passed over: its computer may be off
    silentMs: 15 * 60_000, // a chat shown the question that has neither answered nor joined by then is passed over
    mostWoken: 3, // chats woken for one question, at most; after that it waits in briefings and on the site
};
/**
 * The one chat a question the board routed wakes now, or none: the same on every computer, from the
 * board alone, since any of them may be the one to wake it. It walks the stored audience in order from
 * the question's last change, one turn after another. At most `mostWoken` chats are given a turn, and a
 * chat given one has used it whatever it did with it. A turn begins when the one before it ended, and
 * that never moves for what a chat does later. A chat is not given a turn, and not counted, when before
 * its turn began it had ended, left the board, turned waking off, joined the question (it needs the answer
 * too) or marked it read. A turn ends `unseenMs` after it began with no receipt for this revision, or
 * `silentMs` after the chat was first shown it, or at once when the chat joins or marks it read. Every
 * kind widens, a decision too. None after a reply; none for a broadcast; for agents chosen by id, each
 * asked by name; or once the question has an answer or has ended. A chat passed over is not told so: the
 * question still shows to it at its next call.
 */
export function wokenNow(board, thread) {
    const { question } = thread;
    // After a reply the widening does not start again: the replied answer's writer is woken once instead (wake.ts).
    if (thread.status !== 'open' || thread.replies.length > 0 || question.asked.to === 'everyone' || question.asked.to === 'selected')
        return null;
    const members = new Set(board.people.map((person) => person.uid));
    const rows = board.deliveries.get(question.id) ?? [];
    const now = Date.parse(board.now);
    const time = (at) => (at === undefined ? Infinity : Date.parse(at));
    let from = Date.parse(question.changed);
    let given = 0;
    for (const each of question.audience ?? []) {
        if (given === WIDENING.mostWoken)
            return null;
        const agent = board.agents.find((one) => one.member === each.member && one.session === each.session);
        if (agent === undefined || !members.has(agent.member))
            continue;
        const target = question.asked;
        if (target.to === 'role' && !board.people.some(p => p.uid === agent.member && p.roles.some(role => same(role, target.role))))
            continue;
        // When it ended: as its product said, or a day after it was last heard from.
        const entry = agent.entry;
        const ended = entry === null ? Date.parse(agent.last) + ENDED_MS : entry.ended === true ? Date.parse(entry.changed) : Date.parse(entry.changed) + ENDED_MS;
        const row = rows.find((one) => one.line === agent.line);
        // It passed the question on by joining it or marking it read, whichever came first.
        const passed = Math.min(time(thread.joins.find((want) => board.agents.find((one) => one.key === keyOf(want))?.line === agent.line)?.at), time(row?.readAt));
        // Waking off: since the relay's time of the write that first said so, and never after this write's own.
        const off = entry?.wakeOff === true ? Math.min(time(entry.wakeOffSince ?? entry.changed), time(entry.changed)) : Infinity;
        if (ended <= from || off <= from || passed <= from)
            continue;
        given += 1;
        const shown = time(row?.shownAt);
        const until = Math.min(shown === Infinity ? from + WIDENING.unseenMs : Math.max(from, shown) + WIDENING.silentMs, passed);
        if (now < until)
            return agent;
        from = until;
    }
    return null;
}
/** The ids a `where` touches: each resource, and each place of it. */
export function idsOf(where, map) {
    return placesByResource(where, map).flatMap(({ resource, places }) => [resource, ...places.filter((place) => place !== null)]);
}
/** The board's chats, as routing reads them. */
export function chatsToRoute(board) {
    return board.agents.map((agent) => ({
        line: agent.line,
        member: agent.member,
        session: agent.session,
        client: agent.client,
        open: agent.state !== 'ended',
        last: agent.last,
        now: agent.open.map((work) => work.where),
        before: agent.work.flatMap((work) => {
            const at = finishedAt(work);
            return at === null ? [] : [{ where: work.where, at }];
        }),
    }));
}
/** Whom the board sends a question to, ranked, as a question's `audience` stores it. */
export const routed = (board, ask, most) => route(ask, chatsToRoute(board), board.people, most, meetsOf(board, ask.about)).map(({ member, session, client }) => ({ member, session, client }));
