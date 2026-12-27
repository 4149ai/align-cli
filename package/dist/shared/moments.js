// Group current decisions and reported uses for the work detail and canvas.
// The canvas chooses highlights without narrowing the underlying record.
import { lateUses } from './late-use.js';
import { outcomeOf } from './board.js';
import { agentKey, finishedAt } from './delivery.js';
import { whoseAnswer } from './words.js';
function evidence(board) {
    const lines = new Map(board.agents.map(agent => [agent.key, agent.line]));
    const identity = (author) => {
        if (!author.agent)
            return author.member;
        const key = agentKey(author.member, author.agent.session);
        return lines.get(key) ?? key;
    };
    const works = board.agents.flatMap(agent => agent.work);
    const inputs = new Map();
    for (const work of works)
        inputs.set(work.id, { author: work.author, at: work.at, work: work.id, entry: work });
    for (const post of board.notices)
        inputs.set(post.id, { author: post.author, at: post.at, entry: post });
    for (const note of board.notes)
        inputs.set(note.id, {
            entry: note, author: note.author, at: note.at, ...(note.work && { work: board.workRedirects.get(note.work) ?? note.work }),
        });
    for (const thread of board.questions) {
        if (thread.status === 'withdrawn')
            continue;
        // Several proposals can inform one checkout without constituting a
        // decision. A timeout or a newer proposal does not revoke that use.
        // Once a decision holds, only the chosen answer can support a report.
        const challenged = new Set(thread.replies.map(reply => reply.answer));
        for (const answer of thread.answers) {
            if (thread.status === 'settled' ? thread.answerId !== answer.id : challenged.has(answer.id))
                continue;
            const author = whoseAnswer(answer) === 'person'
                ? { member: answer.author.member, name: answer.author.name } : answer.author;
            inputs.set(answer.id, { author, at: answer.at, thread: thread.question.id, entry: answer });
        }
    }
    const rules = new Set(board.rules.map(rule => rule.id));
    function resolve(author, used) {
        const sources = [];
        for (const id of new Set(used.map(id => board.workRedirects.get(id) ?? id))) {
            if (rules.has(id))
                continue;
            const source = inputs.get(id);
            // A missing or superseded source could have been the entire basis of
            // a multi-source claim. Do not silently attach it to the survivors.
            if (!source)
                return [];
            if (identity(source.author) !== identity(author))
                sources.push(source);
        }
        return sources;
    }
    const participants = (authors) => {
        const unique = new Map();
        for (const a of authors)
            if (!unique.has(identity(a)))
                unique.set(identity(a), a);
        return [...unique.values()];
    };
    return { works, resolve, participants, identity };
}
/** Called before checkout writes anything. Check again on read as sources can change. */
export function canReport(board, author, used) {
    return evidence(board).resolve(author, used).length > 0;
}
/** Citing a rule, a human answer or this chat's own work is not agent coordination. */
export function usedAgentInput(board, author, used) {
    return used.length > 0 && evidence(board).resolve(author, used).some(source => !!source.author.agent);
}
const priority = { handoff: 5, change: 4, reuse: 3, applied: 3, agreement: 2, decision: 1 };
const rank = (m) => (m.copy.from === 'headline' ? 6 : m.copy.from === 'intent' ? -6 : 0) + priority[m.kind];
const strongest = (a, b) => rank(b) - rank(a) || b.at.localeCompare(a.at) || a.id.localeCompare(b.id);
/** Collapse two checkouts only when the works met and each explicitly
 * used the other's work or a contribution made during that work. */
function reciprocal(a, b, identity) {
    const cites = (x, y) => x.inputs.some(s => {
        if (s.at > x.moment.at || identity(s.author) !== identity(y.work.author))
            return false;
        return s.work ? s.work === y.work.id : s.at >= y.work.at && s.at <= y.moment.at;
    });
    return a.work.at <= b.moment.at && b.work.at <= a.moment.at && cites(a, b) && cites(b, a);
}
// Two reports about the same input and same delivered change can describe
// one conflict even if neither agent cited the other's checkout. A shared
// branch or a common answer on its own is not enough.
function sameConflict(a, b) {
    const x = a.work, y = b.work;
    if (x.state !== 'finished' || y.state !== 'finished' || !x.checkedOut || !y.checkedOut ||
        x.impact !== 'prevented-conflict' || y.impact !== x.impact ||
        x.at > finishedAt(y) || y.at > finishedAt(x))
        return false;
    const [left] = x.where, [right] = y.where;
    if (x.where.length !== 1 || y.where.length !== 1 || !left?.repository || !right?.repository ||
        left.resource !== right.resource)
        return false;
    const first = left.repository, second = right.repository;
    const sameTarget = first.pr && second.pr ? first.pr === second.pr :
        !!first.readySha && first.readySha === second.readySha;
    return sameTarget && a.inputs.some(s => b.inputs.some(t => s.entry.id === t.entry.id));
}
export function momentsOf(board, purpose = 'display') {
    const { works, resolve, participants, identity } = evidence(board);
    // Credit the first eligible contribution from each distinct chat. A person
    // speaking through an agent is still a person in the resolved evidence.
    function helpers(receiver, inputs, end) {
        const seen = new Set([identity(receiver)]);
        const sources = inputs.map(({ author, at, entry }) => {
            const done = entry.t === 'work' ? finishedAt(entry) : null;
            return { author, at: done && done <= end ? done : at, entry };
        }).sort((a, b) => a.at.localeCompare(b.at) || a.entry.id.localeCompare(b.entry.id));
        return sources.flatMap(({ author, at, entry }) => {
            if (!author.agent || at > end || seen.has(identity(author)))
                return [];
            seen.add(identity(author));
            return [{ author: { ...author, agent: author.agent }, at, entry }];
        });
    }
    const threads = new Map();
    for (const thread of board.questions) {
        if (thread.status !== 'settled')
            continue;
        const outcome = outcomeOf(board, thread);
        if (outcome.is !== 'agreed' && outcome.is !== 'person')
            continue;
        const { question: q } = thread;
        const accept = outcome.is === 'agreed' ? outcome.accepted : null;
        // An ordinary acknowledgement can become meaningful at checkout.
        if (accept && !accept.headline && !accept.changedCourse)
            continue;
        const author = outcome.answer.author;
        const entry = accept ?? outcome.answer;
        const source = { type: 'thread', id: q.id, entry: outcome.answer.id };
        const copy = accept?.headline ? { from: 'headline', text: accept.headline }
            : accept?.did ? { from: 'action', text: accept.did } : { from: 'question', text: q.body };
        threads.set(q.id, {
            id: q.id, source, at: entry.at, locations: [q.where ?? []],
            kind: !accept ? 'decision' : accept.changedCourse ? 'change' : 'agreement',
            copy, results: accept ? [{ receiver: q.author, start: q.at, at: entry.at, source, copy,
                    helpers: helpers(q.author, resolve(q.author, [outcome.answer.id]), entry.at) }] : [],
            parties: [q.author, accept ? author : { member: author.member, name: author.name }],
            threads: [q.id], works: [],
        });
    }
    const results = new Map();
    const cited = new Set();
    // Only the first checkout after a decision can inherit that decision's copy.
    // Later uses can have their own outcome, but never replay the same agreement.
    const late = lateUses(board);
    const ordered = works.filter(work => work.state === 'finished' && (work.used?.length || late.has(work.id)) && !work.joinedInto)
        .sort((a, b) => finishedAt(a).localeCompare(finishedAt(b)) || a.id.localeCompare(b.id));
    for (const work of ordered) {
        if (work.state !== 'finished')
            continue;
        const added = late.get(work.id) ?? [];
        const effects = new Map(added.map(use => [use.answer, use]));
        const inputs = resolve(work.author, [...work.used ?? [], ...effects.keys()]);
        if (!inputs.length || inputs.some(s => s.at > (effects.get(s.entry.id)?.at ?? work.changed)))
            continue;
        // A later use has its own relay time. Never move the session's finish or
        // backdate an additional contribution to the original checkout.
        const lastInput = [...inputs, ...added].reduce((end, s) => s.at > end ? s.at : end, finishedAt(work));
        const ids = [...new Set(inputs.flatMap(s => s.thread ? [s.thread] : []))];
        const related = ids.flatMap(id => {
            const moment = threads.get(id);
            return moment && moment.kind !== 'decision' && !cited.has(id) && (moment.at <= work.changed || added.some(use => use.question === id)) && identity(moment.parties[0]) === identity(work.author)
                ? [moment] : [];
        }).sort(strongest);
        const at = related.reduce((end, m) => m.at > end ? m.at : end, lastInput);
        const lead = related[0];
        // Human decisions retain their own speaker and answer. An agent's
        // description of applying one is a separate claim about its work.
        const humanOnly = inputs.every(s => !s.author.agent);
        if (humanOnly && !work.headline && !work.impact && !added.length)
            continue;
        // One acceptance cannot describe what several other sources did.
        const inherit = !work.headline && inputs.length === 1 && lead && lead.copy.from !== 'question';
        const copy = inherit ? lead.copy
            : work.headline ? { from: 'headline', text: work.headline }
                : inputs.length === 1 && added[0] ? { from: 'action', text: added[0].did }
                    : work.summary ? { from: 'summary', text: work.summary } : { from: 'intent', text: work.intent };
        const moment = {
            id: work.id, at, locations: [work.where],
            source: inherit ? lead.source : { type: 'work', id: work.id },
            kind: humanOnly ? 'applied' : related.some(m => m.kind === 'change') || added.some(use => use.changedCourse) ? 'change' : 'reuse',
            parties: participants([work.author, ...inputs.map(s => s.author)]), copy, threads: ids, works: [work.id],
            results: [{ receiver: work.author, start: work.at, at, copy, source: { type: 'work', id: work.id },
                    helpers: helpers(work.author, inputs, at) }],
        };
        for (const m of related) {
            // A late addition must not turn an already grouped acceptance back
            // into a standalone result, even when the checkout has no headline.
            cited.add(m.id);
            // The board can show an acceptance's own words alongside a multi-source
            // result. In a recap, count that in-task acceptance with its checkout.
            const during = work.at <= m.at && m.at <= finishedAt(work);
            if (work.headline || inherit || added.length || (purpose === 'recap' && during))
                threads.delete(m.id);
        }
        results.set(work.id, { moment, work, inputs });
    }
    // A meeting may be recorded by either side, including just the weaker report.
    const peers = new Map();
    const connect = (id, peer) => {
        if (!peers.has(id))
            peers.set(id, new Set());
        peers.get(id).add(peer);
    };
    for (const { work } of results.values()) {
        for (const met of work.met ?? []) {
            const peer = board.workRedirects.get(met.work) ?? met.work;
            if (peer === work.id || !results.has(peer))
                continue;
            connect(work.id, peer);
            connect(peer, work.id);
        }
    }
    const merged = new Set();
    const moments = [...threads.values()];
    // One handoff per pair. Avoid transitive grouping through a busy agent.
    for (const a of [...results.values()].sort((a, b) => strongest(a.moment, b.moment))) {
        if (merged.has(a.work.id))
            continue;
        const candidates = [...(peers.get(a.work.id) ?? [])].map(id => results.get(id))
            .sort((x, y) => strongest(x.moment, y.moment));
        for (const b of candidates) {
            if (merged.has(b.work.id))
                continue;
            if (!reciprocal(a, b, identity) && !(purpose === 'recap' && sameConflict(a, b)))
                continue;
            const first = a.moment;
            const other = b.moment;
            merged.add(first.id);
            merged.add(other.id);
            // Open the work for a handoff so both sides and their sources are reachable.
            moments.push({ ...first, kind: 'handoff',
                // The opening graph must point to the work that owns the headline.
                results: [...first.results, ...other.results],
                locations: [...first.locations, ...other.locations], source: { type: 'work', id: first.id },
                at: first.at > other.at ? first.at : other.at,
                parties: participants([...first.parties, ...other.parties]), works: [first.id, other.id],
                threads: [...new Set([...first.threads, ...other.threads])] });
            break;
        }
    }
    for (const { moment } of results.values())
        if (!merged.has(moment.id))
            moments.push(moment);
    return moments.sort(strongest);
}
