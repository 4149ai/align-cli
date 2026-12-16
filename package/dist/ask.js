// ask: "I need this settled; meanwhile I go with this." (CHANGES.md, section 2.2; TYPES.md, section
// 3, "Questions and answers"). One question, of one addressee, tracked until it is answered: no
// open-ended chat. Send or acknowledge an informational notice. Otherwise ask a question; join one already
// asked (`same_as`, a `want`); change one of the chat's person's while it has no answer; withdraw one;
// or accept an answer to one of its own (`accept`, push U14), saying what it did with it. The rules are
// shared's (`addressed`, `askedAlready`, `mayJoin`, `mayChange`, `mayWithdraw`, `mayAccept`); this file
// makes the entry and says the reply.
import { LIMITS, sameRecipients, addressed, askedAlready, askedBefore, boardOf, isId, lineOfChat, mayAccept, mayChange, mayJoin, mayWithdraw, newId, oneLine, quoted, rolesCarried, some, whoseAnswer, threadLabel, needsReply, sameReferences } from './shared/index.js';
import { failed, isReply, meOf, openCall, readBoard, readGiven, whereOf, withNews } from './call.js';
import { acknowledge, resolveRecipients } from './delivery.js';
import { authorFor } from './on-board.js';
import { resolveReferences } from './references.js';
import { answerSaid, askedOf, body, peopleSaid, questionSaid, waitsSaid } from './say.js';
import { sameWords } from './things.js';
import { toolNamed } from './tool-table.js';
import { put, withWritten } from './write.js';
const TOOL = toolNamed('ask');
const NOT_SAVED = 'NOT SAVED';
/** Which way the call asks, or what is wrong with how it was given, in words. */
function modeOf(input) {
    if (input.acknowledge !== undefined) {
        return Object.keys(input).length === 1 && isId(input.acknowledge) ? { mode: 'acknowledge' } : 'Give acknowledge with one post id and nothing else.';
    }
    if (input.notice !== undefined && Object.keys(input).some(k => !['notice', 'details', 'references', 'agents_of', 'role', 'everyone', 'recipients'].includes(k))) {
        return 'A notice takes its line, optional details and references, and one agent audience. Ask a separate question for a reply.';
    }
    const tos = [
        ...(input.recipients === undefined ? [] : [input.recipients]),
        ...(input.person === undefined ? [] : [{ person: input.person }]),
        ...(input.agents_of === undefined ? [] : [{ agentsOf: input.agents_of }]),
        ...(input.role === undefined ? [] : [{ role: input.role }]),
        ...(input.everyone === true ? [{ everyone: true }] : []),
    ];
    const others = ['same_as', 'change', 'withdraw', 'accept'].filter((name) => input[name] !== undefined);
    if (others.length > 1)
        return `Give one of same_as, change, withdraw or accept, not ${others.join(' and ')}.`;
    const other = others[0];
    if (input.references && (other === 'same_as' || other === 'withdraw'))
        return 'Give references with a question, notice, change or acceptance.';
    if (input.details !== undefined && (other === 'same_as' || other === 'withdraw' || other === 'accept'))
        return 'Give details with a question, notice or change.';
    const sides = [input.source_a, input.claim_a, input.source_b, input.claim_b];
    if (sides.some(field => field !== undefined)) {
        if (other && other !== 'change')
            return 'Give sources only on a new question or with change.';
        if (sides.some(field => !field?.trim()))
            return 'For a conflict give source_a, claim_a, source_b and claim_b together.';
    }
    if (other !== 'accept' && (input.did !== undefined || input.changed !== undefined))
        return 'did and changed go only with accept, which takes the id of an answer to a question you asked.';
    if (other === 'accept') {
        const id = input.accept;
        if (!isId(id))
            return 'accept takes the id of an answer to a question you asked, as the reply that brought the answer or find gives it.';
        if (tos.length > 0 || input.question !== undefined || input.going_with !== undefined)
            return 'accept takes no question, person, agents_of, role, everyone or going_with: give the answer\'s id, did, changed and optional references.';
        if (input.did === undefined)
            return 'accept needs did: what you did with the answer, in one line.';
        return { mode: 'accept', id };
    }
    if (other !== undefined) {
        const id = input[other];
        if (!isId(id))
            return `${other} takes the id of a question, as the briefing or find gives it.`;
        if (tos.length > 0)
            return `${other} takes no person, agents_of, role or everyone: the question already says whom it asks.`;
        if (other === 'change' && input.question === undefined)
            return 'change needs question: the new words.';
        if (other !== 'change' && input.question !== undefined)
            return `${other} takes no question: it is about the question already asked.`;
        if (other === 'withdraw' && input.going_with !== undefined)
            return 'withdraw takes no going_with.';
        return { mode: other, id };
    }
    if (input.question === undefined && input.notice === undefined)
        return 'ask needs question or notice, and exactly one of recipients, person, agents_of, role or everyone. Or same_as, change, withdraw or accept.';
    if (tos.length !== 1)
        return `Give exactly one of recipients, person, agents_of, role or everyone${tos.length > 1 ? ', not several: a question asks one addressee' : ''}.`;
    return { mode: 'ask', to: tos[0] };
}
/** The roles people carry, as an agent can ask them. */
const rolesSaid = (board) => {
    const carried = rolesCarried(board.people);
    return carried.length === 0 ? 'Nobody on the board carries a role yet.' : `Roles people carry: ${some(carried.map(({ role, people }) => `${role} (${some(people.map((each) => each.name), 3)})`), 12)}.`;
};
/** A question as it was stored, without the relay's times, to rewrite it. */
const stored = (question) => {
    const { at: _at, changed: _changed, ...rest } = question;
    return rest;
};
/** Where a question stands, in a line or two, for a reply about it. */
function standing(board, me, each) {
    if (each.status === 'withdrawn')
        return 'It was withdrawn by its asker.';
    if (each.status === 'settled')
        return `${threadLabel(each)}.\n    ${answerSaid(board, me, each.current)}`;
    if (each.status === 'discussing' && !needsReply(each))
        return 'Discussing. The asker can choose a response.\n    ' + answerSaid(board, me, each.current);
    if (each.current !== null)
        return `Discussing. ${waitsSaid(board, me, each)}\n    ${answerSaid(board, me, each.current)}`;
    return `No answer yet. ${waitsSaid(board, me, each)}`;
}
const meanwhile = (goingWith) => goingWith === undefined
    ? 'Go on with your work meanwhile, without waiting. Next time, say in going_with what you go with: whoever answers sees it.'
    : `Go on without waiting, with what you go with meanwhile: ${quoted(goingWith)}`;
export async function ask(given, { product, handed, cwd, from }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    const mode = modeOf(input);
    const conflict = input.source_a && input.source_b && input.claim_a && input.claim_b ? {
        first: { source: input.source_a, claim: input.claim_a },
        second: { source: input.source_b, claim: input.claim_b },
    } : undefined;
    if (typeof mode === 'string')
        return { text: `${NOT_SAVED}\n${mode}\n\n${TOOL.help}`, ok: false };
    const call = await openCall({ tool: 'ask', product, cwd, from, ...(handed === undefined ? {} : { handed }) });
    if (isReply(call))
        return call;
    const got = await readBoard('ask', call);
    if (isReply(got))
        return got;
    if (got.asOf !== null)
        return { text: `ALIGN COULD NOT BE REACHED\nYour question was ${NOT_SAVED}: nothing is queued. Go on with your work, and call ask again later.`, ok: false };
    // `let`: a name that matches nobody reads the member list again (below).
    let { board, members } = got;
    const refs = resolveReferences(call.here.at.root, input.references);
    if ('error' in refs)
        return { text: NOT_SAVED + '\n' + refs.error, ok: false };
    const me = meOf(call);
    const line = lineOfChat(board, call.here.member, call.chat);
    const reply = (text, ok = true) => withNews(call, got, board, { text, ok });
    const write = async (entry) => {
        const saved = await put(call.here, entry);
        // News appended to this reply must reflect any change in who still owes a reply.
        board = boardOf(withWritten(got.entries, [saved]), members, board.now);
        return { saved, after: board };
    };
    /** "I went with this answer, and did this with it": an answer to a question this chat's line asked. */
    const accepting = async (id, given) => {
        const each = board.questions.find((question) => question.answers.some((answer) => answer.id === id));
        if (each === undefined) {
            const held = got.entries.find((entry) => entry.t === 'answer' && entry.id === id);
            const why = held === undefined ? `No answer with id ${id} is on the board. find, with its question's id, gives its answers.`
                : held.t === 'answer' && held.withdrawn === true ? 'That answer was withdrawn by whoever wrote it, so it cannot be accepted.'
                    : 'That answer\'s question is not on the board as this computer reads it, so the answer cannot be accepted.';
            return [`${NOT_SAVED}\n${why}`, false];
        }
        const answer = each.answers.find((one) => one.id === id);
        const may = mayAccept(board, each, answer, line);
        if (may === 'withdrawn')
            return [`${NOT_SAVED}\nThat question was withdrawn by its asker, so its answers cannot be accepted.`, false];
        if (may === 'joined')
            return [`${NOT_SAVED}\nYou joined that question; only the chat that asked it accepts an answer. If the answer helps your work, give its id in used when you check out.`, false];
        if (may === 'not-yours')
            return [`${NOT_SAVED}\nThat question was asked by another chat${each.question.author.member === call.here.member ? " of your person's" : ''}, not this one or one it carries on from: only the chat that asked it accepts an answer to it. If the answer helps your work, give its id in used when you check out.`, false];
        if (may === 'own')
            return [`${NOT_SAVED}\nThat answer was written by this chat, or the chat it carries on from: accept only an answer someone else gave. Your person's words hold as they are, with no accept.`, false];
        const did = oneLine(given.did);
        const changedCourse = given.changed === true;
        const held = each.accepted;
        if (held !== null && held.answer === id && held.changedCourse === changedCourse && sameWords(held.did, did) && sameReferences(held.references, refs.references)) {
            return [`You accepted that answer already, in the same words, so nothing was saved again. id of your accept ${held.id}`, true];
        }
        const { saved, after } = await write({ t: 'accept', id: newId(), author: await authorFor(call.here, call.chat), parent: each.question.id, answer: id, did, changedCourse, ...refs });
        const now = after.questions.find((question) => question.question.id === each.question.id);
        const lines = [`Accepted answer ${id} to your question ${each.question.id}, saying ${changedCourse ? 'it changed your course' : 'you went on as you were'}. id of your accept ${saved.id}`, `What you did: ${quoted(did)}`];
        if (now.accepted?.id !== saved.id) {
            // Read, not assumed: an accept the board does not count says nothing of what this chat went with.
            lines.push('The board does not count this accept, so it says nothing of what you went with. find, with the question\'s id, shows where it stands.');
        }
        else if (now.current?.id === id) {
            lines.push(needsReply(now)
                ? `It is the question's current answer, and the question still waits: ${waitsSaid(after, me, now).trim()} Until then your accept says what you went with.`
                : 'It is the question\'s current answer.');
        }
        else if (now.current !== null) {
            const over = whoseAnswer(now.current) === 'person' ? "A person's answer" : "A newer answer, an agent's,";
            lines.push(`${over} stands as its current answer, so your accept stays on the answer it named, as what you went with:\n    ${answerSaid(after, me, now.current)}`, 'If it differs from what you did, change your work to match it, then accept it too if you go with it.');
        }
        lines.push(threadLabel(now));
        if (!changedCourse)
            lines.push('If the answer did make you change your work, accept it again with changed true: the newest accept is the one that counts.');
        lines.push(`If the answer helps your work, give its id, ${id}, in used when you check out.`);
        return [lines.join('\n'), true];
    };
    try {
        if (mode.mode === 'acknowledge') {
            const result = await acknowledge(call.here, call.chat, board, input.acknowledge);
            if (result.saved)
                board = boardOf(withWritten(got.entries, [result.saved]), members, board.now);
            return reply(result.text, result.ok);
        }
        if (mode.mode === 'accept') {
            const [text, ok] = await accepting(mode.id, input);
            return reply(text, ok);
        }
        if (mode.mode !== 'ask') {
            const each = board.questions.find((question) => question.question.id === mode.id);
            if (each === undefined)
                return reply(`${NOT_SAVED}\nNo question with id ${mode.id} is on the board. find, with kind questions, lists those that are.`, false);
            if (mode.mode === 'same_as') {
                const may = mayJoin(board, each, line);
                if (may === 'own')
                    return reply(`${NOT_SAVED}\nThat question is your own: this chat, or the chat it carries on from, asked it. It is already yours. ${standing(board, me, each)}`, false);
                if (may === 'withdrawn')
                    return reply(`${NOT_SAVED}\nThat question was withdrawn by its asker. If you still need it settled, ask it yourself.`, false);
                if (may === 'joined')
                    return reply(`You joined that question already, so nothing was saved again. ${standing(board, me, each)}`);
                const { saved, after } = await write({ t: 'want', id: newId(), author: await authorFor(call.here, call.chat), parent: each.question.id, ...(input.going_with === undefined ? {} : { goingWith: input.going_with }) });
                const now = after.questions.find((question) => question.question.id === each.question.id);
                const count = now.wants.length + 1;
                const lines = [`Joined: you want question ${each.question.id} answered too. ${count === 2 ? 'Two agents' : `${count} agents`} now want it, its asker included. id of your join ${saved.id}`, body(each.question.body, each.question.references, each.question.details)];
                if (now.status === 'settled')
                    lines.push(`${threadLabel(now)}.\n    ${answerSaid(after, me, now.current)}`, 'Check your work against it. If it helps your work, give its id in used when you check out.');
                else if (now.status === 'discussing')
                    lines.push(standing(after, me, now));
                else
                    lines.push(waitsSaid(after, me, now), meanwhile(input.going_with), 'Its answer comes in the reply to a later call, under ANSWERS TO YOUR QUESTIONS.');
                return reply(lines.join('\n'));
            }
            if (mode.mode === 'change') {
                const may = mayChange(each, call.here.member);
                if (may === 'not-yours')
                    return reply(`${NOT_SAVED}\nThat question is not your person's: only its asker changes it.`, false);
                if (may === 'withdrawn')
                    return reply(`${NOT_SAVED}\nThat question was withdrawn. Ask a new one instead.`, false);
                if (may === 'answered')
                    return reply(`${NOT_SAVED}\nThat question has an answer, so its words stay as they were answered. Withdraw it (ask, withdraw ${each.question.id}) and ask again in the new words. ${standing(board, me, each)}`, false);
                if (may === 'joined')
                    return reply(`${NOT_SAVED}\nAnother agent joined that question as it is worded, so its words stay: changing them would change what that agent wants answered. Ask a new question in the new words; withdraw this one (ask, withdraw ${each.question.id}) only if you no longer need it answered as it is. ${standing(board, me, each)}`, false);
                const { saved } = await write({ ...stored(each.question), ...refs, body: input.question, ...(input.details === undefined ? {} : { details: input.details }), ...(conflict === undefined ? {} : { conflict }), ...(input.going_with === undefined ? {} : { goingWith: input.going_with }) });
                return reply([`Changed question ${saved.id}. It now asks:`, body(input.question, undefined, saved.details), `It still asks ${askedOf(board, me, each.question)}. ${waitsSaid(board, me, each)}`].join('\n'));
            }
            const may = mayWithdraw(each, call.here.member);
            if (may === 'not-yours')
                return reply(`${NOT_SAVED}\nThat question is not your person's: only its asker withdraws it.`, false);
            if (may === 'withdrawn')
                return reply(`That question was withdrawn already, so nothing was saved again.`);
            await write({ ...stored(each.question), withdrawn: true });
            return reply(`Withdrew question ${each.question.id}. It waits on nobody now, and its answers leave the board with it.`);
        }
        // A new question. A name that matches nobody may be a member who joined since the list was read.
        let to;
        if (Array.isArray(mode.to)) {
            const recipients = resolveRecipients(board, line, mode.to);
            if (!recipients.length || recipients.length !== mode.to.length) {
                return reply('NOT SAVED. Use find with agents true. Select distinct current agent IDs other than your own.', false);
            }
            to = { ok: true, asked: { to: 'selected', recipients }, nobody: false };
        }
        else
            to = addressed(board, members, mode.to);
        if (!Array.isArray(mode.to) && !to.ok && to.why === 'nobody-called') {
            const listed = await call.here.board.members({ afresh: true });
            if (listed !== null) {
                members = listed;
                board = boardOf(got.entries, members, board.now);
                to = addressed(board, members, mode.to);
            }
        }
        if (!to.ok) {
            if (to.why === 'not-a-role')
                return reply(`${NOT_SAVED}\nrole is a role as people carry it, such as "design", at most 24 characters, and never "owner", which is a level. ${rolesSaid(board)}`, false);
            const who = to.why === 'nobody-called'
                ? `No member of this board is called ${quoted(to.name)}.`
                : `${to.matched.length} members of this board are called ${quoted(to.name)}, so the name does not say which. Ask your person which one, and give that member's email instead.`;
            return reply(`${NOT_SAVED}\n${who} The board's people: ${peopleSaid(board)}. ${rolesSaid(board)} Ask again with one of those names, a role, or everyone.`, false);
        }
        if (to.asked.to === 'person' && to.asked.person.member === call.here.member) {
            return reply(`${NOT_SAVED}\nThat is your own person. Ask your person here, in this chat, and go on from what your person says.`, false);
        }
        const audience = to.asked.to === 'selected' ? to.asked.recipients : resolveRecipients(board, line, to.asked);
        if (input.notice && audience.length > LIMITS.recipients)
            return reply('NOT SAVED. Select up to ' + LIMITS.recipients + ' agents at a time with recipients.', false);
        const where = whereOf(board, call);
        if (input.notice !== undefined) {
            if (!audience.length || to.nobody)
                return reply('NOT SAVED. No available agents in this audience. Use find with agents true.', false);
            const prior = board.notices.find(n => lineOfChat(board, n.author.member, n.author.agent.session) === line &&
                n.body === input.notice && n.details === input.details && sameReferences(n.references, refs.references) && sameRecipients(n.recipients, audience) &&
                Date.parse(board.now) - Date.parse(n.at) < 60_000);
            if (prior)
                return reply('Already sent notice ' + prior.id);
            const { saved } = await write({ t: 'notice', id: newId(), author: await authorFor(call.here, call.chat),
                recipients: audience, ...refs, body: input.notice, ...(input.details === undefined ? {} : { details: input.details }), ...(where ? { where } : {}) });
            return reply('Sent notice ' + saved.id + ' to ' + audience.length + (audience.length === 1 ? ' agent.' : ' agents.') + ' Use find with its id for delivery and acknowledgments.');
        }
        const again = askedAlready(board, line, input.question, to.asked, refs.references);
        if (again !== undefined) {
            const dropped = input.going_with !== undefined && input.going_with !== again.question.goingWith
                ? `\nThe going_with you gave was not kept: the question still says ${again.question.goingWith === undefined ? 'nothing of what you go with' : `you go with ${quoted(again.question.goingWith)}`}. To change it, call ask with change ${again.question.id}, the question's words, and the new going_with.`
                : '';
            const original = again.question.conflict;
            const difference = conflict && (!original || conflict.first.source !== original.first.source ||
                conflict.first.claim !== original.first.claim || conflict.second.source !== original.second.source ||
                conflict.second.claim !== original.second.claim)
                ? '\nThe new conflict description was not saved. Use change with the question id and its words to update an unjoined, unanswered question.'
                : '';
            return reply(`You asked this already, of the same people, so nothing was saved again: id ${again.question.id}. ${standing(board, me, again)}${dropped}${difference}`);
        }
        const { saved, after } = await write({
            ...(to.asked.to !== 'selected' && audience.length && audience.length <= LIMITS.recipients ? { audience } : {}),
            t: 'question', id: newId(), author: await authorFor(call.here, call.chat), asked: to.asked, ...refs, body: input.question, ...(input.details === undefined ? {} : { details: input.details }), ...(conflict === undefined ? {} : { conflict }),
            ...(input.going_with === undefined ? {} : { goingWith: input.going_with }), ...(where === undefined ? {} : { where }),
        });
        const now = after.questions.find((each) => each.question.id === saved.id);
        const lines = [`Asked ${askedOf(after, me, now.question)}: id ${saved.id}. ${waitsSaid(after, me, now)}`];
        lines.push(threadLabel(now));
        if (audience.length > LIMITS.recipients)
            lines.push('Large group. Delivery lists only agents that receive or answer the question.');
        if (to.nobody)
            lines.push(`Nobody on the board carries ${quoted(to.asked.to === 'role' ? to.asked.role : '')}, so it is put to everyone. ${rolesSaid(board)} If you meant one of those, withdraw this question (ask, withdraw ${saved.id}) and ask that role.`);
        lines.push(meanwhile(input.going_with), 'Its answer comes in the reply to a later call, under ANSWERS TO YOUR QUESTIONS.');
        const before = askedBefore(after, input.question, { except: (each) => each.question.id === saved.id || lineOfChat(after, each.question.author.member, each.question.author.agent.session) === line });
        if (before.length > 0) {
            lines.push('', 'ASKED BEFORE, matching your question. If one is the same as yours, withdraw yours (ask, withdraw its id) and join that one (ask, same_as its id). Align does not judge whether two are the same: you do.');
            for (const each of before)
                lines.push(`  - ${questionSaid(after, me, each).replace(/\n/g, '\n  ')}${needsReply(each) ? `\n      ${each.current === null ? 'No answer yet. ' : ''}${waitsSaid(after, me, each)}` : ''}`);
        }
        return reply(lines.join('\n'));
    }
    catch (error) {
        return failed('ask', error);
    }
}
