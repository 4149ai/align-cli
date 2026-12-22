// Activity keeps the full history. A canvas moment needs a current decision
// or a first-hand report backed by another participant's contribution.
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
        inputs.set(work.id, { author: work.author, at: work.at, work: work.id });
    for (const post of board.notices)
        inputs.set(post.id, { author: post.author, at: post.at });
    for (const note of board.notes)
        inputs.set(note.id, {
            author: note.author, at: note.at, ...(note.work && { work: board.workRedirects.get(note.work) ?? note.work }),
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
            inputs.set(answer.id, { author, at: answer.at, thread: thread.question.id });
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
const priority = { handoff: 5, change: 4, reuse: 3, applied: 3, agreement: 2, decision: 1 };
const rank = (m) => (m.copy.from === 'headline' ? 6 : 0) + priority[m.kind];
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
export function momentsOf(board) {
    const { works, resolve, participants, identity } = evidence(board);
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
        threads.set(q.id, {
            id: q.id, source: { type: 'thread', id: q.id, entry: outcome.answer.id }, at: entry.at, locations: [q.where ?? []],
            kind: !accept ? 'decision' : accept.changedCourse ? 'change' : 'agreement',
            copy: accept?.headline ? { from: 'headline', text: accept.headline }
                : accept?.did ? { from: 'action', text: accept.did } : { from: 'question', text: q.body },
            parties: [q.author, accept ? author : { member: author.member, name: author.name }],
            threads: [q.id], works: [],
        });
    }
    const results = new Map();
    const covered = new Set();
    // Only the first checkout after a decision can inherit that decision's copy.
    // Later uses can have their own outcome, but never replay the same agreement.
    const ordered = works.filter(work => work.state === 'finished' && work.used?.length && !work.joinedInto)
        .sort((a, b) => finishedAt(a).localeCompare(finishedAt(b)) || a.id.localeCompare(b.id));
    for (const work of ordered) {
        if (work.state !== 'finished' || !work.used)
            continue;
        const at = finishedAt(work);
        const inputs = resolve(work.author, work.used);
        if (!inputs.length)
            continue;
        const ids = [...new Set(inputs.flatMap(s => s.thread ? [s.thread] : []))];
        const related = ids.flatMap(id => {
            const moment = threads.get(id);
            return moment && moment.kind !== 'decision' && !covered.has(id) && moment.at <= at && identity(moment.parties[0]) === identity(work.author)
                ? [moment] : [];
        }).sort(strongest);
        const lead = related[0];
        // Human decisions retain their own speaker and answer. An agent's
        // description of applying one is a separate claim about its work.
        const humanOnly = inputs.every(s => !s.author.agent);
        if (humanOnly && !work.headline)
            continue;
        const inherit = !work.headline && lead && (lead.copy.from === 'headline' || !work.summary ||
            (related.length === 1 && ids.length === 1 && lead.copy.from === 'action'));
        const copy = inherit ? lead.copy
            : work.headline ? { from: 'headline', text: work.headline }
                : work.summary ? { from: 'summary', text: work.summary } : { from: 'intent', text: work.intent };
        const moment = {
            id: work.id, at, locations: [work.where],
            source: inherit ? lead.source : { type: 'work', id: work.id },
            kind: humanOnly ? 'applied' : related.some(m => m.kind === 'change') ? 'change' : 'reuse',
            parties: participants([work.author, ...inputs.map(s => s.author)]), copy, threads: ids, works: [work.id],
        };
        for (const m of related)
            covered.add(m.id);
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
    const moments = [...threads.values()].filter(m => !covered.has(m.id));
    // One handoff per pair. Avoid transitive grouping through a busy agent.
    for (const a of [...results.values()].sort((a, b) => strongest(a.moment, b.moment))) {
        if (merged.has(a.work.id))
            continue;
        const candidates = [...(peers.get(a.work.id) ?? [])].map(id => results.get(id))
            .sort((x, y) => strongest(x.moment, y.moment));
        for (const b of candidates) {
            if (merged.has(b.work.id) || !reciprocal(a, b, identity))
                continue;
            const first = a.moment;
            const other = b.moment;
            merged.add(first.id);
            merged.add(other.id);
            // Open the work for a handoff so both sides and their sources are reachable.
            moments.push({ ...first, kind: 'handoff',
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
