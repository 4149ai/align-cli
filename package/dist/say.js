// How the client names people, agents, places, questions and answers in what an agent reads: the
// briefing, the news and every tool's reply say them the same way. Whose words an answer is is said
// on every answer, so that an agent's words never pass for a person's (AGENTS.md, "Human intent
// outranks agent output").
import { agentKey, ago, mayAccept, originalCheckout, askedOfPerson, lineOf, lineOfChat, marked, oneLine, partSaid, quoted, some, whoseAnswer, wokenNow, needsReply, threadLabel } from './shared/index.js';
export const PRODUCT_NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', agent: 'an agent' };
export const productName = (client) => PRODUCT_NAMES[client] ?? oneLine(client);
/** `plain` for a chat whose call runs in no repository. */
export const plainOf = (here) => (here.at === null ? { plain: true } : {});
// ---- Who wrote what
export const personOf = (board, uid) => board.people.find((each) => each.uid === uid);
export const rolesOf = (board, uid) => {
    const roles = personOf(board, uid)?.roles ?? [];
    return roles.length > 0 ? ` (${oneLine(personOf(board, uid).name)}: ${roles.map(oneLine).join(', ')})` : '';
};
/** "Claude Code agent", "Codex agent", or "agent" for one Align cannot tell. */
export const agentWord = (client) => (client === 'agent' ? 'agent' : `${productName(client)} agent`);
export const nameOf = (board, uid, kept) => oneLine(personOf(board, uid)?.name ?? `${kept} (left)`);
/** Whether a chat is this one or on its line: one it carries on from, as after /clear, is this chat too. */
export const ownLine = (board, me, member, session) => member === me.member && (session === me.session || lineOfChat(board, member, session) === lineOfChat(board, me.member, me.session));
/** An agent, as the briefing names it. One of this person's own is "your person's other agent"; this chat, and one it carries on from, "you". */
export function who(board, me, author) {
    const name = nameOf(board, author.member, author.name);
    if (author.agent === undefined)
        return author.member === me.member ? 'your person, on the site' : `${name}, on the site`;
    if (author.member === me.member)
        return ownLine(board, me, author.member, author.agent.session) ? 'you' : `your person's other ${agentWord(author.agent.client)}`;
    return `${name}'s ${agentWord(author.agent.client)}${rolesOf(board, author.member)}`;
}
/** The same, to start a sentence. */
export const Who = (board, me, author) => {
    const said = who(board, me, author);
    return said.charAt(0).toUpperCase() + said.slice(1);
};
/** Text an agent wrote that may have several lines, under its item, each line marked. */
const indented = (text) => marked(text).split('\n').map((line) => '    ' + line).join('\n');
export const referencesSaid = (links) => links?.length ? '\n    References\n' + indented(links.join('\n')) : '';
/** A line's details, under the line already said: nothing where it has none. */
export const detailsSaid = (details) => (details === undefined ? '' : '\n' + indented(details));
/** A question with no current answer: none came, or its asker replied that the one that came does not settle it. */
export const noAnswerSaid = (each) => {
    const last = each.replies.at(-1);
    return last === undefined ? 'No answer yet.' : `No answer settles it yet: its asker replied to the one that came, ${quoted(last.body)}`;
};
/** A post: its line, then its details beneath it (2026-12-16), then its links. The line is never given alone. */
export const body = (text, links, details) => indented(details === undefined ? text : `${text}\n\n${details}`) + referencesSaid(links);
/** The people of the board as an agent reads them: "Dana (owner, design), Eli". */
export const peopleSaid = (board) => some(board.people.map((person) => {
    const said = [...(person.level === 'owner' ? ['owner'] : []), ...person.roles.map(oneLine)];
    return `${oneLine(person.name)}${said.length > 0 ? ` (${said.join(', ')})` : ''}`;
}), 12);
// ---- Questions and answers
/** Whom a question was asked of: "of Cleo by name" (a decision), "of your person's agents", "of whoever carries design", "of everyone". */
export function askedOf(board, me, question) {
    const asked = question.asked;
    switch (asked.to) {
        // person: is a person's agents; with a decision, the person too (2026-12-18).
        case 'person': return question.needs === 'decision'
            ? (asked.person.member === me.member ? 'of your person by name' : `of ${nameOf(board, asked.person.member, asked.person.name)} by name`)
            : (asked.person.member === me.member ? "of your person's agents" : `of ${nameOf(board, asked.person.member, asked.person.name)}'s agents`);
        case 'role': return `of whoever carries the role ${quoted(asked.role)}`;
        case 'selected': return 'of ' + asked.recipients.length + ' selected agent' + (asked.recipients.length === 1 ? '' : 's') + ', one reply each';
        case 'everyone': return 'of everyone on the board';
        // Push 2 (the questions session) routes and words a question asked of a subject.
        case 'subject': return asked.on === undefined ? `of whoever works on ${some((question.where ?? []).flatMap((touch) => touch.parts.length > 0 ? touch.parts.map((part) => partSaid(board, touch.resource, part).replace(/\/\*\*$/, '')) : [board.resources.find((each) => each.id === touch.resource)?.title ?? 'something no longer on the board']).map(oneLine), 3) || 'where it was asked'}` : `of whoever works on ${some(asked.on.map((id) => quoted(board.places.find((place) => place.id === id)?.name ?? board.resources.find((each) => each.id === id)?.title ?? 'something no longer on the board')), 3)}`;
    }
}
/** Whom a waiting question waits on: "It waits on Cleo." Or, when it names nobody there: "It waits on everyone: asked "legal", which nobody carries." */
export function waitsSaid(board, me, each) {
    if (!needsReply(each))
        return '';
    if (each.question.asked.to === 'selected') {
        const rows = board.deliveries.get(each.question.id) ?? [];
        const line = lineOfChat(board, me.member, me.session);
        const mine = rows.find(r => r.line === line);
        if (mine && mine.stage !== 'Answered') {
            const read = JSON.stringify({ id: each.question.id, act: 'read' });
            const receipt = mine.stage === 'Acknowledged' ? 'You acknowledged it. A reply is still due.'
                : `If you need time, acknowledge first with ask ${read}. That leaves the question open.`;
            return `For you. Reply independently with answer. ${receipt}`;
        }
        const answered = rows.filter(r => r.stage === 'Answered').length;
        return rows.length === 1 ? 'Waiting for the selected agent to reply.'
            : answered + ' of ' + rows.length + ' selected agents have answered. Each should reply independently.';
    }
    if (each.question.sourceVersion && !each.attention.on.length)
        return 'Waiting for an eligible agent. The fact is unverified.';
    const why = each.attention.why === null ? '' : `: ${oneLine(each.attention.why)}`;
    // The chat whose turn it is (wokenNow) is told so, with the call to make.
    const turn = wokenNow(board, each);
    const yours = turn !== null && turn.member === me.member && turn.session === me.session;
    const answerCall = `answer what you know, as your own: answer ${JSON.stringify({ id: each.question.id, answer: '<what you know>' })}`;
    const nameOfUid = (uid) => (uid === me.member ? 'your person' : nameOf(board, uid, 'A member'));
    // A question of fact goes to its people's agents, and never waits on a person (askedOfPerson).
    const one = each.attention.on === 'everyone' ? me.member : each.attention.on[0];
    if (one === undefined || !askedOfPerson(each, one)) {
        if (yours)
            return `It is for you: ${answerCall}`;
        return each.attention.on === 'everyone' ? `It is for everyone's agents${why}.` : `It is for ${some(each.attention.on.map((uid) => `${nameOfUid(uid)}'s agents`), 5)}.`;
    }
    // An agent's answer stands under a decision, which still shows to its people: the asker may accept it, and a person's word overrules it.
    const still = (each.current === null ? '' : " An agent's answer is under it: its asker may accept it, and a person's word, if one comes, overrules it.")
        + (yours ? ` Meanwhile it is for you: ${answerCall}` : '');
    if (each.attention.on === 'everyone')
        return `It waits on everyone${why}.${still}`;
    return `It ${each.current === null ? 'waits' : 'still waits'} on ${some(each.attention.on.map(nameOfUid), 5)}.${still}`;
}
/**
 * Whose words an answer is. A person's, typed on the site; a person's, given by their agent; or an
 * agent's own, which is information and never a person's word.
 */
export function whoseSaid(board, me, answer) {
    const person = answer.author.member === me.member ? 'your person' : nameOf(board, answer.author.member, answer.author.name);
    if (answer.author.agent === undefined)
        return `${person}'s own words, typed on the site`;
    const by = who(board, me, answer.author);
    if (whoseAnswer(answer) === 'person')
        return `${person}'s words, given by ${by}`;
    return by === 'you' ? "your own words as an agent: information, not a person's word" : `an agent's own words, from ${by}: information, not a person's word`;
}
/**
 * A person's words answering a question asked of someone else by name say so: "asked of Cleo". Any
 * person's words answer it (`closes`); the line keeps whom it asked in view.
 */
function askedOfOther(board, me, answer) {
    const question = board.questions.find((each) => each.question.id === answer.parent)?.question;
    if (question === undefined || question.asked.to !== 'person' || whoseAnswer(answer) !== 'person' || answer.author.member === question.asked.person.member)
        return '';
    const asked = question.asked.person.member;
    return `, though it was asked of ${asked === me.member ? 'your person' : nameOf(board, asked, question.asked.person.name)}`;
}
/** The accept that counts on an answer's question, where it names this answer. */
const acceptOn = (board, answer) => {
    const accepted = board.questions.find((each) => each.question.id === answer.parent)?.accepted ?? null;
    return accepted !== null && accepted.answer === answer.id ? accepted : null;
};
/** Who accepted an answer: "you", or "its asker, Ana's Claude Code agent". */
const acceptedBy = (board, me, accepted) => {
    const by = who(board, me, accepted.author);
    return by === 'you' ? 'you' : `its asker, ${by}`;
};
/** An answer in one line: whose words, when, whether its asker accepted it, its id. */
export const answerLine = (board, me, answer) => {
    const accepted = acceptOn(board, answer);
    return `In ${whoseSaid(board, me, answer)}${askedOfOther(board, me, answer)}, ${ago(answer.at, new Date(board.now))}${accepted === null ? '' : `, accepted by ${acceptedBy(board, me, accepted)}`}. id ${answer.id}`;
};
/**
 * An answer: whose words, when, its id, then its words, each line marked; and, where its asker accepted
 * it, when, whether that changed its course, and what it did with it, in the agent's own words.
 */
export const answerSaid = (board, me, answer) => {
    const accepted = acceptOn(board, answer);
    const when = accepted === null ? '' : ago(accepted.at, new Date(board.now));
    const did = accepted === null ? ''
        : acceptedBy(board, me, accepted) === 'you'
            ? `\n    You accepted it, ${when}${accepted.changedCourse ? ', and it changed your course' : ''}.${accepted.did === undefined ? '' : ` What you did: ${quoted(accepted.did)}`}`
            : `\n    Its asker, ${who(board, me, accepted.author)}, accepted it, ${when}${accepted.changedCourse ? ', and it changed its course' : ''}.${accepted.did === undefined ? '' : ` What it did, in its own words: ${quoted(accepted.did)}`}`;
    const citations = answer.cites.map(id => {
        const rule = board.rules.find(r => r.id === id);
        return rule ? `\n    Cites rule ${rule.number}, id ${id}.` : `\n    Cited rule unavailable, id ${id}.`;
    }).join('');
    return `${answerLine(board, me, answer)}\n${body(answer.body, answer.references, answer.details)}${citations}${did}${referencesSaid(accepted?.references)}`;
};
/** "One more agent wants it answered.", "You joined it." with how many others, or nothing. */
function wantsSaid(board, me, each) {
    const mine = lineOfChat(board, me.member, me.session);
    const others = each.wants.filter((key) => lineOf(board, key) !== mine).length;
    const joined = others < each.wants.length;
    if (each.wants.length === 0)
        return '';
    if (!joined)
        return `\n    ${others === 1 ? 'One more agent wants' : `${others} more agents want`} it answered.`;
    return `\n    You joined it${others === 0 ? '' : `, and ${others === 1 ? 'one more agent wants' : `${others} more agents want`} it answered too`}.`;
}
export function conflictSaid({ conflict }) {
    if (!conflict)
        return [];
    const { first, second } = conflict;
    return ['    Conflicting sources reported by the asker:',
        ...[first, second].map(side => '    ' + quoted(side.source + ' — ' + side.claim))];
}
export function lateHint(board, me, thread, answer) {
    const q = thread.question;
    if (!q.work || thread.current?.id !== answer.id || thread.accepted?.answer === answer.id ||
        mayAccept(board, thread, answer, lineOfChat(board, me.member, me.session)) !== 'yes')
        return '';
    const work = originalCheckout(board, thread);
    if (!work || work.used?.includes(answer.id))
        return '';
    return ' Only if it affected that finished work: ask ' + JSON.stringify({ act: 'accept', id: answer.id, work: work.id, did: '<what you did differently>' });
}
/**
 * A question in full: who asked, of whom, when and its id; its words; what its asker went with;
 * how many more want it; and its current answer, where it has one and `answer` is not false.
 */
export function questionSaid(board, me, each, { answer = true } = {}) {
    const { question } = each;
    const now = new Date(board.now);
    // To the asking line itself (this chat, or one that carries it on), its own question says "you".
    const asker = question.author.member === me.member && lineOf(board, agentKey(question.author.member, question.author.agent.session)) === lineOfChat(board, me.member, me.session);
    const late = answer && each.current ? lateHint(board, me, each, each.current) : '';
    const touch = question.sourceVersion && question.where?.[0];
    const source = touch && board.resources.find(r => r.id === touch.resource);
    const went = question.goingWith === undefined || each.status === 'settled' ? []
        : [`    ${each.status === 'ended' ? (asker ? 'You went on with' : 'Its asker went on with') : asker ? 'You go with, meanwhile' : 'Its asker goes with, meanwhile'}: ${quoted(question.goingWith)}`];
    return [
        `${asker ? 'You' : Who(board, me, question.author)} asked ${askedOf(board, me, question)}, ${ago(question.at, now)}${each.edited ? ', and changed it after an answer came' : ''}. id ${question.id}`,
        body(question.body, question.references, question.details),
        ...(source && touch ? [
            '    Source ' + quoted(source.title + (touch.parts.length ? ' > ' + partSaid(board, source.id, touch.parts[0]) : '')) +
                '. Verify with your access. Share only board-safe facts with source and date. If restricted, use unavailable.'
        ] : []),
        '    ' + threadLabel(each) + (late ? '.' + late : each.status === 'discussing' && !needsReply(each)
            ? (asker && each.current !== null ? `. Accept or reply with the answer's id, ${each.current.id}. To go on with your plan, use the question's id, ${question.id}. A person can decide.` : '. The asking agent can choose a response. A person can decide.') : ''),
        ...conflictSaid(question),
        ...went,
    ].join('\n') + wantsSaid(board, me, each) + (answer && each.current !== null ? `\n    ${each.status === 'settled' ? 'Answer' : 'Suggestion'}: ${answerSaid(board, me, each.current).replace(/\n/g, '\n  ')}` : '');
}
// ---- Rules
/**
 * How a rule came to be, for an agent to read as exactly that: who settled it and how (on the site, or
 * said to an agent), who reworded it, and where its words began. Who
 * settled it is always the rule's first entry's: an edit never changes it.
 */
export function ruleHow(board, me, rule) {
    const now = new Date(board.now);
    const person = rule.author.member === me.member ? 'your person' : nameOf(board, rule.author.member, rule.author.name);
    const parts = [rule.cameFrom.how === 'file'
            ? `imported by an agent from ${rule.cameFrom.file}, ${ago(rule.at, now)}`
            : `settled by ${person}${rule.author.agent === undefined ? ' on the site' : ', said to an agent'}, ${ago(rule.at, now)}`];
    if (rule.edited !== null)
        parts.push(`reworded by ${who(board, me, rule.edited)}, ${ago(rule.edited.at, now)}`);
    const from = rule.cameFrom;
    if (from.how === 'answer') {
        const words = (said) => (said === 'person' ? `${person}'s answer, in ${person}'s words,` : "an agent's answer, in the agent's own words,");
        parts.push(from.held ? `it began as ${words(from.words)} to ${quoted(from.asked)}` : `it began as ${words(from.recorded.words)} to ${quoted(from.recorded.asked)}, no longer on the board`);
    }
    else if (from.how === 'note') {
        parts.push(from.held ? `it began as a note from ${who(board, me, from.author)}, id ${from.note}` : 'it began as a note no longer on the board');
    }
    return parts.join('; ');
}
/** A rule in full: its number, how it came to be, its id, then its words, each line marked. */
export const ruleSaid = (board, me, rule) => `Rule ${rule.number}, ${ruleHow(board, me, rule)}. id ${rule.id}\n${body(rule.body)}`;
