// What an agent may do with a question, and whom its `to` names.
// The client calls these and says what they
// decide; the site can call the same.
import { sameReferences } from './references.js';
import { newestFirst } from './board.js';
import { agentKey, keyOf } from './delivery.js';
import { LIMITS } from './limits.js';
import { lineOf } from './views.js';
/** Two names as people read them: one Unicode form, case and outer spaces aside. */
const same = (a, b) => a.normalize('NFC').trim().toLowerCase() === b.normalize('NFC').trim().toLowerCase();
/**
 * The members an agent means by a name: those whose name on the member list is it; with none, those
 * whose email is it. Case and outer spaces aside. More than one means the name does not say whom.
 */
function membersCalled(people, members, name) {
    const byName = people.filter((person) => {
        const listed = members.find((each) => each.uid === person.uid);
        return listed?.name != null ? same(listed.name, name) : same(person.name, name);
    });
    if (byName.length > 0)
        return byName;
    return people.filter((person) => {
        const email = members.find((each) => each.uid === person.uid)?.email;
        return email != null && same(email, name);
    });
}
/** The roles people carry, each once whatever its case, with who carries it, in the order of the people. */
export function rolesCarried(people) {
    const out = [];
    for (const person of people) {
        for (const role of person.roles) {
            const found = out.find((each) => same(each.role, role));
            if (found === undefined)
                out.push({ role, people: [person] });
            else if (!found.people.includes(person))
                found.people.push(person);
        }
    }
    return out;
}
/**
 * Whom `to` names. A person (their agents, and with a decision them too), by their name on the member list, else their email:
 * none or several is not asked. A role is asked as people carry it; one nobody carries is still asked
 * as written, and waits on everyone (`waitsOn`).
 */
export function addressed(board, members, to) {
    if ('everyone' in to)
        return { ok: true, asked: { to: 'everyone' }, nobody: false };
    if ('role' in to) {
        const role = to.role.normalize('NFC').trim();
        if (role === '' || role.length > LIMITS.role || role.toLowerCase() === 'owner')
            return { ok: false, why: 'not-a-role', role };
        const carried = rolesCarried(board.people).find((each) => same(each.role, role));
        return { ok: true, asked: { to: 'role', role: carried?.role ?? role }, nobody: carried === undefined };
    }
    const name = to.person;
    const matched = membersCalled(board.people, members, name);
    if (matched.length !== 1)
        return { ok: false, why: matched.length === 0 ? 'nobody-called' : 'several-called', name, matched };
    const person = { member: matched[0].uid, name: matched[0].name.slice(0, LIMITS.memberName) };
    return { ok: true, asked: { to: 'person', person }, nobody: false };
}
/** A chat's line, as the board knows it: itself, or the earliest chat it carries on from. */
export const lineOfChat = (board, member, session) => lineOf(board, agentKey(member, session));
/** The questions a chat's line asked, and those it joined (`want`), withdrawn ones aside. */
export function questionsOf(board, line) {
    const live = board.questions.filter((each) => each.status !== 'withdrawn');
    return {
        asked: live.filter((each) => lineOf(board, keyOf(each.question)) === line),
        joined: live.filter((each) => lineOf(board, keyOf(each.question)) !== line && each.wants.some((key) => lineOf(board, key) === line)),
    };
}
/** Whether two questions say the same: their words, white space and case aside. */
const sameWords = (a, b) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();
export function sameRecipients(a, b) {
    const keys = new Set(a.map(r => agentKey(r.member, r.session)));
    return a.length === b.length && b.every(r => keys.has(agentKey(r.member, r.session)));
}
/** Compare the audience independently of the order in which the sender listed it. */
function sameAddressee(a, b) {
    switch (a.to) {
        case 'selected': return b.to === 'selected' && sameRecipients(a.recipients, b.recipients);
        case 'role': return b.to === 'role' && same(a.role, b.role);
        case 'everyone': return b.to === 'everyone';
        case 'subject': return b.to === 'subject' && (a.on ?? []).length === (b.on ?? []).length && (a.on ?? []).every((id) => (b.on ?? []).includes(id));
        default: return a.to === b.to && 'person' in b && a.person.member === b.person.member;
    }
}
/**
 * The save-once guard for a question: one this line asked already, with these words and references for these people,
 * and not withdrawn. Asked again (a reply was lost, or the agent forgot), it is the same question.
 */
export const askedAlready = (board, line, body, asked, references) => questionsOf(board, line).asked.find((each) => sameWords(each.question.body, body) && sameAddressee(each.question.asked, asked) && sameReferences(each.question.references, references));
/**
 * Whether a chat may change a question to other words: only the chat that asked it or one in its line,
 * as for a reply and an accept, since a rewording is the asking line's act on it (board.ts, how a
 * question ends); only while it is not withdrawn, holds no answer and nobody else has joined it. After
 * that it is withdrawn and asked again, so that no answer or join is left under words it was not given for.
 */
export function mayChange(board, question, member, line) {
    if (question.question.author.member !== member)
        return 'not-yours';
    if (lineOf(board, keyOf(question.question)) !== line)
        return 'other-chat';
    if (question.status === 'withdrawn')
        return 'withdrawn';
    if (question.answers.length > 0)
        return 'answered';
    // Another agent joined it as it was worded: changing it would change what they want answered.
    return question.wants.length > 0 ? 'joined' : 'yes';
}
/** Whether a member may withdraw a question: its asker's person, once. */
export const mayWithdraw = (question, member) => question.question.author.member !== member ? 'not-yours' : question.status === 'withdrawn' ? 'withdrawn' : 'yes';
/**
 * Whether a chat may join a question with `same_as`: not its own line's, nor one withdrawn. One it
 * joined already is the same join again. One already answered may be joined: the want is saved and
 * the answer given.
 */
export function mayJoin(board, question, line) {
    if (lineOf(board, keyOf(question.question)) === line)
        return 'own';
    if (question.status === 'withdrawn')
        return 'withdrawn';
    return question.wants.some((key) => lineOf(board, key) === line) ? 'joined' : 'yes';
}
/**
 * Whether a chat may accept an answer: only to a question its line asked and has not
 * withdrawn, and never an answer its own line wrote. It is held here, when the accept is written and
 * the chat's line is known; readers count an accept from any chat of the asker's person
 * (`choicesOf`), since a chat's line is known only while its `agent` entry is kept.
 */
export function mayAccept(board, question, answer, line) {
    if (question.status === 'withdrawn')
        return 'withdrawn';
    if (lineOf(board, keyOf(question.question)) !== line)
        return question.wants.some((key) => lineOf(board, key) === line) ? 'joined' : 'not-yours';
    return answer.author.agent !== undefined && lineOf(board, agentKey(answer.author.member, answer.author.agent.session)) === line ? 'own' : 'yes';
}
/**
 * Whether an agent's answer would count: in an agent's own words, from the line that asked, it never
 * does (`currentAnswer`), so it is not saved. Its person's words, given by that agent, do count.
 */
export const ownAnswerCounts = (board, question, line, voice) => voice === 'person' || lineOf(board, keyOf(question.question)) !== line;
/**
 * Usage is evidence of a choice only on the asker's unresolved discussion.
 * A handoff that used competing responses cannot tell us which one won.
 */
export function checkoutChoices(board, line, used) {
    const ids = new Set(used);
    return board.questions.flatMap(thread => {
        if (thread.status !== 'discussing' || !('choose' in thread.attention))
            return [];
        const replies = thread.answers.filter(answer => ids.has(answer.id));
        const answer = replies[0];
        if (replies.length !== 1 || !answer || mayAccept(board, thread, answer, line) !== 'yes')
            return [];
        return [{ question: thread.question.id, answer: answer.id }];
    });
}
// ---- Roles, which a question to a role needs someone to carry
/**
 * A member's roles as an agent gives them, "engineering, product": each once whatever its case, the
 * first spelling kept. Or why they cannot be: more than four, one too long, or "owner", a level.
 */
export function rolesGiven(text) {
    const roles = [];
    for (const each of text.split(',').map((role) => role.normalize('NFC').trim()).filter((role) => role !== '')) {
        if (each.toLowerCase() === 'owner')
            return { ok: false, why: '"owner" is not a role: it is a level, which the board\'s owner has.' };
        if (each.length > LIMITS.role)
            return { ok: false, why: `A role is at most ${LIMITS.role} characters, and ${JSON.stringify(each)} is ${each.length}.` };
        if (!roles.some((role) => same(role, each)))
            roles.push(each);
    }
    return roles.length > LIMITS.roles ? { ok: false, why: `A person carries at most ${LIMITS.roles} roles, and ${roles.length} were given.` } : { ok: true, roles };
}
/**
 * A member's one profile: the newest of theirs, whoever of theirs wrote it, rewritten in place; a
 * member with none gets a new one. An older profile of theirs no longer counts (`boardOf`).
 */
export const ownProfile = (entries, member) => entries.filter((entry) => entry.t === 'member' && entry.author.member === member).sort(newestFirst)[0];
