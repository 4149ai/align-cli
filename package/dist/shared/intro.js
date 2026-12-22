// The agent's introduction: one
// sentence in the agent's voice, which its person watches being written a blank at a time on the
// welcome page. Six steps, each an `intro` entry; four of the blanks are read off the board, so the
// sentence and the board cannot say different things. The client (what setup tells its agent) and the
// site (the welcome page) both make the sentence here, from the same function.
//
//   I'm Claude Code on Fable 5.2, working with Ada. Ada works in engineering and product. I see
//   the app and server repositories as eleven places. Lately we've been adding a member discount to
//   checkout. Our board is Larder, and I keep to its seven rules.
//
// The places blank counts the places of every repository the chat set down at setup (one `places`
// step each, 2026-12-14: setup brings the team's other repositories onto the board too). The words are
// the coordinating session's draft, for the owner to change.
import { newestFirst } from './board.js';
import { fitTo, oneLine } from './text.js';
import { BUILT_IN_SCRIPT, stepKey } from './app-config.js';
import { INTRO_STEPS } from './types.js';
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
/** A number in words up to twelve, then in figures. */
export const numberWord = (n) => NUMBERS[n] ?? String(n);
/** "five places", "one rule", "no rules". */
export const counted = (n, one, many = `${one}s`) => `${numberWord(n)} ${n === 1 ? one : many}`;
/** "a, b and c" */
const listed = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
/** What the sentence calls a person: the first word of their name, or the part of an address before the @. */
function callName(name) {
    const one = oneLine(name);
    if (!one.includes(' ') && one.includes('@'))
        return one.slice(0, one.indexOf('@')) || one;
    return one.split(' ')[0] || one;
}
const isChat = (agent) => (each) => each.author.member === agent.member && each.author.agent.session === agent.session;
/**
 * What a chat's introduction was asked with: the script it keeps on the board, the newest
 * where there are several, else the client's built-in steps and wording. A script is held to the
 * reader's own check (validate.ts, `checkScript`): one a newer client wrote, under rules this reader does
 * not know (a kind it lacks, a wider alphabet), fails it, and the introduction reads in the built-in
 * steps instead. So an introduction reads the same across app configs, not across client versions.
 */
export function scriptFor(board, agent) {
    const kept = board.intros.filter(isChat(agent)).sort(newestFirst).find((each) => each.step === 'script');
    return kept?.step === 'script' ? kept.script : BUILT_IN_SCRIPT;
}
/** A count as its form reads: none, one, or many with `{n}` in words. */
const formOf = (form, n) => (n === 0 ? form.none : n === 1 ? form.one : form.many).replaceAll('{n}', numberWord(n));
/**
 * One agent's introduction: the chat (`member`, `session`) and the board as every reader reads it now,
 * in the steps and the wording the introduction keeps (`scriptFor`), so it reads the same whatever the
 * app config later says. Of a step said more than once, the newest counts. The places step is said
 * once per confirmed repository. Only an explicit resumption carries the original scope into a new chat.
 */
export function introductionOf(board, agent) {
    // Only creator sessions with the same confirmed primary resource can resume
    // one another. Refreshing an introduction's wording never changes this list.
    const scope = agent.member === board.owner && board.setup.projects.find(p => p.session === agent.session);
    const projects = scope ? board.setup.projects.filter(p => p.repositories[0] === scope.repositories[0]) : [];
    const sessions = new Set([agent.session, ...projects.map(p => p.session)]);
    const mine = board.intros.filter(entry => entry.author.member === agent.member &&
        sessions.has(entry.author.agent.session)).sort(newestFirst);
    const repositories = [...new Set(projects.flatMap(p => p.repositories))];
    const script = scriptFor(board, agent);
    const { forms } = script.sentence;
    // The newest `places` step of each repository.
    const placesBy = new Map();
    for (const each of mine)
        if (each.step === 'places' && !placesBy.has(each.resource))
            placesBy.set(each.resource, each);
    const relevant = scope ? repositories.flatMap(id => placesBy.get(id) ?? []) : [...placesBy.values()];
    const done = relevant.filter(each => each.step === 'places' && !each.unknown);
    const placesStep = scope
        ? relevant.find(each => each.step === 'places' && each.unknown) ?? (done.length === repositories.length ? done[0] : undefined)
        : done[0] ?? relevant[0];
    const order = (id) => { const at = board.resources.findIndex((each) => each.id === id); return at === -1 ? Number.MAX_SAFE_INTEGER : at; };
    const repos = done.map((each) => (each.step === 'places' ? each.resource : '')).sort((a, b) => order(a) - order(b));
    const stepOf = (key) => (key === 'places' ? placesStep
        : INTRO_STEPS.includes(key) ? mine.find((each) => each.step === key)
            : mine.find((each) => each.step === 'answer' && each.ask === key));
    const person = board.people.find((each) => each.uid === agent.member);
    const who = person === undefined ? forms.person.unknown : callName(person.name);
    const named = repos.flatMap((id) => board.resources.filter((each) => each.id === id).map((each) => oneLine(each.title)));
    const repoWords = named.length === 0 ? forms.repo.unknown : named.length === 1 ? forms.repo.one.replaceAll('{name}', named[0]) : forms.repo.many.replaceAll('{names}', listed(named));
    /** What fills a blank once its step is said: words it carries, or what the board shows. */
    const filled = (key, text) => {
        switch (key) {
            case 'board':
                return board.name === null ? forms.board.unnamed : oneLine(board.name);
            case 'roles':
                return person === undefined || person.roles.length === 0 ? forms.roles.none : listed(person.roles.map(oneLine));
            case 'places':
                return formOf(forms.places, board.places.filter((each) => repos.includes(each.resource)).length).replaceAll('{repo}', repoWords);
            case 'rules':
                return formOf(forms.rules, board.rules.length);
            default: // agent, now, and a plain question's answer: the words it carries
                return oneLine(text ?? '');
        }
    };
    const asked = new Map(script.steps.map((step) => [stepKey(step), step]));
    const blankOf = (key) => {
        const step = asked.get(key);
        const question = step !== undefined && 'question' in step ? { asked: step.asks } : {};
        const said = stepOf(key);
        if (said === undefined)
            return { step: key, state: 'waiting', text: null, ...question };
        if ('unknown' in said && said.unknown === true)
            return { step: key, state: 'unknown', text: null, ...question };
        return { step: key, state: 'said', text: filled(key, 'text' in said ? said.text : undefined), ...question };
    };
    // The wording's fixed words, its blanks, and the person's name where it says {person}.
    const parts = [];
    const words = (text) => {
        const last = parts.at(-1);
        // A blank cut to fit ends in "…", which ends its sentence too: a "." straight after it goes.
        const after = last !== undefined && 'blank' in last && last.blank.text?.endsWith('…') === true ? text.replace(/^\./, '') : text;
        if (after === '')
            return;
        if (last !== undefined && 'words' in last)
            last.words += after;
        else
            parts.push({ words: after });
    };
    for (const [i, piece] of script.sentence.words.split(/\{([a-z][a-z0-9]*)\}/).entries()) {
        if (i % 2 === 0)
            words(piece);
        else if (piece === 'person')
            words(who);
        else
            parts.push({ blank: blankOf(piece) });
    }
    const states = script.steps.map((step) => blankOf(stepKey(step)));
    const left = states.filter((each) => each.state === 'waiting').map((each) => each.step);
    const unknown = states.filter((each) => each.state === 'unknown').map((each) => each.step);
    const asks = unknown.length > 0;
    const total = states.length;
    const said = total - left.length;
    const changed = mine.find((each) => each.step !== 'script')?.changed ?? null;
    const setup = scope ? {
        repositories, pending: repositories.filter(id => !repos.includes(id)),
        connected: repositories.filter(id => board.setup.connected.includes(id)),
    } : undefined;
    return { ...(setup && { setup }), member: agent.member, session: agent.session, parts, said, total, asks, unknown, whole: said === total && !asks, left, changed, revision: script.revision, repos };
}
/** Every chat of a member that has said a step of its introduction, the newest first: the welcome page shows the first. */
export function introductionsOf(board, member) {
    const sessions = [...new Set(board.intros.filter((each) => each.author.member === member && each.step !== 'script').sort(newestFirst).map((each) => each.author.agent.session))];
    return sessions.map((session) => introductionOf(board, { member, session }));
}
/** The sentence as plain text, for an agent: a blank still to come is "…", one not known yet says so. */
export function introText(introduction) {
    return introduction.parts.map((part) => ('words' in part ? part.words
        : part.blank.state === 'said' ? part.blank.text ?? ''
            : part.blank.state === 'unknown' ? `[${part.blank.step}: not known yet, I will ask my person]` : '…')).join('').replace(/ +/g, ' ').trim();
}
/** The `now` blank from a first piece of work's intent: the intent cut at a word, with "…", to fit the blank. The work keeps it whole. */
export function nowFrom(intent, most) {
    const one = oneLine(intent).replace(/[.!]+$/, '');
    if (one.length <= most)
        return one;
    const cut = fitTo(one, most - 1);
    const space = cut.lastIndexOf(' ');
    return `${(space > most / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/, '')}…`;
}
