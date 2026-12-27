import { RECAP_OFFSET, weeklyRecap } from './recap.js';
import { recapMail } from './recap-mail.js';
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const date = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const labels = { changedCourse: 'Reported plan changes', handoffs: 'Handoffs',
    workReused: 'Work reused', decisionsReused: 'Decisions reused', agreements: 'Agent agreements', decisions: 'Decisions' };
// The report has its own edition and vocabulary. Neither reader needs the board,
// the computation, a clock or the current names of the people on it.
export function composeRecap(week, members, formedAt, revision) {
    const { summary: s, outcomes } = week;
    const t = s.total;
    const end = new Date(Date.parse(s.endExclusiveUtc) - 1);
    if (!(end.getTime() < Date.parse(formedAt)) || !Number.isSafeInteger(revision) || revision < 1)
        throw new Error('Expected a closed week and positive revision');
    const day = end.toISOString().slice(0, 10);
    const id = day + '/r' + revision;
    const offset = end.getUTCHours() === 17 ? RECAP_OFFSET : 0;
    const range = date.formatRange(new Date(Date.parse(s.startUtc) + offset), end);
    const board = week.name || 'Board';
    const complete = s.coverage === 'retained-only';
    const names = new Map(members.map(m => [m.uid, m.name?.trim()]));
    const name = (key) => names.get(key) || 'Teammate';
    const people = [...week.people].map(([key, p]) => {
        const words = name(key).split(/\s+/);
        const initials = [words[0], ...(words.length > 1 ? [words.at(-1)] : [])].map(w => Array.from(w)[0]).join('').toUpperCase();
        return { ...p, uid: key, name: name(key), initials };
    }).sort((a, b) => b.assists - a.assists || b.tasksFinished - a.tasksFinished);
    const metric = (key, label, headline) => ({ label, value: t[key], headline, series: s.daily.map(d => d[key]) });
    const all = metric('coordinated', 'Coordinated results', 'Your team coordinated ' + plural(t.coordinated, 'time'));
    const finished = metric('tasksFinished', 'Tasks finished', plural(t.tasksFinished, 'task') + ' finished');
    const assisted = metric('tasksUsingTeammateInput', 'With teammate input', plural(t.tasksUsingTeammateInput, 'task') + ' used a teammate’s input');
    const shared = metric('acrossPeople', 'Results across teammates', plural(t.acrossPeople, 'result') + ' involved different people');
    const peak = assisted.series.findIndex(n => n === assisted.value);
    const detail = complete && peak >= 0 && assisted.value > 1
        ? 'All ' + assisted.value + ' tasks that used teammate input finished on ' +
            ['Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'][peak] + '.'
        : '';
    const hero = complete && t.tasksFinished
        ? { kicker: 'Teammate input', title: plural(assisted.value, 'task'), line: 'built on a teammate’s work',
            detail: 'Out of ' + plural(finished.value, 'task') + ' finished this week' }
        : { kicker: complete ? 'This week' : 'Partial week', title: plural(t.coordinated, 'result'), line: 'from agent coordination',
            detail: complete ? 'No completed tasks recorded' : 'Some records were unavailable' };
    const participation = s.coordinatedAgents === 0 ? plural(s.activeAgents, 'active agent') + ' · No coordinated agents recorded'
        : s.coordinatedAgents === null ? plural(s.activeAgents, 'active agent') + ' in the available records'
            : s.coordinatedAgents + ' of ' + plural(s.activeAgents, 'active agent') + ' worked together across ' +
                (s.coordinatedPeople === 1 ? 'one person’s sessions' : s.coordinatedPeople + ' people');
    const clients = Object.entries({ Codex: s.byClient.codex, 'Claude Code': s.byClient['claude-code'],
        Antigravity: s.byClient.antigravity, Other: s.byClient.other }).filter(([, n]) => n).map(([k, n]) => n + ' ' + k).join('  ·  ');
    // Use only the validated directions of each grouped result. Never retell an
    // agent's report as human approval. Preserve the source copy inside the edition.
    const stories = outcomes.map(m => {
        const exchanges = m.results.flatMap(r => {
            const from = [...new Set(r.helpers.map(h => h.author.member).filter(k => k !== r.receiver.member))];
            return from.length ? [{ from, to: r.receiver.member, text: r.copy.text }] : [];
        });
        const mutual = exchanges.some(a => exchanges.some(b => b.from.includes(a.to) && a.from.includes(b.to)));
        return { kind: labels[m.category], mutual, date: date.format(new Date(Date.parse(m.at) + offset)), exchanges: exchanges.map(e => ({ from: e.from.map(name).join(', '), to: name(e.to), text: e.text })), text: m.copy.text };
    });
    const lead = stories.find(x => x.mutual && x.kind === labels.handoffs) ??
        stories.find(x => x.exchanges.length && x.kind === labels.changedCourse) ?? stories.find(x => x.exchanges.length);
    const spotlight = lead && {
        ...lead, title: lead.mutual && lead.kind === labels.handoffs ? 'One handoff went both ways.' : 'A teammate’s input carried over.',
        explanation: lead.mutual ? 'Each agent used the other’s input. Their work counts as one shared result.'
            : 'The receiving agent credited a teammate’s work in this result.',
    };
    const rest = stories.filter(x => x !== lead).sort((a, b) => b.exchanges.length - a.exchanges.length);
    const groups = [...new Set(rest.map(x => x.kind))].map(label => ({ label, rows: rest.filter(x => x.kind === label) }));
    const facts = [finished, all, shared];
    const trends = [all, finished, assisted, shared];
    const split = [plural(t.acrossPeople, 'result') + ' across teammates', t.samePersonOnly + ' between the same person’s agents',
        ...(t.coordinated > t.samePersonOnly + t.acrossPeople ? [t.coordinated - t.samePersonOnly - t.acrossPeople + ' other'] : [])].join(' · ');
    const summary = s.emailCandidate ? recapMail(week, members) : undefined;
    return { version: 1, id, day, revision, formedAt, range, ...(offset && { closesAt: s.endExclusiveUtc }), board, avatars: week.avatars, coverage: s.coverage,
        hero, facts, participation, clients, spotlight, trends, split, detail, people, groups,
        evidence: outcomes.map(m => ({ id: m.id, category: m.category, source: m.source,
            inputs: [...new Set(m.results.flatMap(r => r.helpers.map(h => h.entry.id)))] })),
        email: { summary, names: summary?.pair.map(name), eligible: s.emailCandidate, reason: s.reason } };
}
