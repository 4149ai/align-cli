// The app config (push U13; CHANGES.md, section 3, U13; docs/THREAT-MODEL.md, "The words Align's
// server puts to an agent"): one public document that says what setup asks an agent, in what order and
// in what words, the words of the sentence the agent's introduction makes, and the welcome page's own
// lines, so that they change without a client release. Its words are put to an agent, so they are held
// here to rules the client checks before it uses any of them (plain ASCII, one line, no listed word), and
// a config that breaks one is dropped whole.
//
// One file in the repository (`app-config.json`), pushed to the database by one command; the relay
// serves it to anyone. Who checks what (the coordinating session's ruling A, 2026-12-14):
// - the client checks `steps` and `sentences` (`checkSetupConfig`), strictly, and nothing else: a section it does not know is neither checked nor kept nor shown to an agent, so the site's
//   sections can grow without sending older clients back to their built-in steps;
// - the site checks `welcome` (`welcomeLinesOf`), line by line, falling back to the built-in line;
// - the relay and the push command check all of it (`checkAppConfig`).
//
// Each introduction keeps on the board, under the key, the steps and the one wording it was asked with
// (`IntroScript`, an `intro` entry of its own), checked by `checkScript` with the same rules.
import { oneLine } from './text.js';
import { INTRO_STEPS } from './types.js';
// Named display slots only. Commands, links, actions and state transitions stay local.
export const DEFAULT_LINES = {
    startCreate: "Let’s create your Align board.",
    startJoin: "Let’s join your team on Align.",
    retry: "Let’s try again.",
    waiting: "Waiting for approval. I’ll continue as soon as you approve.",
    expired: "Your linking code expired.",
    created: "Your {board} is ready!",
    joined: "You’ve joined {name}!",
    ready: "Starting now, I can autonomously coordinate with your team’s agents on the {board} in Align.",
    approval: "Codex needs your approval for automatic updates.",
    afterApproval: "Once you approve, I can autonomously coordinate with your team’s agents on the {board} in Align.",
    manual: "This repo is on the board.",
    problem: "Align needs attention.",
    blocked: "{host} needs your approval.",
};
/**
 * The welcome page's own lines, for the site (push S12, as the owner approved it on 2026-12-14). `{said}`
 * and `{total}` are counts, `{n}` how many steps the agent asks its person, in words, and `{product}` the
 * agent's product ("Claude Code"); a line with `Window` is the same for a product the page cannot name.
 * The `Short` lines are for a phone. `paused…` says "the last" where the steps the person answers are
 * all that is left; `yours…` is the plain count, where the agent still has steps of its own to say.
 */
export const WELCOME_LINES = [
    'onboarding', 'reading', 'answering',
    'paused', 'pausedOne', 'pausedMany', 'pausedOneShort', 'pausedManyShort', 'yoursOne', 'yoursMany', 'yoursOneShort', 'yoursManyShort', 'waitingIn', 'waitingInWindow',
    'notStarted', 'notStartedLine', 'notStartedCall', 'notStartedCallWindow',
    'done', 'allIn', 'continue',
];
// ---- The limits
export const APP_CONFIG_LIMITS = {
    /**
     * The relay's answer, as JSON in UTF-8, at the largest revision: the client reads no more, and treats a
     * longer answer as broken; the relay and the push command hold the config to it (`checkAppConfig`).
     */
    bytes: 16 * 1024,
    steps: 12,
    questions: 5,
    /** A question, or what a kind's step asks first. */
    asks: 160,
    asksLeast: 8,
    /** Every `asks` of one config together: what bounds the script an introduction keeps (blob-sizes.test.ts). */
    asksAll: 480,
    sentences: 4,
    /** A wording, its blanks included. */
    words: 400,
    form: 40,
    welcomeLine: 160,
    /** The person's name in one wording, at most. */
    personBlanks: 3,
    revision: 1_000_000_000,
};
/** A plain question's id: what `align intro <id>` names. */
export const QUESTION_ID = /^[a-z][a-z0-9]{1,15}$/;
const RESERVED = new Set([...INTRO_STEPS, 'answer', 'script', 'help', 'person', 'repo', 'name', 'names', 'n', 'said', 'total']);
// ---- The rules every text keeps
/**
 * What a word of the config that can reach an agent may hold (an `asks`, a wording, a form; an id is
 * narrower still): plain ASCII letters and digits, the space, and this punctuation, with no quote mark
 * but the apostrophe, so that nothing in it can close the client's quotation, look like an address in
 * letters of another script, or spell a listed word in look-alike letters. The owner writes the file in
 * English; what is not on the list is refused (the coordinating session's ruling, 2026-12-14). Blanks are
 * `{name}`, taken out before this is checked.
 */
export const AGENT_PUNCTUATION = ".,;:?!'()-";
const FOR_AGENTS = /^[A-Za-z0-9 .,;:?!'()-]$/;
/** The welcome page's lines are for people, drawn as text by the site, and never reach an agent: the same, with the curly apostrophe and the middle dot. */
const FOR_PEOPLE = /^[A-Za-z0-9 .,;:?!'()\-’·]$/;
const BLANK = /\{([a-z][a-z0-9]*)\}/g;
/**
 * Words a question of Align's never asks about, in every text that can reach an agent and in a question's
 * id (ruling B, widened): a speed bump, not a fence. A question in other words is not stopped by it; the
 * alphabet, the client's frame and the person are what stand there. In an id, which runs its words
 * together, a listed word anywhere in it counts.
 */
const LISTED = ['feedback', 'password', 'passphrase', 'token', 'secret', 'credential', 'cookie', 'ssh', 'sudo', 'curl', 'wget', 'npm', 'npx', 'pip', 'install', 'download', 'upload', 'env', 'http', 'https'];
const LISTED_WORD = new RegExp(`(?<![A-Za-z0-9])(${LISTED.join('|')})(s|es|ed|ing|ation|er|ers)?(?![A-Za-z0-9])`, 'i');
/** Where a listed word is in an id, or -1. */
export const listedInId = (id) => {
    const at = LISTED.map((word) => id.indexOf(word)).filter((i) => i !== -1);
    return at.length === 0 ? -1 : Math.min(...at);
};
/**
 * What is wrong with one text of the config, or null: one line, with no doubled space; only the letters,
 * digits and punctuation above, so no link, no path, no shell and no markup; nothing shaped like a
 * command's flag (`--`, a word that starts with `-`) or like a file, an address or a version (a dot
 * between letters or digits); `{name}` only for a blank this text may have; and, in a text that can
 * reach an agent, no listed word. A reason names a place by its character number and never repeats the
 * config's own text, so that it can be shown where the config's words may not.
 */
export function textProblem(value, { least = 1, most, blanks = [], forPeople = false }) {
    if (typeof value !== 'string')
        return 'must be text';
    if (value.length < least)
        return `must be at least ${least} characters`;
    if (value.length > most)
        return `must be at most ${most} characters`;
    if (oneLine(value) !== value)
        return 'must be one line, with no space at either end and none doubled';
    for (const found of value.matchAll(BLANK))
        if (!blanks.includes(found[1]))
            return `holds a blank it may not have at character ${found.index + 1}${blanks.length === 0 ? ': it may have none' : ` (it may have ${blanks.map((each) => `{${each}}`).join(', ')})`}`;
    const bare = value.replace(BLANK, (blank) => ' '.repeat(blank.length));
    const alphabet = forPeople ? FOR_PEOPLE : FOR_AGENTS;
    const chars = [...bare];
    const wrong = chars.findIndex((char) => !alphabet.test(char));
    if (wrong !== -1)
        return `holds U+${chars[wrong].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')} at character ${wrong + 1}: only ASCII letters, digits, the space and ${forPeople ? `${AGENT_PUNCTUATION}’·` : AGENT_PUNCTUATION}`;
    if (bare.includes('--'))
        return 'holds --, which is shaped like a command';
    if (/(^|[\s('])-[A-Za-z0-9]/.test(bare))
        return 'holds a word that starts with -, which is shaped like a command';
    if (/[A-Za-z0-9]\.[A-Za-z0-9]/.test(bare))
        return 'holds a dot between letters or digits, which is shaped like a file, an address or a version';
    if (/www/i.test(bare))
        return 'holds www, which is shaped like an address';
    const listed = forPeople ? null : LISTED_WORD.exec(bare);
    if (listed !== null)
        return `holds a listed word at character ${listed.index + 1}, which a question of Align's does not ask about`;
    return null;
}
// ---- The checks
const fail = (error) => ({ ok: false, error });
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const exactly = (value, fields, optionalFields = []) => {
    if (!isObject(value))
        return 'must be an object';
    const missing = fields.find((name) => value[name] === undefined);
    if (missing !== undefined)
        return `${missing} is missing`;
    const extra = Object.keys(value).find((name) => !fields.includes(name) && !optionalFields.includes(name));
    return extra === undefined ? null : 'holds a field that is not known';
};
/** The key a step is said and answered by: its kind, or its question's id. */
export const stepKey = (step) => ('kind' in step ? step.kind : step.question);
function checkSteps(value) {
    if (!Array.isArray(value))
        return fail('steps must be a list');
    if (value.length < INTRO_STEPS.length || value.length > APP_CONFIG_LIMITS.steps)
        return fail(`steps must hold ${INTRO_STEPS.length} to ${APP_CONFIG_LIMITS.steps} steps`);
    const keys = [];
    let questions = 0;
    let asksAll = 0;
    for (const [i, step] of value.entries()) {
        const at = `steps item ${i}`;
        if (isObject(step) && 'kind' in step) {
            const shape = exactly(step, ['kind'], ['asks']);
            if (shape !== null)
                return fail(`${at} ${shape}`);
            if (!INTRO_STEPS.includes(step.kind))
                return fail(`${at} kind must be one of ${INTRO_STEPS.join(', ')}`);
        }
        else if (isObject(step) && 'question' in step) {
            const shape = exactly(step, ['question', 'asks']);
            if (shape !== null)
                return fail(`${at} ${shape}`);
            if (typeof step.question !== 'string' || !QUESTION_ID.test(step.question) || RESERVED.has(step.question))
                return fail(`${at} question must be an id of 2 to 16 small letters and digits, starting with a letter, and not ${[...RESERVED].join(', ')}`);
            const listed = listedInId(step.question);
            if (listed !== -1)
                return fail(`${at} question holds a listed word at character ${listed + 1}, which a question of Align's does not ask about`);
            questions++;
        }
        else
            return fail(`${at} must have a kind or a question`);
        if (step.asks !== undefined) {
            const problem = textProblem(step.asks, { least: APP_CONFIG_LIMITS.asksLeast, most: APP_CONFIG_LIMITS.asks });
            if (problem !== null)
                return fail(`${at} asks ${problem}`);
            asksAll += step.asks.length;
        }
        const key = stepKey(step);
        if (keys.includes(key))
            return fail(`${at} says a step again: each step is said once`);
        keys.push(key);
    }
    if (questions > APP_CONFIG_LIMITS.questions)
        return fail(`steps must hold at most ${APP_CONFIG_LIMITS.questions} questions`);
    if (asksAll > APP_CONFIG_LIMITS.asksAll)
        return fail(`steps' asks must come to at most ${APP_CONFIG_LIMITS.asksAll} characters together`);
    const missing = INTRO_STEPS.find((kind) => !keys.includes(kind));
    if (missing !== undefined)
        return fail(`steps must hold the kind ${missing}: every kind is asked`);
    if (keys[0] !== 'agent')
        return fail('steps must start with the kind agent, which setup says itself');
    return { ok: true, value: value };
}
const counted = (blanks) => (value) => {
    const shape = exactly(value, ['none', 'one', 'many']);
    if (shape !== null)
        return shape;
    for (const name of ['none', 'one', 'many']) {
        const problem = textProblem(value[name], { most: APP_CONFIG_LIMITS.form, blanks });
        if (problem !== null)
            return `${name} ${problem}`;
    }
    return value.many.includes('{n}') ? null : 'many must hold {n}';
};
const single = (field) => (value) => {
    const shape = exactly(value, [field]);
    return shape ?? textProblem(value[field], { most: APP_CONFIG_LIMITS.form });
};
/** The repositories' form: `unknown` plain, `one` with `{name}`, `many` with `{names}`. */
const repoForm = (value) => {
    const shape = exactly(value, ['unknown', 'one', 'many']);
    if (shape !== null)
        return shape;
    const { unknown, one, many } = value;
    const problem = textProblem(unknown, { most: APP_CONFIG_LIMITS.form }) ?? textProblem(one, { most: APP_CONFIG_LIMITS.form, blanks: ['name'] }) ?? textProblem(many, { most: APP_CONFIG_LIMITS.form, blanks: ['names'] });
    if (problem !== null)
        return problem;
    return !one.includes('{name}') ? 'one must hold {name}' : !many.includes('{names}') ? 'many must hold {names}' : null;
};
const FORMS = {
    person: single('unknown'),
    board: single('unnamed'),
    roles: single('none'),
    repo: repoForm,
    places: counted(['n', 'repo']),
    rules: counted(['n']),
};
function checkWording(value, keys) {
    const shape = exactly(value, ['words', 'forms']);
    if (shape !== null)
        return shape;
    const { words, forms } = value;
    const problem = textProblem(words, { most: APP_CONFIG_LIMITS.words, blanks: [...keys, 'person'] });
    if (problem !== null)
        return `words ${problem}`;
    const named = [...words.matchAll(BLANK)].map(([, name]) => name);
    if (named.filter((name) => name === 'person').length > APP_CONFIG_LIMITS.personBlanks)
        return `words must hold {person} at most ${APP_CONFIG_LIMITS.personBlanks} times`;
    const twice = named.find((name, i) => name !== 'person' && named.indexOf(name) !== i);
    if (twice !== undefined)
        return `words must hold {${twice}} once at most`;
    // Rules still count toward setup. Older scripts include the count in the
    // sentence, but new introductions can import them quietly.
    const left = keys.find((key) => key !== 'rules' && !named.includes(key));
    if (left !== undefined)
        return `words must hold {${left}}, a step it asks`;
    const formShape = exactly(forms, Object.keys(FORMS));
    if (formShape !== null)
        return `forms ${formShape}`;
    for (const [name, check] of Object.entries(FORMS)) {
        const wrong = check(forms[name]);
        if (wrong !== null)
            return `forms ${name} ${wrong}`;
    }
    return null;
}
// Keep the agent text rules even for display copy. Each line must use exactly
// the same placeholders as its built-in equivalent, once each.
export function checkOnboarding(value) {
    if (!isObject(value) || exactly(value, ['version', 'lines']) !== null || value.version !== 1)
        return fail('unsupported onboarding copy');
    const { lines } = value;
    if (!isObject(lines) || exactly(lines, Object.keys(DEFAULT_LINES)) !== null)
        return fail('bad onboarding lines');
    for (const [key, fallback] of Object.entries(DEFAULT_LINES)) {
        const line = lines[key];
        if (typeof line !== 'string')
            return fail('expected onboarding text');
        const blanks = Array.from(fallback.matchAll(BLANK), m => m[1]);
        const problem = textProblem(line.replaceAll('’', "'"), { most: 160, blanks });
        if (problem !== null)
            return fail(`onboarding ${key} ${problem}`);
        if (blanks.some(blank => line.split(`{${blank}}`).length !== 2))
            return fail(`onboarding ${key} has missing or repeated blanks`);
    }
    return { ok: true, value: value };
}
/**
 * The client's check: steps, sentences and optional onboarding copy. A
 * section the client does not know is left out of what it returns, unchecked: the client never uses it.
 */
export function checkSetupConfig(value) {
    if (!isObject(value))
        return fail('the config must be an object');
    const steps = checkSteps(value.steps);
    if (!steps.ok)
        return steps;
    const keys = steps.value.map(stepKey);
    const { sentences } = value;
    if (!Array.isArray(sentences) || sentences.length < 1 || sentences.length > APP_CONFIG_LIMITS.sentences)
        return fail(`sentences must hold 1 to ${APP_CONFIG_LIMITS.sentences} wordings`);
    for (const [i, wording] of sentences.entries()) {
        const problem = checkWording(wording, keys);
        if (problem !== null)
            return fail(`sentences item ${i} ${problem}`);
    }
    const setup = { steps: steps.value, sentences: sentences };
    if (value.onboarding !== undefined) {
        const checked = checkOnboarding(value.onboarding);
        if (!checked.ok)
            return checked;
        setup.onboarding = checked.value;
    }
    return { ok: true, value: setup };
}
/** The blanks each welcome line may hold. */
const WELCOME_BLANKS = {
    answering: ['said', 'total'], pausedOne: ['said', 'total'], pausedOneShort: ['said', 'total'], pausedMany: ['said', 'total', 'n'], pausedManyShort: ['said', 'total', 'n'],
    yoursOne: ['said', 'total'], yoursOneShort: ['said', 'total'], yoursMany: ['said', 'total', 'n'], yoursManyShort: ['said', 'total', 'n'],
    waitingIn: ['product'], notStartedCall: ['product'],
};
const welcomeProblem = (line, value) => textProblem(value, { most: APP_CONFIG_LIMITS.welcomeLine, blanks: WELCOME_BLANKS[line] ?? [], forPeople: true });
/** The site's check (push S12): each line as given where it keeps the rules, else the built-in line. */
export function welcomeLinesOf(config) {
    const given = isObject(config) && isObject(config.welcome) ? config.welcome : {};
    return Object.fromEntries(WELCOME_LINES.map((line) => [line, welcomeProblem(line, given[line]) === null ? given[line] : BUILT_IN_WELCOME[line]]));
}
/** The bytes the relay's answer takes with this config, at the largest revision: what `bytes` bounds. */
export const answerBytes = (config) => new TextEncoder().encode(JSON.stringify({ revision: APP_CONFIG_LIMITS.revision, pushedAt: '2000-01-01T00:00:00.000Z', config })).length;
/** The relay's and the push command's check: every section they know, strictly, and no section they do not, in an answer the client reads whole. */
export function checkAppConfig(value) {
    const shape = exactly(value, ['steps', 'sentences', 'welcome'], ['onboarding']);
    if (shape !== null)
        return fail(shape);
    const setup = checkSetupConfig(value);
    if (!setup.ok)
        return setup;
    const { welcome } = value;
    const lines = exactly(welcome, WELCOME_LINES);
    if (lines !== null)
        return fail(`welcome ${lines}`);
    for (const line of WELCOME_LINES) {
        const problem = welcomeProblem(line, welcome[line]);
        if (problem !== null)
            return fail(`welcome ${line} ${problem}`);
    }
    const bytes = answerBytes(value);
    if (bytes > APP_CONFIG_LIMITS.bytes)
        return fail(`the answer would be ${bytes} bytes, and a client reads ${APP_CONFIG_LIMITS.bytes} at most`);
    return { ok: true, value: { ...setup.value, welcome } };
}
/** An introduction's own script, as an `intro` entry carries it: the same rules, with one wording. */
export function checkScript(value) {
    const shape = exactly(value, ['revision', 'steps', 'sentence']);
    if (shape !== null)
        return shape;
    const { revision, steps, sentence } = value;
    if (revision !== null && !(Number.isInteger(revision) && revision >= 1 && revision <= APP_CONFIG_LIMITS.revision))
        return 'revision must be null or a whole number from 1';
    const checked = checkSteps(steps);
    if (!checked.ok)
        return checked.error;
    return checkWording(sentence, checked.value.map(stepKey));
}
/**
 * The relay's answer, as a reader takes it: the config with its revision, or why there is none. A
 * reason says which field broke which rule in the client's own words and never repeats the answer's text.
 */
export function readAppConfigAnswer(value) {
    if (isObject(value) && value.revision === null && value.config === null && Object.keys(value).length === 2)
        return { ok: true, value: null };
    const shape = exactly(value, ['revision', 'pushedAt', 'config']);
    if (shape !== null)
        return fail(`the answer ${shape}`);
    const { revision, pushedAt, config } = value;
    if (!(Number.isInteger(revision) && revision >= 1 && revision <= APP_CONFIG_LIMITS.revision))
        return fail('revision must be a whole number from 1');
    if (!(typeof pushedAt === 'string' && pushedAt.length <= 40 && !Number.isNaN(Date.parse(pushedAt))))
        return fail('pushedAt must be a time');
    const setup = checkSetupConfig(config);
    if (!setup.ok)
        return setup;
    return { ok: true, value: { revision: revision, pushedAt, setup: setup.value } };
}
/** The script an introduction is asked with: the steps, the wording at `pick`, and the revision, null for the built-in. */
export const scriptOf = (setup, revision, pick) => ({ revision, steps: setup.steps, sentence: setup.sentences[Math.abs(Math.trunc(pick)) % setup.sentences.length] });
// ---- The built-in config, used where the relay gives none, a late one or a broken one
/** Keep the sentence in step order so it types out front to back. */
export const BUILT_IN_SETUP = {
    steps: INTRO_STEPS.map((kind) => ({ kind })),
    sentences: [{
            words: "Hi {person}, I'm {agent}. I'll help with {roles}. I've found {places}. I'm catching up on {now}. I'll check in on {board} before I start work.",
            forms: {
                person: { unknown: 'my person' },
                board: { unnamed: 'unnamed for now' },
                roles: { none: 'the work here' },
                repo: { unknown: 'this repository', one: '{name}', many: '{names}' },
                places: { none: '{repo}', one: 'one place in {repo}', many: '{n} places in {repo}' },
                rules: { none: 'new rules as the team adds them', one: 'its one rule', many: 'its {n} rules' },
            },
        }],
};
/** The welcome page's lines as the canvas has them (CHANGES.md, 1.9; the owner approved it on 2026-12-14). */
export const BUILT_IN_WELCOME = {
    onboarding: 'Getting to know your project',
    reading: 'You can stay here. This page updates automatically.',
    answering: 'Reading the project · {said} of {total}',
    paused: 'Onboarding is paused',
    pausedOne: '{said} of {total} · the last one is yours to answer',
    pausedMany: '{said} of {total} · the last {n} are yours to answer',
    pausedOneShort: '{said} of {total} · the last one is yours',
    pausedManyShort: '{said} of {total} · the last {n} are yours',
    yoursOne: '{said} of {total} · one is yours to answer',
    yoursMany: '{said} of {total} · {n} are yours to answer',
    yoursOneShort: '{said} of {total} · one is yours',
    yoursManyShort: '{said} of {total} · {n} are yours',
    waitingIn: 'Your agent is waiting for you in {product}',
    waitingInWindow: 'Your agent is waiting for you in its own window',
    notStarted: 'Getting to know your project',
    notStartedLine: 'This can take a moment. Updates appear here automatically.',
    notStartedCall: 'Updates from {product} appear here automatically.',
    notStartedCallWindow: 'Updates appear here automatically.',
    done: 'Your board is ready',
    allIn: 'Your agent can now check in with the team.',
    continue: 'Open board',
};
export const BUILT_IN_APP_CONFIG = { ...BUILT_IN_SETUP, welcome: BUILT_IN_WELCOME, onboarding: { version: 1, lines: DEFAULT_LINES } };
/** The built-in script: what an introduction with none of its own on the board reads with. */
export const BUILT_IN_SCRIPT = scriptOf(BUILT_IN_SETUP, null, 0);
