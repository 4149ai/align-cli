// Read only on an authorized device. Evidence and person keys stay here.
import { boardOf } from './board.js';
import { agentKey, finishedAt } from './delivery.js';
import { LIMITS } from './limits.js';
import { momentsOf } from './moments.js';
import {} from './types.js';
const DAY = 86_400_000;
const WEEK = 7 * DAY;
// The Unix epoch was a Thursday. Recaps start at 00:00 UTC on Friday.
const weekNumber = (at) => Math.floor((Date.parse(at) - DAY) / WEEK);
export function recapStart(at) {
    return weekNumber(at) * WEEK + DAY;
}
// Close at 18:00 UTC Thursday, one hour before Friday 09:00 in UTC+14.
// Keep the separate local date-range tool on its original UTC boundaries.
export const RECAP_OFFSET = 6 * 3_600_000;
export const editionBoundary = (at) => recapStart(new Date(Date.parse(at) + RECAP_OFFSET).toISOString()) - RECAP_OFFSET;
const editionNumber = (at) => (editionBoundary(at) + RECAP_OFFSET - DAY) / WEEK;
// Only an open piece of work carried into another week needs a marker.
// Preserve object identity on a repeat so an unchanged check-in stays a no-op.
export function laterCheckIns(work, now) {
    const previous = work.recapWeeks;
    const week = editionNumber(now);
    if (week <= (previous?.at(-1) ?? editionNumber(work.at)))
        return previous;
    return [...previous ?? [], week].slice(-LIMITS.recapWeeks);
}
const counts = () => ({
    coordinated: 0, handoffs: 0, workReused: 0, decisionsReused: 0, changedCourse: 0,
    agreements: 0, decisions: 0, tasksFinished: 0, tasksUsingTeammateInput: 0, impactReports: 0, acrossPeople: 0, samePersonOnly: 0,
    effects: { 'changed-plan': 0, 'reused-work': 0, 'skipped-investigation': 0, 'avoided-question': 0, 'prevented-conflict': 0 },
});
/** Seven days of retained evidence, never a count of model invocations or a savings estimate.
 * The last closed week is the default. Test lines are identities, never guessed from prose.
 * Callers that have no board key must not receive the member or evidence maps. */
export function weeklyRecap(entries, members, now, coverage, start = recapStart(now) - WEEK) {
    if (!Number.isFinite(start))
        throw new RangeError('Expected week boundary');
    const offset = start === editionBoundary(new Date(start).toISOString()) ? RECAP_OFFSET : 0;
    if (!offset && start !== recapStart(new Date(start).toISOString()))
        throw new RangeError('Expected week boundary');
    const end = start + WEEK;
    const day = (at) => Math.floor((Date.parse(at) - start) / DAY);
    const inside = (at) => day(at) >= 0 && day(at) < 7;
    const board = boardOf(entries, members, now);
    const lines = new Map(board.agents.map(a => [a.key, a.line]));
    const line = ({ member, agent }) => lines.get(agentKey(member, agent.session)) ?? agentKey(member, agent.line ?? agent.session);
    const test = (a) => coverage.testLines?.has(line(a));
    const active = new Map();
    const connected = new Set();
    const people = new Map();
    function person(member) {
        let p = people.get(member);
        if (!p)
            people.set(member, p = { active: 0, coordinated: 0, tasksFinished: 0, assists: 0 });
        return p;
    }
    const daily = Array.from({ length: 7 }, counts);
    const total = counts();
    const work = new Map();
    // Use validated thread actions. Work can outlive a removed resource, so its
    // start and checkout still count even if the board can no longer show it.
    const actions = [...board.notices, ...board.notes, ...board.questions.flatMap(q => [q.question, ...q.answers, ...q.acceptances, ...q.replies, ...q.joins])];
    const direct = new Set();
    for (const e of actions) {
        if (!inside(e.at))
            continue;
        if (!e.author.agent) {
            direct.add(e.author.member);
            continue;
        }
        const a = { ...e.author, agent: e.author.agent };
        if (!test(a))
            active.set(line(a), a);
    }
    for (const e of entries) {
        if (e.t !== 'work' || test(e.author))
            continue;
        work.set(e.id, e);
        const carried = e.recapWeeks?.includes((start + offset - DAY) / WEEK) && Date.parse(e.at) < start && Date.parse(e.changed) >= start;
        const at = e.state === 'finished' && e.checkedOut && !e.joinedInto ? finishedAt(e) : null;
        if (inside(e.at) || carried || (at && inside(at)))
            active.set(line(e.author), e.author);
        if (!at || !inside(at))
            continue;
        daily[day(at)].tasksFinished++;
        total.tasksFinished++;
        person(e.author.member).tasksFinished++;
    }
    const outcomes = [];
    const highlights = [];
    const reuse = new Map();
    const decisions = new Map(board.questions.flatMap(q => q.status === 'settled' ? [[q.answerId, q.settledAt]] : []));
    const helpedTasks = new Set();
    for (const m of momentsOf(board, 'recap')) {
        if (m.parties.some(p => p.agent && test({ ...p, agent: p.agent })))
            continue;
        // Count tasks by checkout date, even when a joint story closes later.
        // A late acceptance alone cannot establish use during the original task.
        for (const r of m.results) {
            const task = r.source.type === 'work' ? work.get(r.source.id) : undefined;
            if (task?.state !== 'finished' || !task.checkedOut || task.joinedInto || helpedTasks.has(task.id))
                continue;
            const at = finishedAt(task);
            if (!inside(at) || !task.used?.length)
                continue;
            const cited = new Set(task.used.map(id => board.workRedirects.get(id) ?? id));
            if (!r.helpers.some(h => h.author.member !== task.author.member && cited.has(h.entry.id)))
                continue;
            helpedTasks.add(task.id);
            daily[day(at)].tasksUsingTeammateInput++;
            total.tasksUsingTeammateInput++;
        }
        if (!inside(m.at))
            continue;
        const assisted = new Set();
        const effects = new Set();
        const fresh = ![m.id, ...m.works].some(id => coverage.featured?.has(id));
        let decision = false;
        let agentLink = false;
        for (const r of m.results) {
            const w = r.source.type === 'work' ? work.get(r.source.id) : undefined;
            if (w?.state === 'finished' && w.checkedOut) {
                // The checkout may itself settle an answer. Only a decision that
                // predates this task counts as reuse of an existing decision.
                decision ||= !!w.used?.some(id => {
                    const settled = decisions.get(id);
                    return settled !== undefined && settled < w.at;
                });
                // A later answer can re-date the board story, never the original impact report.
                if (w.impact && inside(finishedAt(w)))
                    effects.add(w.impact);
            }
            if (r.helpers.length)
                connected.add(line(r.receiver));
            for (const h of r.helpers) {
                agentLink = true;
                connected.add(line(h.author));
                if (h.author.member !== r.receiver.member)
                    assisted.add(h.author.member);
                if (!fresh || w?.state !== 'finished' || !w.checkedOut || !inside(finishedAt(w)))
                    continue;
                const id = h.entry.id;
                const row = reuse.get(id) ?? { results: new Set(), receivers: new Set() };
                row.results.add(m.id);
                row.receivers.add(line(r.receiver));
                reuse.set(id, row);
            }
        }
        for (const member of assisted)
            person(member).assists++;
        const category = m.kind === 'handoff' ? 'handoffs' : m.kind === 'change' ? 'changedCourse'
            : m.kind === 'decision' ? 'decisions' : m.kind === 'agreement' ? 'agreements'
                : decision ? 'decisionsReused' : 'workReused';
        outcomes.push({ ...m, category });
        for (const row of [daily[day(m.at)], total]) {
            row.coordinated++;
            row[category]++;
            if (assisted.size)
                row.acrossPeople++;
            else if (agentLink)
                row.samePersonOnly++;
            if (effects.size)
                row.impactReports++;
            for (const effect of effects)
                row.effects[effect]++;
        }
        if (fresh && effects.size)
            highlights.push({ id: m.id, effects: [...effects], works: m.works });
    }
    const repeated = [...reuse].filter(([, r]) => r.results.size > 1 && r.receivers.size > 1)
        .sort((a, b) => b[1].receivers.size - a[1].receivers.size);
    const byClient = { codex: 0, 'claude-code': 0, antigravity: 0, other: 0 };
    let coordinated = 0;
    for (const [key, { member, agent: { client } }] of active) {
        byClient[client === 'codex' || client === 'claude-code' || client === 'antigravity' ? client : 'other']++;
        person(member).active++;
        if (connected.has(key)) {
            coordinated++;
            person(member).coordinated++;
        }
    }
    const partial = !!(coverage.unreadable || board.leftOut || end > Date.parse(now) ||
        start < (offset ? editionBoundary(now) : recapStart(now)) - LIMITS.recapWeeks * WEEK ||
        (coverage.retentionDays !== null && start < Date.parse(now) - coverage.retentionDays * DAY));
    const reason = partial ? 'partial' : highlights.length ? 'reported-effect' : repeated.length ? 'repeated-use' : 'no-highlight';
    const summary = {
        startUtc: new Date(start).toISOString(), endExclusiveUtc: new Date(end).toISOString(),
        coverage: partial ? 'partial' : 'retained-only', activeAgents: active.size, byClient,
        activePeople: [...people.values()].filter(p => p.active).length, directParticipants: direct.size,
        coordinatedPeople: partial ? null : [...people.values()].filter(p => p.coordinated).length,
        coordinatedAgents: partial ? null : coordinated, total, daily,
        mostReceiversOfOneSource: repeated[0]?.[1].receivers.size ?? 0,
        emailCandidate: reason === 'reported-effect' || reason === 'repeated-use', reason,
    };
    return { summary, people, highlights, repeated, outcomes, name: board.name, avatars: board.avatars };
}
