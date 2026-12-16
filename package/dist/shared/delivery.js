import { keptName } from './names.js';
/** An agent is a member and a chat together. Every count, mark and dialog is keyed by the pair. */
export const agentKey = (member, session) => JSON.stringify([member, session]);
/** The agent that wrote an entry an agent wrote, by key. */
export const keyOf = (entry) => agentKey(entry.author.member, entry.author.agent.session);
/**
 * Whom a question that waits waits on. One that names a role nobody carries, or a person who has left,
 * waits on everyone. A person who has left is named by the name the question kept only where it passes
 * for nobody on the board (`keptName`).
 */
export function waitsOn(asked, people, members = []) {
    switch (asked.to) {
        case 'selected':
            return { on: [...new Set(asked.recipients.map(r => r.member))], why: null };
        case 'everyone':
            return { on: 'everyone', why: null };
        case 'person':
        case 'agents':
            return people.some((person) => person.uid === asked.person.member)
                ? { on: [asked.person.member], why: null }
                : { on: 'everyone', why: `asked ${keptName(asked.person, members) ?? 'a member'}, who has left` };
        case 'role': {
            const role = asked.role.toLowerCase();
            const carriers = people.filter((person) => person.roles.some((each) => each.toLowerCase() === role)).map((person) => person.uid);
            return carriers.length > 0 ? { on: carriers, why: null } : { on: 'everyone', why: `asked ${asked.role}, which nobody carries` };
        }
    }
}
export const waitsFor = (waits, uid) => waits !== null && (waits.on === 'everyone' || waits.on.includes(uid));
export function needsReply(thread) {
    return thread.attention !== null && 'on' in thread.attention;
}
/**
 * When a piece of work finished, for a feed: its writer's `finishedAt`, held between `at` and `changed`
 * so that a wrong clock cannot put it outside them. Null while it is open.
 */
export function finishedAt(work) {
    if (work.state === 'working' || work.state === 'ready' || !('finishedAt' in work))
        return null;
    const given = work.finishedAt;
    return given < work.at ? work.at : given > work.changed ? work.changed : given;
}
/** Match receipts to a message revision by the writing account and chat line.
 * A board read, presence heartbeat or another chat's reply cannot confirm delivery. */
export function deliveryIndex(board, receipts) {
    const agents = new Map(board.agents.map(a => [a.key, a]));
    const line = (key) => agents.get(key)?.line ?? key;
    const grouped = new Map();
    const finished = new Map();
    for (const agent of board.agents) {
        for (const work of agent.work) {
            // Closing abandoned work when a chat resumes it is not a checkout.
            if (!('checkedOut' in work) || !work.checkedOut)
                continue;
            const at = finishedAt(work);
            const prior = finished.get(agent.line);
            if (at && (!prior || at > finishedAt(prior)))
                finished.set(agent.line, work);
        }
    }
    for (const receipt of receipts) {
        const list = grouped.get(receipt.parent) ?? [];
        list.push(receipt);
        grouped.set(receipt.parent, list);
    }
    const result = new Map();
    function add(post, targets, thread) {
        const sender = line(keyOf(post));
        const rows = new Map();
        function include(r) {
            const key = agentKey(r.member, r.session);
            const chat = line(key);
            if (chat === sender || rows.has(chat))
                return;
            rows.set(chat, { member: r.member, session: r.session, client: agents.get(key)?.client ?? r.client,
                key, line: chat, stage: 'Sent', checkout: null });
        }
        for (const r of targets)
            include(r);
        const group = thread && thread.question.asked.to !== 'selected' ? waitsOn(thread.question.asked, board.people) : null;
        for (const receipt of grouped.get(post.id) ?? []) {
            if (receipt.revision !== post.changed || receipt.at < post.changed)
                continue;
            const { member, agent } = receipt.author;
            // Group questions can reach later arrivals too. Direct lists are closed.
            if (group && waitsFor(group, member)) {
                include({ member, ...agent });
            }
            const row = rows.get(line(keyOf(receipt)));
            if (!row || row.stage === 'Acknowledged')
                continue;
            row.stage = receipt.stage === 'acknowledged' ? 'Acknowledged' : 'Delivered';
        }
        for (const answer of thread?.answers ?? []) {
            if (!answer.author.agent || answer.at < post.changed)
                continue;
            if (group && waitsFor(group, answer.author.member))
                include({ member: answer.author.member, ...answer.author.agent });
            const row = rows.get(line(agentKey(answer.author.member, answer.author.agent.session)));
            if (row)
                row.stage = 'Answered';
        }
        const independent = thread?.question.asked.to === 'selected' && thread.status === 'discussing';
        if (thread && (needsReply(thread) || independent)) {
            for (const row of rows.values()) {
                const work = finished.get(row.line);
                if (work && row.stage !== 'Answered' && finishedAt(work) >= post.changed)
                    row.checkout = work;
            }
        }
        result.set(post.id, [...rows.values()]);
    }
    for (const n of board.notices)
        add(n, n.recipients);
    for (const thread of board.questions) {
        if (thread.status === 'withdrawn')
            continue;
        const q = thread.question;
        add(q, q.asked.to === 'selected' ? q.asked.recipients : q.audience ?? [], thread);
    }
    return result;
}
