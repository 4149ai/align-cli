import { uid } from './accounts.js';
import { checkObject, count, list, matching, oneOf, required } from './check.js';
import { AVATAR_STYLES } from './types.js';
export function recapMail(week, members) {
    const { daily, total, activeAgents, coordinatedAgents, coordinatedPeople } = week.summary;
    const known = new Set(members.map(m => m.uid));
    // One credit per direction per distinct result, even with several citations.
    const edges = new Map();
    for (const m of week.outcomes)
        for (const { helpers, receiver } of m.results) {
            for (const { author } of helpers) {
                const a = author.member, b = receiver.member;
                if (a === b || !known.has(a) || !known.has(b))
                    continue;
                if (!edges.has(a))
                    edges.set(a, new Map());
                const byReceiver = edges.get(a);
                if (!byReceiver.has(b))
                    byReceiver.set(b, new Set());
                byReceiver.get(b).add(m.id);
            }
        }
    let pair = [], helped = 0, returned = 0;
    for (const [a, row] of edges)
        for (const [b, results] of row) {
            const back = edges.get(b)?.get(a)?.size ?? 0;
            if (results.size > helped || (results.size === helped && back > returned)) {
                pair = [a, b];
                helped = results.size;
                returned = back;
            }
        }
    return {
        art: week.avatars, finished: daily.map(d => d.tasksFinished), assisted: daily.map(d => d.tasksUsingTeammateInput),
        results: daily.map(d => d.coordinated), shared: daily.map(d => d.acrossPeople),
        active: activeAgents, together: coordinatedAgents ?? 0, people: coordinatedPeople ?? 0,
        reused: total.workReused + total.decisionsReused, changes: total.changedCourse, handoffs: total.handoffs,
        pair, helped, returned,
    };
}
const number = matching(x => !count(x) && Number(x) <= 10_000_000, 'a bounded count');
const n = required(number);
const days = required(matching(x => Array.isArray(x) && x.length === 7 && !list(number, 7)(x), 'seven counts'));
export function readRecapMail(value) {
    const result = checkObject({
        art: required(oneOf(...AVATAR_STYLES)), finished: days, assisted: days, results: days, shared: days,
        active: n, together: n, people: n, reused: n, changes: n, handoffs: n, pair: required(list(uid, 2)), helped: n, returned: n,
    }, value, 'refuse');
    if (!result.ok)
        return;
    const m = result.value;
    const total = m.results.reduce((a, b) => a + b, 0);
    if (!total || m.changes + m.handoffs + m.reused > total || m.together > m.active || m.people > m.together ||
        m.assisted.some((v, i) => v > m.finished[i]) || m.shared.some((v, i) => v > m.results[i]) ||
        m.pair.length !== (m.helped ? 2 : 0) || (m.helped && m.pair[0] === m.pair[1]) ||
        m.returned > m.helped || m.helped > m.shared.reduce((a, b) => a + b, 0))
        return;
    return m;
}
