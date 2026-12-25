// ask: "I need this; meanwhile I go with this." The agent says what it needs and, if it likes, of whom;
// the board finds who (shared's routing.ts) and stores them, ranked, as the question's audience, so
// every computer reads the same order and wakes one chat at a time. One question, tracked until it
// ends: no open-ended chat. With `needs: 'heads-up'` it is news, a notice, and takes no reply.
// A follow-up names one id and one act: join a question it needs too; reword its own unanswered one;
// withdraw its question or its answer; accept an answer to its question, or, given the question's own
// id, go on with its interim, which ends it; mark read a question or notice put to it. The rules are
// shared's (`addressed`, `askedAlready`, `mayJoin`, `mayChange`, `mayWithdraw`, `mayAccept`); this
// file makes the entry and says the reply. Every refusal gives the call to make instead, in full.
import { createHash } from 'node:crypto';
import { LIMITS, REPLIES_MOST, originalCheckout, sameRecipients, addressed, askedAlready, askedBefore, boardOf, cutTo, idsOf, isId, lineOfChat, mayAccept, mayChange, mayJoin, mayWithdraw, meetsOf, partsMeet, named, newId, oneLine, outcomeOf, quoted, rolesCarried, routed, some, whoseAnswer, threadLabel, needsReply, sameReferences, wokenNow } from './shared/index.js';
import { routeReaders } from './resources/verified.js';
import { uncoveredSaid } from './uncovered.js';
import { letsIn } from './resources/addresses.js';
import { failed, isReply, meOf, openCall, readBoard, readGiven, openWorkOf, whereOfWork, withNews } from './call.js';
import { acknowledge, resolveRecipients } from './delivery.js';
import { authorFor } from './on-board.js';
import { resolveReferences } from './references.js';
import { agentWord, answerSaid, askedOf, body, nameOf, noAnswerSaid, peopleSaid, waitsSaid, whoseSaid } from './say.js';
import { sameWords } from './things.js';
import { ASK_ACTIONS, toolNamed } from './tool-table.js';
import { put, withWritten } from './write.js';
const TOOL = toolNamed('ask');
const NOT_SAVED = 'NOT SAVED';
/** The call to make instead, in full. */
const instead = (call) => `Call instead: ask ${JSON.stringify(call)}`;
/** `to` as the board reads it, or what is wrong with it. */
function targetOf(to) {
    const forms = to.map((each) => each.trim());
    const prefixed = (prefix) => forms.filter((each) => each.toLowerCase().startsWith(prefix)).map((each) => each.slice(prefix.length).trim());
    const readers = prefixed('reader:');
    const agents = prefixed('agent:'), on = prefixed('on:'), roles = prefixed('role:'), persons = prefixed('person:');
    if (readers.length || (roles.length && on.length)) {
        if (readers.length > 1 || roles.length > 1 || on.length > 1 || roles.length + readers.length + on.length !== forms.length ||
            roles.includes('') || on.includes('') || (readers.length && !/^[A-Za-z0-9_-]{43}$/.test(readers[0]))) {
            return 'Use one reader address from find or one exact source with one role.';
        }
        return { reader: readers[0] ?? '', ...(roles[0] && { role: roles[0] }), ...(on[0] && { source: on[0] }) };
    }
    const everyone = forms.filter((each) => each.toLowerCase() === 'everyone').length;
    const unknown = forms.length - agents.length - on.length - roles.length - persons.length - everyone;
    if (unknown > 0) {
        const bad = forms.find((each) => !/^(agent|on|role|person):/i.test(each) && each.toLowerCase() !== 'everyone');
        return `to takes on:<place or resource>, role:<role>, person:<name>, everyone, or agent:<id>, and ${quoted(bad)} is none of those.`;
    }
    if ([...agents, ...on, ...roles, ...persons].some((each) => each === ''))
        return 'Each to names something after its colon, as in "role:design".';
    const kinds = [agents.length, on.length, roles.length, persons.length, everyone].filter((n) => n > 0).length;
    if (kinds > 1 || roles.length > 1 || persons.length > 1 || everyone > 1)
        return 'to asks one of: whoever works on some places or resources (on:, repeated), some agents (agent:, repeated), one role, one person, or everyone. Not several of those.';
    if (agents.length > 0)
        return agents.some((id) => !isId(id)) ? 'agent: takes an agent\'s id, as find with kind agents gives it.' : { agents };
    if (on.length > 0)
        return { on };
    if (roles.length > 0)
        return { role: roles[0] };
    if (persons.length > 0)
        return { person: persons[0] };
    return { everyone: true };
}
// Match the complete set of resources and paths, including exclusions. The routing
// preview can drop paths and the checkout's Git metadata can change between attempts.
function retryScope(where = []) {
    const scope = where.map(({ resource, parts }) => [resource, [...new Set(parts)].sort()])
        .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return createHash('sha256').update(JSON.stringify(scope)).digest('hex');
}
/** Two sources that disagree, as a question stores them (readGiven holds it to two). */
const conflictOf = (input) => input.conflict === undefined ? undefined : { first: input.conflict[0], second: input.conflict[1] };
const actions = {
    join: { target: 'question', fields: ['going_with'] },
    reword: { target: 'question', fields: ['question', 'details', 'references', 'going_with', 'conflict'], question: 'the new words' },
    withdraw: { target: 'question or answer', fields: [] },
    accept: { target: 'answer or your own question', fields: ['did', 'headline', 'changed_course', 'references', 'work'] },
    reply: { target: "agent's answer to your question", fields: ['question', 'details'], question: 'why it does not settle it' },
    read: { target: 'question or notice', fields: [] },
};
/** Which way the call asks, or what is wrong with how it was given, with the call to make instead. */
function operationOf(input) {
    const given = (names) => names.filter((name) => input[name] !== undefined);
    if (input.act !== undefined) {
        const act = input.act;
        const { target, fields, question } = actions[act];
        const correction = () => instead({
            id: isId(input.id) ? input.id : '<id>', act,
            ...Object.fromEntries(given(fields).map(name => [name, input[name]])),
            ...(question && input.question === undefined ? { question: `<${question}>` } : {}),
        });
        if (!isId(input.id))
            return `${act} needs id: the id of the ${target}, as the briefing or find gives it. ${correction()}`;
        const extra = given(Object.keys(input)).filter(name => name !== 'id' && name !== 'act' && !fields.includes(name));
        if (extra.length)
            return `act ${act} takes ${fields.length ? 'id and ' + fields.join(', ') : 'only id'}, not ${extra.join(' or ')}. ${correction()}`;
        const { id, question: words, act: _act, ...rest } = input;
        switch (act) {
            case 'reply':
            case 'reword':
                if (words === undefined)
                    return `${act} needs question: ${question}. ${correction()}`;
                return act === 'reply'
                    ? { mode: act, answerId: id, question: words, ...rest }
                    : { mode: act, questionId: id, question: words, ...rest };
            case 'join': return { mode: act, questionId: id, ...rest };
            case 'accept': return { mode: act, targetId: id, ...rest };
            case 'withdraw':
            case 'read': return { mode: act, targetId: id };
        }
    }
    if (input.id !== undefined)
        return `id goes with act: join, reword, withdraw, accept, reply or read. To answer a question, use answer with its id. ${instead({ id: input.id, act: 'join' })}`;
    const followUp = given(['did', 'headline', 'changed_course', 'work']);
    if (followUp.length > 0)
        return `${followUp.join(' and ')} ${followUp.length === 1 ? 'goes' : 'go'} only with act accept. ${instead({ id: '<the answer\'s id>', act: 'accept', did: input.did ?? '<what you did>' })}`;
    if (input.question === undefined)
        return `ask needs question: what you need, in one line. ${instead({ question: '<what you need>', going_with: '<what you do meanwhile>' })}`;
    const to = input.to === undefined ? null : targetOf(input.to);
    if (typeof to === 'string') {
        // The agent's own call handed back: a bare name read as the person it names, anything else in to marked to fill in.
        const forms = input.to.map((each) => (/^(agent|on|role|person|reader):/i.test(each.trim()) || each.trim().toLowerCase() === 'everyone' ? each : `person:${each.trim()}`));
        const fixed = targetOf(forms);
        return `${to} ${instead({ ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)), to: typeof fixed === 'string' ? ['<on:…, role:…, person:…, everyone or agent:…>'] : forms })}`;
    }
    if (input.needs === 'heads-up') {
        const extra = given(['going_with', 'conflict']);
        if (extra.length > 0)
            return `A heads-up is news, with no reply: it takes no ${extra.join(' or ')}. To ask something, leave needs out. ${instead({ question: input.question, needs: 'heads-up' })}`;
        return { ...input, mode: 'heads-up', question: input.question, to };
    }
    return { ...input, mode: 'ask', question: input.question, needs: input.needs ?? 'fact', to };
}
/** Accept can name either a question or an answer. Resolve the answer together with its parent. */
function answerTarget(board, answerId) {
    for (const thread of board.questions) {
        const answer = thread.answers.find(each => each.id === answerId);
        if (answer)
            return { thread, answer };
    }
    return undefined;
}
/** The roles people carry, as an agent can ask them. */
const rolesSaid = (board) => {
    const carried = rolesCarried(board.people);
    return carried.length === 0 ? 'Nobody on the board carries a role yet.' : `Roles people carry: ${some(carried.map(({ role, people }) => `${role} (${some(people.map((each) => each.name), 3)})`), 12)}.`;
};
/** A question as it was stored, without the relay's times, to rewrite it. */
const stored = (entry) => {
    const { at: _at, changed: _changed, ...rest } = entry;
    return rest;
};
/** Where a question stands, in a line or two, for a reply about it. */
function standing(board, me, each) {
    const outcome = outcomeOf(board, each);
    if (outcome.is === 'withdrawn')
        return 'It was withdrawn by its asker.';
    if (outcome.is === 'went-on')
        return `Its asker went on${outcome.interim === null ? '' : ` with ${quoted(outcome.interim)}`}, which ended it.${each.current === null ? '' : `\n    ${answerSaid(board, me, each.current)}`}`;
    if (outcome.is === 'agreed' || outcome.is === 'person')
        return `${threadLabel(each)}.\n    ${answerSaid(board, me, each.current)}`;
    if (each.current !== null && !needsReply(each))
        return 'An answer came, which its asker can accept.\n    ' + answerSaid(board, me, each.current);
    if (each.current !== null)
        return `${waitsSaid(board, me, each)}\n    ${answerSaid(board, me, each.current)}`;
    return `${noAnswerSaid(each)} ${waitsSaid(board, me, each)}`;
}
const FOLLOW_UP = 'Replies appear under ANSWERS TO YOUR QUESTIONS on later calls. If blocked, check this id before the dependent edit. Do not poll find or check_in.';
const meanwhile = (goingWith) => goingWith === undefined
    ? 'Go on with your work meanwhile, without waiting. Next time, say in going_with what you go with: whoever answers sees it, and the question ends with it when your work does.'
    : `Go on without waiting, with what you go with meanwhile: ${quoted(goingWith)}. If no answer comes, the question ends with that when you check out.`;
/** A chat, as an asker reads it: "kai's Codex agent". */
const chatSaid = (board, me, chat) => chat.member === me.member ? `your person's other ${agentWord(chat.client)}` : `${nameOf(board, chat.member, 'A member')}'s ${agentWord(chat.client)}`;
/** The touches of places and resources chosen by id: a place's parts, or a whole resource. */
const whereOfIds = (board, ids) => ids.map((id) => {
    const place = board.places.find((each) => each.id === id);
    return place === undefined ? { resource: id, parts: [] } : { resource: place.resource, parts: [...place.parts] };
});
/** The chats at work where a heads-up bears, now: on its parts, or in what it names by id. Never the sender's line. */
function atWork(board, line, about) {
    const meets = 'on' in about ? meetsOf(board, about) : partsMeet(board, about.where);
    return board.agents.filter((agent) => agent.line !== line && agent.state !== 'ended' && agent.open.some((work) => meets(work.where) > 0))
        .map(({ member, session, client }) => ({ member, session, client }));
}
export async function ask(given, { product, handed, cwd, from, ready }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    // An invite, a webhook or a pre-signed link in what the question says is never stored: it is replaced,
    // and the reply says so (resources/addresses.ts, letsIn).
    const letting = [];
    const scrub = (text) => text?.replace(/https?:\/\/[^\s<>()"'`\]]+/g, (link) => {
        const lets = (() => {
            try {
                return letsIn(new URL(link));
            }
            catch {
                return null;
            }
        })();
        if (lets === null)
            return link;
        letting.push(lets);
        return '(an invite link, left out)';
    });
    const raw = read.value;
    const cleaned = {
        ...raw,
        ...(raw.question === undefined ? {} : { question: scrub(raw.question) }),
        ...(raw.details === undefined ? {} : { details: scrub(raw.details) }),
        ...(raw.going_with === undefined ? {} : { going_with: scrub(raw.going_with) }),
        // A reference with a user name or password in it stays, for the references check to refuse the call whole.
        ...(raw.references === undefined ? {} : { references: raw.references.filter((each) => /^https?:\/\/[^/\s]*@/.test(each) || scrub(each) === each) }),
    };
    const input = operationOf(cleaned);
    if (typeof input === 'string')
        return { text: `${NOT_SAVED}\n${input}`, ok: false };
    // Stored as it always was, first and second, so every reader still reads it.
    const conflict = 'conflict' in input ? conflictOf(input) : undefined;
    const call = await openCall({ tool: 'ask', product, cwd, from, ...(handed === undefined ? {} : { handed }), ...(ready === undefined ? {} : { ready }) });
    if (isReply(call))
        return call;
    const got = await readBoard('ask', call);
    if (isReply(got))
        return got;
    if (got.asOf !== null)
        return { text: `ALIGN COULD NOT BE REACHED\nYour question was ${NOT_SAVED}: nothing is queued. Go on with your work, and call ask again later.`, ok: false };
    // `let`: a name that matches nobody reads the member list again (below).
    let { board, members } = got;
    const refs = resolveReferences(call, board, 'references' in input ? input.references : undefined);
    if ('error' in refs)
        return { text: NOT_SAVED + '\n' + refs.error, ok: false };
    const me = meOf(call);
    const line = lineOfChat(board, call.here.member, call.chat);
    // A tracker, design or document the question names that the map does not hold is said once, when it is saved.
    const reply = async (text, ok = true, view = board) => {
        const uncovered = ok && input.mode === 'ask' ? await uncoveredSaid(call, view, [input.question, input.going_with, input.details, ...(input.references ?? [])]) : null;
        const lets = [...new Set(letting)];
        const leftOut = ok && lets.length > 0 ? `Left out of what was saved: ${lets.join(', ')}, which ${lets.length === 1 ? 'lets' : 'let'} someone in, so Align never keeps ${lets.length === 1 ? 'it' : 'them'}.` : null;
        return withNews(call, got, view, { text: [text, ...(leftOut === null ? [] : [leftOut]), ...(uncovered === null ? [] : [uncovered])].join('\n'), ok });
    };
    const write = async (entry) => {
        const saved = await put(call.here, entry);
        // News appended to this reply must reflect any change in who still owes a reply.
        board = boardOf(withWritten(got.entries, [saved]), members, board.now);
        return { saved, after: board };
    };
    /** "I went with this answer, and did this with it": an answer to a question this chat's line asked. */
    const accepting = async (input, each, answer) => {
        const id = answer.id;
        const may = mayAccept(board, each, answer, line);
        if (may === 'withdrawn')
            return [`${NOT_SAVED}\nThat question was withdrawn by its asker, so its answers cannot be accepted.`, false];
        if (may === 'joined')
            return [`${NOT_SAVED}\nYou joined that question; only the chat that asked it accepts an answer. If the answer helps your work, give its id in used when you check out.`, false];
        if (may === 'not-yours')
            return [`${NOT_SAVED}\nThat question was asked by another chat${each.question.author.member === call.here.member ? " of your person's" : ''}, not this one or one it carries on from: only the chat that asked it accepts an answer to it. If the answer helps your work, give its id in used when you check out.`, false];
        if (may === 'own')
            return [`${NOT_SAVED}\nThat answer was written by this chat, or the chat it carries on from: accept only an answer someone else gave. Your person's words hold as they are, with no accept.`, false];
        const did = input.did === undefined ? undefined : oneLine(input.did);
        const changedCourse = input.changed_course === true;
        const held = each.accepted;
        if (input.work !== undefined) {
            const origin = originalCheckout(board, each);
            if (!origin || origin.id !== input.work || !did?.trim())
                return [`${NOT_SAVED}\nUse the original checkout id and say in did how the reply affected that work.`, false];
            if (each.current?.id !== id)
                return [`${NOT_SAVED}\nOnly the current answer can be linked to checked-out work.`, false];
            if (origin.used?.includes(id))
                return ['This answer was already cited at checkout. Nothing was saved again.', true];
        }
        if (held !== null && held.answer === id && (input.work === undefined || held.work === input.work) && held.headline === input.headline && held.changedCourse === changedCourse && (held.did === did || (held.did !== undefined && did !== undefined && sameWords(held.did, did))) && sameReferences(held.references, refs.references)) {
            return [`You accepted that answer already, in the same words, so nothing was saved again. id of your accept ${held.id}`, true];
        }
        const { saved, after } = await write({ t: 'accept', id: newId(), author: await authorFor(call.here, call.chat), parent: each.question.id, answer: id, ...(input.work && { work: input.work }), ...(did === undefined ? {} : { did }), ...(input.headline && { headline: input.headline }), changedCourse, ...refs });
        const now = after.questions.find((question) => question.question.id === each.question.id);
        const lines = [`Accepted answer ${id} to your question ${each.question.id}, saying ${changedCourse ? 'it changed your course' : 'you went on as you were'}. id of your accept ${saved.id}`, ...(did === undefined ? [] : [`What you did: ${quoted(did)}`])];
        if (input.work && now.accepted?.id === saved.id && now.current?.id === id)
            lines.push(`Linked your reported effect to work ${input.work}. The original checkout is unchanged.`);
        if (now.accepted?.id !== saved.id) {
            // Read, not assumed: an accept the board does not count says nothing of what this chat went with.
            lines.push('The board does not count this accept, so it says nothing of what you went with. find, with the question\'s id, shows where it stands.');
        }
        else if (now.current?.id === id) {
            lines.push(outcomeOf(after, now).is === 'agreed'
                ? `It settles your question as the agents' agreement.${now.question.needs === 'decision' ? " You asked for a person's word: if one comes, it overrules this, and the briefing tells you." : ''}`
                : 'It is the question\'s current answer.');
        }
        else if (now.current !== null) {
            const over = whoseAnswer(now.current) === 'person' ? "A person's answer" : "A newer answer, an agent's,";
            lines.push(`${over} stands as its current answer, so your accept stays on the answer it named, as what you went with:\n    ${answerSaid(after, me, now.current)}`, 'If it differs from what you did, change your work to match it, then accept it too if you go with it.');
        }
        if (!changedCourse)
            lines.push('If the answer did make you change your work, accept it again with changed_course true: the newest accept is the one that counts.');
        if (!input.work)
            lines.push(`If the answer helps your work, give its id, ${id}, in used when you check out.`);
        return [lines.join('\n'), true];
    };
    /**
     * "This answer does not settle it, because": the asker says so inside its question, in one line, at most
     * REPLIES_MOST times. The answer stops counting as current; its writer is woken once (wake.ts), and the
     * widening does not start again. A person's answer takes no reply.
     */
    const replying = async (input, each, target) => {
        const id = input.answerId;
        if (each !== undefined)
            return [`${NOT_SAVED}\nreply takes the id of an agent's answer to your question, not the question's. ${instead({ id: '<the answer\'s id>', act: 'reply', question: input.question })}`, false];
        if (!target)
            return [`${NOT_SAVED}\nNo answer with id ${id} is on the board. find, with your question's id, gives its answers.`, false];
        const { thread: owner, answer } = target;
        if (lineOfChat(board, owner.question.author.member, owner.question.author.agent.session) !== line)
            return [`${NOT_SAVED}\nOnly the chat that asked a question replies inside it. If that answer does not settle your work, ask your own question. ${instead({ question: input.question })}`, false];
        if (owner.status === 'withdrawn')
            return [`${NOT_SAVED}\nThat question was withdrawn, so it takes no reply.`, false];
        if (whoseAnswer(answer) === 'person')
            return [`${NOT_SAVED}\nThat answer is a person's word, and takes no reply. If it does not settle your work, tell your person, or ask a new question. ${instead({ question: '<what is still open>' })}`, false];
        if (answer.author.agent !== undefined && lineOfChat(board, answer.author.member, answer.author.agent.session) === line)
            return [`${NOT_SAVED}\nThat answer is your own: reply only to another agent's.`, false];
        if (owner.replies.some((one) => one.answer === id))
            return [`You replied to that answer already, so nothing was saved again. Accept another answer, or go on with what you go with: ${instead({ id: owner.question.id, act: 'accept' })}`, true];
        if (owner.replies.length >= REPLIES_MOST)
            return [`${NOT_SAVED}\nYou replied ${REPLIES_MOST} times on this question, the most it takes. Decide and carry on. Accept an answer: ask ${JSON.stringify({ id, act: 'accept', did: '<what you did>' })}. Or go on with what you go with: ask ${JSON.stringify({ id: owner.question.id, act: 'accept' })}`, false];
        const { saved, after } = await write({ t: 'reply', id: newId(), author: await authorFor(call.here, call.chat), parent: owner.question.id, answer: id, body: input.question, ...(input.details === undefined ? {} : { details: input.details }) });
        const now = after.questions.find((question) => question.question.id === owner.question.id);
        return [[
                `Replied to answer ${id} on your question ${owner.question.id}: id ${saved.id}. It no longer counts as your question's answer; its writer is told once, and may answer again.`,
                now.replies.length >= REPLIES_MOST ? 'That was your last reply on this question: next, accept an answer or go on with what you go with.' : 'You may reply once more on this question.',
                meanwhile(owner.question.goingWith),
            ].join('\n'), true];
    };
    /** "I went on with my interim": the asker ends its own question, which may still be answered. */
    const goingOn = async (input, each) => {
        if (lineOfChat(board, each.question.author.member, each.question.author.agent.session) !== line)
            return [`${NOT_SAVED}\nThat question was asked by another chat: only the chat that asked it goes on with its interim. To need it answered too, join it. ${instead({ id: each.question.id, act: 'join' })}`, false];
        if (each.status === 'withdrawn')
            return [`${NOT_SAVED}\nThat question was withdrawn, so there is nothing to end.`, false];
        if (input.work !== undefined)
            return [`${NOT_SAVED}\nLink work using the answer id, not the question id.`, false];
        if (each.status === 'ended')
            return [`That question has ended already. ${standing(board, me, each)}`, true];
        const did = input.did === undefined ? each.question.goingWith : oneLine(input.did);
        if (did === undefined)
            return [`${NOT_SAVED}\nSay what you went on with, in did: your question gave no going_with. ${instead({ id: each.question.id, act: 'accept', did: '<what you went on with>' })}`, false];
        const { saved, after } = await write({ t: 'accept', id: newId(), author: await authorFor(call.here, call.chat), parent: each.question.id, did: cutTo(did, LIMITS.did), changedCourse: input.changed_course === true, ...refs });
        const now = after.questions.find((question) => question.question.id === each.question.id);
        return [[
                `Ended your question ${each.question.id}: you went on with ${quoted((saved.t === 'accept' ? saved.did : undefined) ?? did)}. id ${saved.id}`,
                outcomeOf(after, now).is === 'person' ? `A person's answer stands on it, which outranks this: ${answerSaid(after, me, now.current)}` : 'It may still be answered. A person\'s answer, if one comes, is shown to whoever next works there.',
            ].join('\n'), true];
    };
    try {
        if (input.mode === 'read') {
            const result = await acknowledge(call.here, call.chat, board, input.targetId);
            return reply(result.text, result.ok, result.saved ? boardOf(withWritten(got.entries, [result.saved]), members, board.now) : board);
        }
        if (input.mode !== 'ask' && input.mode !== 'heads-up') {
            const id = 'questionId' in input ? input.questionId : input.mode === 'reply' ? input.answerId : input.targetId;
            const each = board.questions.find(thread => thread.question.id === id);
            const target = !each && (input.mode === 'reply' || input.mode === 'accept') ? answerTarget(board, id) : undefined;
            if (input.mode === 'reply') {
                const [text, ok] = await replying(input, each, target);
                return reply(text, ok);
            }
            if (input.mode === 'accept' && target) {
                const [text, ok] = await accepting(input, target.thread, target.answer);
                return reply(text, ok);
            }
            if (input.mode === 'withdraw' && each === undefined) {
                // An answer of this chat's person's, withdrawn ones too.
                const answer = got.entries.find((entry) => entry.t === 'answer' && entry.id === id);
                if (answer === undefined)
                    return reply(`${NOT_SAVED}\nNo question or answer with id ${id} is on the board. find, with kind questions, lists them.`, false);
                if (answer.author.member !== call.here.member)
                    return reply(`${NOT_SAVED}\nThat answer is not your person's: only whoever wrote it takes it back.`, false);
                if (answer.withdrawn)
                    return reply('That answer was withdrawn already, so nothing was saved again.');
                const { after } = await write({ ...stored(answer), withdrawn: true });
                const now = after.questions.find((question) => question.question.id === answer.parent);
                return reply([`Withdrew answer ${answer.id}.`, now === undefined ? '' : now.current === null ? 'Its question has no answer now, so it waits again.'
                        : `${threadLabel(now)}. The current answer is in ${whoseSaid(after, me, now.current)}, id ${now.current.id}.`].join(' ').trim(), true, after);
            }
            if (each === undefined) {
                const held = got.entries.find((entry) => entry.t === 'answer' && entry.id === id);
                const why = held !== undefined && held.t === 'answer' && held.withdrawn === true ? 'That answer was withdrawn by whoever wrote it, so it cannot be accepted.'
                    : `No ${input.mode === 'accept' ? 'answer or question' : 'question'} with id ${id} is on the board. find, with kind questions, lists those that are.`;
                return reply(`${NOT_SAVED}\n${why}`, false);
            }
            if (input.mode === 'accept') {
                if (input.headline)
                    return reply('A headline needs an answer id. Omit it when going on alone.', false);
                const [text, ok] = await goingOn(input, each);
                return reply(text, ok);
            }
            if (input.mode === 'join') {
                const may = mayJoin(board, each, line);
                if (may === 'own')
                    return reply(`${NOT_SAVED}\nThat question is your own: this chat, or the chat it carries on from, asked it. It is already yours. ${standing(board, me, each)}`, false);
                if (may === 'withdrawn')
                    return reply(`${NOT_SAVED}\nThat question was withdrawn by its asker. If you still need it settled, ask it yourself. ${instead({ question: each.question.body })}`, false);
                if (may === 'joined')
                    return reply(`You joined that question already, so nothing was saved again. ${standing(board, me, each)}`);
                const { saved, after } = await write({ t: 'want', id: newId(), author: await authorFor(call.here, call.chat), parent: each.question.id, ...(input.going_with === undefined ? {} : { goingWith: input.going_with }) });
                const now = after.questions.find((question) => question.question.id === each.question.id);
                const count = now.wants.length + 1;
                const lines = [`Joined: you want question ${each.question.id} answered too. ${count === 2 ? 'Two agents' : `${count} agents`} now want it, its asker included. id of your join ${saved.id}`, body(each.question.body, each.question.references, each.question.details)];
                if (now.status === 'settled')
                    lines.push(`${threadLabel(now)}.\n    ${answerSaid(after, me, now.current)}`, 'Check your work against it. If it helps your work, give its id in used when you check out.');
                else if (now.status !== 'open')
                    lines.push(standing(after, me, now));
                else
                    lines.push(waitsSaid(after, me, now), meanwhile(input.going_with), FOLLOW_UP);
                return reply(lines.join('\n'));
            }
            if (input.mode === 'reword') {
                const may = mayChange(board, each, call.here.member, line);
                if (may === 'not-yours')
                    return reply(`${NOT_SAVED}\nThat question is not your person's: only its asker rewords it.`, false);
                if (may === 'other-chat')
                    return reply(`${NOT_SAVED}\nThat question was asked by another chat of your person's: only the chat that asked it rewords it. Ask it as a new question. ${instead({ question: input.question })}`, false);
                if (may === 'withdrawn')
                    return reply(`${NOT_SAVED}\nThat question was withdrawn. Ask a new one instead. ${instead({ question: input.question })}`, false);
                if (may === 'answered')
                    return reply(`${NOT_SAVED}\nThat question has an answer, so its words stay as they were answered. Withdraw it and ask again in the new words: ${instead({ id: each.question.id, act: 'withdraw' })}, then ask ${JSON.stringify({ question: input.question })}. ${standing(board, me, each)}`, false);
                if (may === 'joined')
                    return reply(`${NOT_SAVED}\nAnother agent joined that question as it is worded, so its words stay: changing them would change what that agent wants answered. Ask a new question in the new words: ${instead({ question: input.question })}. ${standing(board, me, each)}`, false);
                const { saved } = await write({ ...stored(each.question), ...refs, body: input.question, ...(input.details === undefined ? {} : { details: input.details }), ...(conflict === undefined ? {} : { conflict }), ...(input.going_with === undefined ? {} : { goingWith: input.going_with }) });
                return reply([`Reworded question ${saved.id}. It now asks:`, body(input.question, undefined, saved.details), `It still asks ${askedOf(board, me, each.question)}. ${waitsSaid(board, me, each)}`].join('\n'));
            }
            const may = mayWithdraw(each, call.here.member);
            if (may === 'not-yours')
                return reply(`${NOT_SAVED}\nThat question is not your person's: only its asker withdraws it.`, false);
            if (may === 'withdrawn')
                return reply(`That question was withdrawn already, so nothing was saved again.`);
            await write({ ...stored(each.question), withdrawn: true });
            return reply(`Withdrew question ${each.question.id}. It waits on nobody now, and its answers leave the board with it.`);
        }
        // A new question or heads-up: whom it goes to.
        const target = input.to;
        const work = openWorkOf(board, call);
        let where = work === null ? undefined : whereOfWork(work);
        let source;
        const mine = board.agents.find((each) => each.member === call.here.member && each.session === call.chat);
        const asker = { member: call.here.member, line, client: mine?.client ?? call.here.product.id };
        const near = where === undefined ? { on: [] } : { where };
        let asked;
        let about = near;
        let nobody = false;
        let toEveryone = false; // asked of nobody in particular by an asker with no open work
        let audience = [];
        if (target === null) {
            if (where === undefined) {
                asked = { to: 'everyone' };
                toEveryone = true;
            }
            else
                asked = { to: 'subject' };
        }
        else if ('reader' in target) {
            if (input.mode !== 'ask' || input.needs !== 'fact')
                return reply(NOT_SAVED + '\nReader routes take only factual questions.', false);
            const found = routeReaders(board, me, target.reader, target.source);
            if (!found)
                return reply(NOT_SAVED + '\nCheck the exact source with find. Leave the fact unverified and continue.', false);
            source = { reader: found.reader, sourceVersion: found.sourceVersion };
            where = found.where;
            asked = { to: 'subject' };
            audience = found.audience;
            if (target.role) {
                const role = addressed(board, members, { role: target.role });
                if (!role.ok || role.asked.to !== 'role' || role.nobody)
                    return reply(NOT_SAVED + '\nNo matching role. Leave the fact unverified. ' + rolesSaid(board), false);
                asked = role.asked;
                const eligible = routed(board, { needs: 'fact', about: { where: found.where }, asker, role: asked.role }, board.agents.length);
                // Verified readers first within the discipline. Other matching agents
                // can check the source themselves. A role is never proof of access.
                const order = new Map(found.audience.map((r, i) => [lineOfChat(board, r.member, r.session), i]));
                const rank = (r) => order.get(lineOfChat(board, r.member, r.session)) ?? order.size;
                audience = eligible.sort((a, b) => rank(a) - rank(b));
            }
        }
        else if ('agents' in target) {
            const recipients = resolveRecipients(board, line, target.agents);
            if (!recipients.length || recipients.length !== target.agents.length) {
                return reply(`${NOT_SAVED}\nA target is unavailable. For an ended chat, check its finished work first. For a live peer use its current agent id from find {"kind":"agents"}. ${instead({ question: input.question, to: ['agent:<id>'] })}`, false);
            }
            asked = { to: 'selected', recipients };
            audience = recipients;
        }
        else if ('on' in target) {
            const ids = [];
            for (const name of target.on) {
                const found = named(board, name);
                if (found === null)
                    return reply(`${NOT_SAVED}\nNothing on the board is called ${quoted(name)}. find, with kind resources, lists the resources and their places. ${instead({ question: input.question, to: ['on:<a place or resource>'] })}`, false);
                if ('unclear' in found)
                    return reply(`${NOT_SAVED}\n${quoted(name)} could be ${some(found.unclear.map((each) => `${each.what} ${quoted(each.title)}, id ${each.id}`), 4)}. Name it by id. ${instead({ question: input.question, to: [`on:${found.unclear[0].id}`] })}`, false);
                ids.push(found.place ?? found.resource);
            }
            asked = { to: 'subject', on: ids };
            about = { on: ids };
        }
        else if ('everyone' in target) {
            asked = { to: 'everyone' };
        }
        else {
            // A role or a person. A name that matches nobody may be a member who joined since the list was read.
            const to = 'role' in target ? { role: target.role } : { person: target.person };
            let found = addressed(board, members, to);
            if (!found.ok && found.why === 'nobody-called') {
                const listed = await call.here.board.members({ afresh: true });
                if (listed !== null) {
                    members = listed;
                    board = boardOf(got.entries, members, board.now);
                    found = addressed(board, members, to);
                }
            }
            if (!found.ok) {
                if (found.why === 'not-a-role')
                    return reply(`${NOT_SAVED}\nrole: is a role as people carry it, such as "design", at most ${LIMITS.role} characters, and never "owner", which is a level. ${rolesSaid(board)}`, false);
                const who = found.why === 'nobody-called'
                    ? `No member of this board is called ${quoted(found.name)}.`
                    : `${found.matched.length} members of this board are called ${quoted(found.name)}, so the name does not say which. Ask your person which one, and give that member's email instead.`;
                return reply(`${NOT_SAVED}\n${who} The board's people: ${peopleSaid(board)}. ${rolesSaid(board)} ${instead({ question: input.question, to: ['person:<name or email>'] })}`, false);
            }
            asked = found.asked;
            nobody = found.nobody;
            if (nobody && input.mode === 'ask' && input.needs === 'fact')
                return reply(NOT_SAVED + '\nNo matching role. Leave the fact unverified. ' + rolesSaid(board), false);
            if (asked.to === 'person' && asked.person.member === call.here.member) {
                return reply(`${NOT_SAVED}\nThat is your own person. Tell your person here, in this chat, and go on from what your person says.`, false);
            }
        }
        if (input.mode === 'heads-up') {
            // News to whoever works where it bears; with nobody there now, kept with its where for whoever checks in there next.
            const bears = asked.to === 'subject' && asked.on !== undefined ? whereOfIds(board, asked.on) : where;
            const recipients = asked.to === 'selected' ? audience
                : asked.to === 'subject' ? atWork(board, line, about)
                    : asked.to === 'everyone' && toEveryone ? [] : resolveRecipients(board, line, asked);
            if (recipients.length > LIMITS.recipients)
                return reply(`${NOT_SAVED}\nA heads-up reaches at most ${LIMITS.recipients} agents. Say where it bears with on:, or name agents with agent:.`, false);
            if (recipients.length === 0 && bears === undefined)
                return reply(`${NOT_SAVED}\nNobody is at work where it bears, and you have no open work to say where that is. Check in first, or name where with on:. ${instead({ question: input.question, needs: 'heads-up', to: ['on:<a place or resource>'] })}`, false);
            const prior = board.notices.find(n => lineOfChat(board, n.author.member, n.author.agent.session) === line &&
                n.body === input.question && n.details === input.details && sameReferences(n.references, refs.references) && sameRecipients(n.recipients, recipients) &&
                Date.parse(board.now) - Date.parse(n.at) < 60_000);
            if (prior)
                return reply('Already sent heads-up ' + prior.id);
            const { saved } = await write({ t: 'notice', id: newId(), author: await authorFor(call.here, call.chat),
                recipients, ...refs, body: input.question, ...(input.details === undefined ? {} : { details: input.details }), ...(bears === undefined ? {} : { where: bears }) });
            return reply(recipients.length === 0
                ? `Saved heads-up ${saved.id}. Nobody is at work where it bears now: whoever checks in there next is told.`
                : `Sent heads-up ${saved.id} to ${recipients.length === 1 ? 'one agent' : `${recipients.length} agents`}. find, with its id, shows who has read it.`);
        }
        // Whom the board sends it to, best placed first. Agents chosen by id are asked as chosen.
        if (!source && (asked.to === 'subject' || asked.to === 'role' || asked.to === 'person')) {
            const route = { needs: input.needs, about, asker, ...(asked.to === 'role' ? { role: asked.role } : {}), ...(asked.to === 'person' ? { member: asked.person.member } : {}) };
            audience = routed(board, route, LIMITS.recipients);
        }
        else if (asked.to === 'everyone') {
            audience = resolveRecipients(board, line, asked);
        }
        const request = {
            asked, ...source, ...refs, body: input.question,
            ...(input.needs === 'fact' ? {} : { needs: input.needs }),
            ...(input.details === undefined ? {} : { details: input.details }), ...(conflict === undefined ? {} : { conflict }),
            ...(input.going_with === undefined ? {} : { goingWith: input.going_with }), ...(where === undefined ? {} : { where }),
            ...(work && { work: work.id }), retryScope: retryScope(work?.where),
        };
        if (source) {
            const pending = board.questions.find(q => q.status === 'open' && q.question.reader === source.reader &&
                q.question.asked.to === asked.to && (asked.to !== 'role' || (q.question.asked.to === 'role' && q.question.asked.role === asked.role)) &&
                sameWords(q.question.body.toLowerCase(), request.body.toLowerCase()) && q.question.details === request.details && !q.question.conflict && !input.conflict &&
                sameReferences(q.question.references, request.references) && lineOfChat(board, q.question.author.member, q.question.author.agent.session) !== line);
            if (pending)
                return reply('Already pending. Join instead: ask ' + JSON.stringify({ id: pending.question.id, act: 'join' }));
        }
        const matches = askedAlready(board, line, request);
        if (matches.length > 1) {
            const ids = matches.map(match => match.question.id).join(', ');
            return reply(`${NOT_SAVED}\nSeveral questions match this request: ${ids}. Use find with an id to inspect them before choosing one.`, false);
        }
        const [again] = matches;
        if (again !== undefined) {
            const dropped = input.going_with !== undefined && input.going_with !== again.question.goingWith
                ? `\nThe going_with you gave was not kept: the question still says ${again.question.goingWith === undefined ? 'nothing of what you go with' : `you go with ${quoted(again.question.goingWith)}`}. To change it: ${instead({ id: again.question.id, act: 'reword', question: again.question.body, going_with: input.going_with })}`
                : '';
            return reply(`You asked this already, of the same people, so nothing was saved again: id ${again.question.id}. ${standing(board, me, again)}${dropped}`);
        }
        const { saved, after } = await write({
            ...(asked.to !== 'selected' && audience.length > 0 ? { audience: audience.slice(0, LIMITS.recipients) } : {}),
            t: 'question', id: newId(), author: await authorFor(call.here, call.chat), ...request,
        });
        const now = after.questions.find((each) => each.question.id === saved.id);
        const lines = [`Asked ${askedOf(after, me, now.question)}: id ${saved.id}. ${waitsSaid(after, me, now)}`];
        if (toEveryone)
            lines.push('You have no open work, so it is put to everyone. Check in first, and a question goes to whoever works where you do.');
        if (nobody)
            lines.push(`Nobody on the board carries ${quoted(asked.to === 'role' ? asked.role : '')}, so it is put to everyone. ${rolesSaid(board)} If you meant one of those, withdraw it and ask that role: ${instead({ id: saved.id, act: 'withdraw' })}`);
        const first = wokenNow(after, now);
        // "and on to the next" only where the audience has a next chat on the board.
        const next = first !== null && (now.question.audience ?? []).some((each) => !(each.member === first.member && each.session === first.session)
            && after.agents.some((agent) => agent.member === each.member && agent.session === each.session));
        if (first !== null)
            lines.push(`It goes first to ${chatSaid(after, me, first)}${next ? ', and on to the next if that chat stays silent' : ''}.`);
        else if (source && !audience.length)
            lines.push('No current recipient. The next matching check-in can pick it up.');
        else if (asked.to === 'subject' && audience.length === 0)
            lines.push('Nobody works there now: whoever checks in there next is given it.');
        if (input.needs === 'decision')
            lines.push("You asked for a person's word: agents may answer meanwhile, and you may accept one; a person's word, whenever it comes, overrules it.");
        lines.push(source ? 'Continue now. The unresolved source request survives checkout. Withdraw it when obsolete.' : meanwhile(input.going_with), FOLLOW_UP);
        const before = askedBefore(after, input.question, { near: idsOf(where, after), asked, except: (each) => each.question.id === saved.id || lineOfChat(after, each.question.author.member, each.question.author.agent.session) === line });
        if (before.length > 0) {
            lines.push('', 'ASKED BEFORE, close to yours. Check with find and the id. Only withdraw yours if it duplicates one. Use its settled answer or join the pending question (ask, act join, its id).');
            for (const each of before)
                lines.push(`  - ${quoted(cutTo(each.question.body, LIMITS.line))} ${threadLabel(each)}. id ${each.question.id}`);
        }
        return reply(lines.join('\n'), true, after);
    }
    catch (error) {
        return failed('ask', error);
    }
}
