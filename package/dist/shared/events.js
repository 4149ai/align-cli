// The alignment event: the moment an agent's plan meets someone else's intent (docs/design/agent-recommendations.md,
// "The model I would build on"; docs/design/general-shape/SHAPE.md §1.6). It is never stored. It is worked
// out here from the entries that are. Activity and counts use these individual events.
// The canvas groups related outcomes separately in moments.ts.
//
// Whose word settled it is never blurred: a person's answer is `person`, a rule is `rule`, anything agents
// settled between them is `agents`, and what the board reads off the entries where no one said is `board`.
// What changed is labelled the same way: an agent's own words (`accept.did`, a check-out's summary), or the
// board's reading.
//
// The list of kinds stays open (the owner, 2026-12-18: "we want to keep thinking and expanding this list"): a
// new kind is one more reading below, with nothing new stored.
import { outcomeOf } from './board.js';
import { agentKey } from './delivery.js';
import { touchesMeet, workMerged } from './kinds/index.js';
import { whoseAnswer } from './words.js';
export const EVENT_KINDS = ['collision', 'changed-course', 'person-settled', 'agents-settled', 'answered', 'relied'];
// A chat can deliver a decision without being its speaker.
const personOf = ({ member, name }) => ({ member, name });
const partyOf = (author) => author.agent === undefined ? { member: author.member, name: author.name } : { member: author.member, name: author.name, agent: author.agent };
const workId = (board, id) => board.workRedirects.get(id) ?? id;
const usedOf = (board, work) => ('used' in work ? work.used ?? [] : []).map(id => workId(board, id));
const summaryOf = (work) => ('summary' in work ? work.summary : undefined);
const pairId = (a, b) => [a, b].sort().join(':');
/** Whether two pieces of work meet now: on a resource both touch, at parts its kind says meet. The one test of a collision. */
export const workMeets = (board, a, b) => touchesMeet(board, a.where, b.where).length > 0;
/**
 * The other agents whose open work meets this agent's open work now, each with the first such piece of
 * theirs. A chat that carries on from this one is the same asker, and is left out.
 */
export function meetingNow(board, key) {
    const agent = board.agents.find(each => each.key === key);
    if (agent === undefined)
        return [];
    return board.agents.flatMap(other => {
        if (other.line === agent.line)
            return [];
        const work = other.open.find(theirs => agent.open.some(mine => workMeets(board, mine, theirs)));
        return work === undefined ? [] : [{ agent: other, work }];
    });
}
/**
 * One event per question with an answer, of the strongest kind it has reached: person-settled, then
 * changed-course, then agents-settled, then answered (open). The agents settle on their own as fully as a
 * person does (the owner, 2026-12-18: "agents need to be able to act on their own"); a person's answer at
 * any time has the final say, and the event then says it overruled the agents.
 */
function questionEvent(board, thread) {
    // How the question ended is read once, for every reader (`outcomeOf`). A question its asker went on from
    // alone, or withdrew, is no moment of alignment; one still open is, once it has an answer.
    const outcome = outcomeOf(board, thread);
    const { question, current } = thread;
    if (outcome.is === 'withdrawn' || outcome.is === 'went-on')
        return null;
    const base = { id: question.id, on: question.id, about: question.body, ended: null, where: question.where ?? null };
    if (outcome.is === 'person') {
        const { answer } = outcome;
        const overruled = outcome.is === 'person' && outcome.before?.is === 'agreed';
        return {
            ...base, kind: 'person-settled', moment: answer.id,
            parties: [partyOf(question.author), personOf(answer.author)],
            word: 'person', settledBy: personOf(answer.author),
            changed: null, changedCourse: false, overruled, landed: null, open: false, at: answer.at,
        };
    }
    if (outcome.is === 'agreed') {
        const { answer, accepted } = outcome;
        return {
            ...base, kind: accepted.changedCourse === true ? 'changed-course' : 'agents-settled', moment: accepted.id,
            parties: [partyOf(question.author), partyOf(answer.author)], word: 'agents', settledBy: partyOf(answer.author),
            // What the asker did instead, in its own words.
            changed: accepted.did ? { text: accepted.did, whose: 'agent' } : null,
            changedCourse: accepted.changedCourse === true, overruled: false, landed: null, open: false, at: accepted.at,
        };
    }
    if (current === null)
        return null;
    return {
        ...base, kind: 'answered', moment: current.id, parties: [partyOf(question.author), partyOf(current.author)],
        word: null, settledBy: null, changed: null, changedCourse: false, overruled: false, landed: null, open: true, at: current.at,
    };
}
/**
 * The first question between two pieces of work that met: asked by either one's chat after they met,
 * naming the other's work or the other's agent in its references or recipients.
 */
function askedBetween(board, lineOf, a, b, since) {
    const names = (thread, other) => {
        const { question } = thread;
        if (question.references?.some(id => workId(board, id) === other.work.id || id === other.agent.entry?.id))
            return true;
        return question.asked.to === 'selected' && question.asked.recipients.some(r => lineOf.get(agentKey(r.member, r.session)) === other.agent.line);
    };
    return board.questions
        .filter(thread => thread.question.at >= since)
        .sort((x, y) => x.question.at.localeCompare(y.question.at))
        .find(thread => {
        const asker = lineOf.get(agentKey(thread.question.author.member, thread.question.author.agent.session));
        return (asker === a.agent.line && names(thread, b)) || (asker === b.agent.line && names(thread, a));
    });
}
/**
 * Two pieces of work of different chats that met, as the check-in that showed it recorded it (`met`, at
 * the time it was first shown), or as work merged onto the other while it was open. Open is its agent's
 * word that the work goes on; merged is git's (`workMerged`). Open while they still meet and either is open; then ended, in this order:
 * shaped, asked, went on, apart (`CollisionEnd`). Only `shaped` is an agent's word that it changed course.
 */
function collisions(board) {
    const works = new Map();
    for (const agent of board.agents)
        for (const work of agent.work)
            works.set(work.id, { work, agent });
    const openIds = new Set(board.agents.flatMap(agent => agent.open.map(work => work.id)));
    const lineOf = new Map(board.agents.map(agent => [agent.key, agent.line]));
    const made = new Map();
    // While both are open, two chats meeting on several pieces of work is one moment, under the first meeting.
    const openByChats = new Map();
    const pairs = new Set();
    const ordered = [...works.values()].flatMap(mine => (mine.work.met ?? []).map(met => ({ mine, met })))
        .sort((a, b) => a.met.at.localeCompare(b.met.at));
    for (const { mine, met } of ordered) {
        const theirs = works.get(workId(board, met.work));
        if (theirs === undefined || theirs.agent.line === mine.agent.line)
            continue;
        const id = pairId(mine.work.id, theirs.work.id);
        if (pairs.has(id))
            continue;
        pairs.add(id);
        const event = collision(board, lineOf, openIds, mine, theirs, met, id);
        const chats = pairId(mine.agent.line, theirs.agent.line);
        const first = event.open ? openByChats.get(chats) : undefined;
        if (first?.meeting && event.meeting) {
            first.meeting.pieces += 1;
            first.meeting.parts = [...new Set([...first.meeting.parts, ...event.meeting.parts])];
            continue;
        }
        if (event.open)
            openByChats.set(chats, event);
        made.set(id, event);
    }
    return { events: [...made.values()], pairs };
}
function collision(board, lineOf, openIds, mine, theirs, met, id) {
    const naming = [mine, theirs].find(each => usedOf(board, each.work).includes((each === mine ? theirs : mine).work.id));
    const asked = naming ? undefined : askedBetween(board, lineOf, mine, theirs, met.at);
    const eitherOpen = openIds.has(mine.work.id) || openIds.has(theirs.work.id);
    const ended = naming ? 'shaped'
        : asked ? 'asked'
            : !eitherOpen ? 'went on'
                : !workMeets(board, mine.work, theirs.work) ? 'apart'
                    : null;
    const summary = naming && summaryOf(naming.work);
    const changed = ended === 'shaped' ? (summary ? { text: summary, whose: 'agent' } : null)
        : ended === 'asked' ? { text: 'They took it to a question.', whose: 'board' }
            : ended === 'went on' ? { text: (workMerged(mine.work) && workMerged(theirs.work) ? 'Both merged' : 'Both went on') + '; neither named the other’s work.', whose: 'board' }
                : ended === 'apart' ? { text: 'Their work no longer meets: one narrowed it or moved on.', whose: 'board' }
                    : null;
    // The work that was about to act comes first: the one that named the other, where one did.
    const [first, second] = naming === theirs ? [theirs, mine] : [mine, theirs];
    return {
        kind: 'collision', id, moment: id, on: first.work.id, about: first.work.intent,
        parties: [partyOf(first.work.author), partyOf(second.work.author)],
        word: ended === null ? null : ended === 'shaped' || ended === 'asked' ? 'agents' : 'board',
        settledBy: naming ? partyOf(naming.work.author) : asked ? partyOf(asked.question.author) : null,
        changed, changedCourse: ended === 'shaped', overruled: false, ended,
        landed: naming?.work.id ?? asked?.question.id ?? null, open: ended === null,
        where: first.work.where, at: met.at,
        ...(ended === null && {
            meeting: {
                parts: touchesMeet(board, first.work.where, second.work.where).flatMap(each => each.parts),
                doing: [first.work.intent, second.work.intent],
                pieces: 1,
            },
        }),
    };
}
/**
 * Finished work that relied on someone else's answer, note, rule or work, as its agent said at check-out
 * (`used`). An answer to a question its own chat asked is already that question's event, and work it met
 * is already their collision's.
 */
function relied(board, pairs) {
    const answers = new Map(board.questions.flatMap(thread => thread.answers.map(answer => [answer.id, { answer, thread }])));
    const notes = new Map(board.notes.map(note => [note.id, note]));
    const rules = new Map(board.rules.map(rule => [rule.id, rule]));
    const works = new Map(board.agents.flatMap(agent => agent.work.map(work => [work.id, work])));
    const lineOf = new Map(board.agents.map(agent => [agent.key, agent.line]));
    const lineOfAuthor = (author) => author.agent && lineOf.get(agentKey(author.member, author.agent.session));
    const out = [];
    for (const agent of board.agents) {
        for (const work of agent.work) {
            const sources = usedOf(board, work).flatMap((id) => {
                const got = answers.get(id);
                if (got)
                    return lineOfAuthor(got.thread.question.author) === agent.line ? [] : [{ author: got.answer.author, word: whoseAnswer(got.answer) === 'person' ? 'person' : 'agents' }];
                const note = notes.get(id);
                if (note)
                    return [{ author: note.author, word: 'agents' }];
                const rule = rules.get(id);
                if (rule)
                    return [{ author: rule.author, word: 'rule' }];
                const other = works.get(id);
                return other && !pairs.has(pairId(work.id, id)) ? [{ author: other.author, word: 'agents' }] : [];
            }).filter(source => source.word !== 'agents' || lineOfAuthor(source.author) !== agent.line);
            if (sources.length === 0)
                continue;
            const settling = sources.find(source => source.word === 'person') ?? sources.find(source => source.word === 'rule');
            const parties = [partyOf(work.author)];
            for (const { author, word } of sources) {
                const speaker = word === 'person' ? personOf(author) : partyOf(author);
                if (!parties.some(party => party.member === speaker.member && party.agent?.session === speaker.agent?.session))
                    parties.push(speaker);
            }
            const summary = summaryOf(work);
            out.push({
                kind: 'relied', id: work.id, moment: work.id, on: work.id, about: work.intent, parties,
                word: settling?.word ?? 'agents', settledBy: settling?.word === 'person' ? personOf(settling.author) : settling ? partyOf(settling.author) : null,
                changed: summary ? { text: summary, whose: 'agent' } : null, changedCourse: false, overruled: false, ended: null,
                landed: work.id, open: false, where: work.where, at: work.changed,
            });
        }
    }
    return out;
}
/** Every alignment event on the board, oldest first. A moment with nothing to settle (no answer, no meeting, nothing used) makes none. */
export function eventsOf(board) {
    const { events: met, pairs } = collisions(board);
    const events = [
        ...board.questions.flatMap(thread => questionEvent(board, thread) ?? []),
        ...met,
        ...relied(board, pairs),
    ];
    return events.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}
/** The Monday, in UTC, of the week `at` falls in: what a weekly count is keyed by. */
export function weekOf(at) {
    const day = new Date(at.slice(0, 10) + 'T00:00:00Z');
    day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
    return day.toISOString().slice(0, 10);
}
/**
 * Events per person per week, by the person whose agent was about to act; by default the weekly figure
 * (SHAPE.md §1.6), which counts only what an agent said: an accept that changed course, and a collision
 * where one named the other's work. The board's readings are shown and never counted. The recap is built later.
 */
export function countByWeek(events, counts = (event) => event.changedCourse) {
    const out = new Map();
    for (const event of events) {
        if (!counts(event))
            continue;
        const member = event.parties[0].member;
        const weeks = out.get(member) ?? new Map();
        const week = weekOf(event.at);
        weeks.set(week, (weeks.get(week) ?? 0) + 1);
        out.set(member, weeks);
    }
    return out;
}
/**
 * What happened, as one plain sentence for someone who has read nothing else: the canvas card's middle line,
 * and what the stream's marked row says, so that the two never differ. One template per kind. Names are the
 * reader's (`name`), since only the reader knows the member list and each agent's program.
 */
export function sentenceOf(event, name) {
    // A closing quotation that ends in its own stop needs no second one.
    return templateOf(event, name).replace(/([?!.…])”\.$/, '$1”');
}
function templateOf(event, name) {
    const [first, second] = event.parties;
    const a = first ? name(first) : 'An agent';
    const b = second ? name(second) : 'another agent';
    const by = event.settledBy ? name(event.settledBy) : b;
    const on = onWhat(event);
    const asked = quoted(event.about);
    switch (event.kind) {
        case 'collision': {
            if (event.ended === 'shaped')
                return `${a} built on ${b}’s work after both were at work on ${on}.`;
            if (event.ended === 'asked')
                return `${by} asked ${by === a ? b : a} about ${on} after both were at work on it.`;
            if (event.ended === 'went on')
                return `${a} and ${b} both ${event.changed?.text.startsWith('Both merged') ? 'merged' : 'finished'} work on ${on}; neither said it took the other’s into account.`;
            if (event.ended === 'apart')
                return `${a} and ${b} were both at work on ${on}; their work no longer meets.`;
            return `${a} and ${b} are both at work on ${on}.`;
        }
        case 'changed-course':
            return `${a} changed course after ${b} answered` + (event.changed ? `: ${lowerFirst(firstClause(event.changed.text))}.` : '.');
        case 'person-settled':
            return `${by} answered a question from ${a}` + (event.overruled ? ', over what the agents had agreed' : '') + `: ${asked}.`;
        case 'agents-settled':
            return `${a} took ${b}’s answer to its question: ${asked}.`;
        case 'answered':
            return `${b} answered a question from ${a}: ${asked}.`;
        case 'relied': {
            if (event.word === 'rule')
                return `${a} finished ${quoted(event.about)}, following a board rule.`;
            const others = event.parties.length > 2 ? ` and ${event.parties.length - 2} more` : '';
            return `${a} finished ${quoted(event.about)}, relying on what ${b}${others} said.`;
        }
        default:
            return `${a} and ${b}: ${quoted(event.about)}.`;
    }
}
/** Where a moment happened, shortly: the last name of the first part, and how many more. */
function onWhat(event) {
    const parts = event.meeting?.parts ?? event.where?.flatMap(touch => touch.parts) ?? [];
    if (parts.length === 0)
        return 'the same thing';
    const last = parts[0].replace(/\/\*\*$/, '').split('/').filter(Boolean).pop() ?? parts[0];
    return parts.length === 1 ? last : `${last} and ${parts.length - 1} more`;
}
/** Text in quotation marks, on one line and short. */
function quoted(text) {
    const line = text.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
    return '“' + (line.length > 72 ? line.slice(0, 71).replace(/\s+\S*$/, '') + '…' : line) + '”';
}
const firstClause = (text) => text.split(/[;.](\s|$)/)[0].trim();
// "Dropped the art" reads on after a colon as "dropped the art"; "API calls" keeps its capital.
const lowerFirst = (text) => /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
