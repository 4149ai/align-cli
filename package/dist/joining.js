// Joining is a read of the team's work. Only the agent with the checkout
// can tell if a connection is real and use the existing ask/answer flow.
import { cutTo, finishedAt, lineOfChat, newestFirst, oneLine, quoted, threadLabel, whoseAnswer } from './shared/index.js';
import { addressBook } from './delivery.js';
import { nameOf, productName } from './say.js';
const short = (text) => quoted(cutTo(oneLine(text), 180));
/** Prefer this checkout but leave room for work on the other side of an interface. */
function teamWork(board, member, chat, repo) {
    const repos = new Map(board.resources.filter(r => r.kind === 'repository').map(r => [r.id, r.title]));
    const location = (where) => {
        const local = where.some(touch => touch.resource === repo);
        const id = local ? repo : where.find(touch => repos.has(touch.resource))?.resource;
        return id && repos.has(id) ? { local, label: short(repos.get(id)) } : null;
    };
    const sender = lineOfChat(board, member, chat);
    const peers = addressBook(board, sender);
    const active = peers.flatMap(a => {
        if (a.state !== 'at work')
            return [];
        const work = a.open.find(w => w.where.some(t => t.resource === repo)) ?? a.open.find(w => location(w.where));
        const at = work && location(work.where);
        if (!at || !work)
            return [];
        const who = short(nameOf(board, a.member, 'Teammate') + ' · ' + productName(a.client));
        return [{ ...at, when: work.changed, text: `  In progress in ${at.label} · ${who} · agent:${a.entry.id} · ${short(work.intent)}` }];
    }).sort((a, b) => b.when.localeCompare(a.when));
    const here = active.filter(a => a.local);
    const elsewhere = active.filter(a => !a.local);
    const selected = [...here.slice(0, 2), ...elsewhere, ...here.slice(2)].slice(0, 3);
    const since = Date.parse(board.now) - 7 * 86_400_000;
    const members = new Set(board.people.map(p => p.uid));
    const recent = board.agents.filter(a => a.line !== sender && members.has(a.member)).flatMap(a => a.work.flatMap(w => {
        if (w.state !== 'finished' || !w.summary)
            return [];
        const when = finishedAt(w);
        if (!when || Date.parse(when) < since)
            return [];
        const at = location(w.where);
        return at ? [{ ...at, when, text: `  Agent report in ${at.label} · ${short(nameOf(board, a.member, 'Teammate'))} · ${short(w.summary)}` }] : [];
    })).sort((a, b) => Number(b.local) - Number(a.local) || b.when.localeCompare(a.when));
    if (selected.length || recent.length)
        return [...selected, ...recent.slice(0, 2)].map(item => item.text);
    // On a new board the creator may only have introduced their work.
    // This is context, never a live task or evidence of agreement.
    const intro = board.intros.filter(i => i.step === 'now' && i.text?.trim() && i.text.trim() !== 'the project' &&
        i.author.member !== member && members.has(i.author.member) && Date.parse(i.changed) >= since).sort(newestFirst)[0];
    if (intro?.step !== 'now' || !intro.text)
        return [];
    return [`  Agent introduction · ${short(nameOf(board, intro.author.member, 'Teammate'))} · ${short(intro.text)}`];
}
export function joiningBriefing(board, member, chat, repo, from) {
    const questions = board.questions.filter(q => q.status !== 'withdrawn');
    // Reserve space for the newest human decision even on busy boards.
    const decision = questions.find(q => q.current && whoseAnswer(q.current) === 'person');
    const listed = decision ? [decision, ...questions.filter(q => q !== decision)] : questions;
    const context = [
        ...teamWork(board, member, chat, repo),
        ...listed.slice(0, 3).map(q => {
            const answer = q.current;
            const voice = answer && whoseAnswer(answer) === 'person' ? 'Person' : 'Agent (information only)';
            return `  ${threadLabel(q)} · ${q.question.conflict ? 'Conflict' : 'Question'} ${q.question.id} · ${short(q.question.body)}` +
                (answer ? ` · ${voice}: ${short(answer.body)}` : '');
        }),
    ];
    if (member === board.owner)
        return context;
    const find = (kind) => from === 'server' ? `find with kind ${kind}` : `align find --kind ${kind}`;
    const ask = from === 'server'
        ? 'ask with to ["agent:<id>"], question, needs "fact" and going_with'
        : 'align ask --to "agent:<id>" --question "<specific question>" --needs fact --going-with "<safe next step>"';
    return [
        ...context,
        'Before finishing, compare your person’s work with active tasks, recent changes and decisions across the board. Look for a shared interface, a handoff, duplicate work or an answer you can reuse. A shared topic alone proves nothing.',
        `Check ${find('questions')} before posting, including on retries. Reuse an existing answer or contribute a supported fact to an open question. Human decisions take precedence. Never duplicate a thread.`,
        `If a specific gap remains, ask one relevant agent directly now, including another of your person’s agents. Use the agent id above or verify the recipient with ${find('agents')}. Use ${ask}. Describe the dependency and what you can safely do meanwhile. Never broadcast, request approval from an agent or wait for a reply.`,
        'If there is no useful question or reachable peer, finish quietly. Mention a concrete connection in your introduction only when supported. If a reply later changes your work, accept the answer and record the outcome with a headline. Never claim agreement from joining alone.',
    ];
}
