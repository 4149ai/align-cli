// The validators of TYPES.md, section 8: one for each entry type, written by hand on check.ts, as
// shared's validators are. Each refuses a field that belongs to another arm of its type (a summary
// on open work, words on a step read off the board, an agent's voice on an answer typed on the site) and what
// the prose forbids that no type can say (a folder that is a pattern, a path that is absolute or
// climbs out, an address that is not https).
// A field nobody knows, from a newer client, is dropped at every depth, as today; a field of another
// arm of the same union is refused.
import { checkReferences } from './references.js';
import { bool, checkObject, count, isoTime, list, matching, oneOf, optional, required, text } from './check.js';
import { isId } from './ids.js';
import { BOARD_COLOUR_IDS } from './colours.js';
import { uid } from './accounts.js';
import { LIMITS } from './limits.js';
import { QUESTION_ID, checkScript } from './app-config.js';
import { AVATAR_STYLES, ENTRY_TYPES, INTRO_STEPS, RULE_FILES, KIND_OF } from './types.js';
// ---- Text
/**
 * Text holds no control character and no half of a surrogate pair; Markdown may hold line breaks and
 * tabs. This is also what bounds a blob: with these refused, no character of an entry takes more
 * than three bytes in its JSON (TYPES.md, section 2, "The kinds").
 */
const line = (max) => (value) => text(max)(value) ?? (/[\p{Cc}\p{Cs}]/u.test(value) ? 'must be one line, with no control characters' : null);
const markdown = (max) => (value) => text(max)(value) ?? (/[\p{Cs}]|(?![\n\r\t])\p{Cc}/u.test(value) ? 'must hold no control characters but line breaks' : null);
/** What a rule, a question, an answer or a note says: Markdown with something in it, not only white space (second review of U1). */
const said = (most) => (value) => markdown(most)(value) ?? (value.trim() === '' ? 'must say something' : null);
const ref = matching(isId, 'an id');
const yes = oneOf(true);
/** An agent's product: a short word in lower case, and never `site`, which is what no agent means. */
const product = (value) => typeof value !== 'string' || value.length > LIMITS.product || !/^[a-z][a-z0-9-]*$/.test(value) ? 'must be a short word in lower case'
    : value === 'site' ? 'must not be "site": an entry typed on the site names no agent' : null;
/** https only, with no user name or token in it (TYPES.md, section 3, row k). */
const url = (max) => (value) => {
    const problem = line(max)(value);
    if (problem)
        return problem;
    let parsed;
    try {
        parsed = new URL(value);
    }
    catch {
        return 'must be a web address';
    }
    if (parsed.protocol !== 'https:')
        return 'must be an https address';
    if (parsed.username !== '' || parsed.password !== '')
        return 'must not hold a user name or a token';
    return null;
};
/**
 * What makes a path a pattern: `*` or `?`, as overlap.ts reads them. `[`, `]`, `{`, `}` and `!` are
 * ordinary characters in a folder (`app/[slug]` is a real folder in several frameworks).
 */
export const PATTERN = /[*?]/;
/**
 * A path relative to its repository's root: `/` between names, no leading `./`, no trailing `/`, never
 * absolute, never climbing out (TYPES.md, section 3, "Paths and repositories"). A folder of a place is
 * never a pattern (no `*` or `?`); a piece of work's paths may be.
 */
const path = (patterns) => (value) => {
    const problem = line(LIMITS.path)(value);
    if (problem)
        return problem;
    const given = value;
    if (given.startsWith('/') || /^[A-Za-z]:/.test(given))
        return 'must be relative to its repository, not absolute';
    if (given.includes('\\'))
        return 'must have / between names';
    const names = given.split('/');
    if (names.some((name) => name === ''))
        return 'must have no empty name, and no / at its start or end';
    if (names.some((name) => name === '.'))
        return 'must not hold ./';
    if (names.some((name) => name === '..' || name === '!..'))
        return 'must not climb out of its repository';
    if (!patterns && PATTERN.test(given))
        return 'must be a plain folder, not a pattern';
    return null;
};
export const folder = path(false);
const pattern = path(true);
const atLeastOne = (check) => (value) => check(value) ?? (value.length === 0 ? 'must have at least one item' : null);
/** An account's id: as the relay's documents hold it, and checked like any text, wherever one appears. */
const member = (value) => uid(value) ?? line(LIMITS.uid)(value);
function nested(spec, inner = {}) {
    const run = (value) => checkObject(spec, value, 'drop');
    return {
        check: (value) => {
            const checked = run(value);
            return checked.ok ? null : checked.error;
        },
        clean: (value) => {
            const checked = run(value);
            if (!checked.ok)
                return value;
            const out = { ...checked.value };
            for (const [name, each] of Object.entries(inner))
                if (out[name] !== undefined)
                    out[name] = each.clean(out[name]);
            return out;
        },
    };
}
/** One arm of a union by its tag, refusing the fields of the other arms and dropping any nobody knows. */
function arms(tag, given, missing, inner = {}) {
    const every = [...new Set(Object.values(given).flatMap((spec) => Object.keys(spec)))];
    const pick = (value) => {
        if (typeof value !== 'object' || value === null || Array.isArray(value))
            return 'must be an object';
        const fields = value;
        const name = fields[tag];
        if (typeof name !== 'string' || !Object.hasOwn(given, name))
            return missing;
        const spec = given[name];
        const stray = every.find((field) => !Object.hasOwn(spec, field) && fields[field] !== undefined);
        return stray === undefined ? nested(spec, inner) : `${stray} does not belong where ${tag} is ${name}`;
    };
    return {
        check: (value) => {
            const one = pick(value);
            return typeof one === 'string' ? one : one.check(value);
        },
        clean: (value) => {
            const one = pick(value);
            return typeof one === 'string' ? value : one.clean(value);
        },
    };
}
/** Some paths: a `where` with none is left out instead (second review of U1). */
const somePaths = (value) => list(pattern, LIMITS.wherePaths)(value) ?? (value.length === 0 ? 'must have a path; leave where out instead' : null);
const where = nested({ repo: required(ref), paths: required(somePaths) });
/** A person: the one way to point at a member (the owner, 2026-12-13). */
const person = nested({ member: required(member), name: required(line(LIMITS.memberName)) });
const agentRef = nested({ client: required(product), session: required(line(LIMITS.session)) });
/** Who wrote an entry: a person, and their agent when an agent wrote it. */
const author = nested({ ...{ member: required(member), name: required(line(LIMITS.memberName)) }, agent: optional(agentRef.check) }, { agent: agentRef });
/** A profile's roles: each once, whatever its case (second review of U1), as roles are matched. */
const roles = (value) => {
    const problem = list(role, LIMITS.roles)(value);
    if (problem)
        return problem;
    const seen = new Set();
    for (const each of value) {
        const key = each.trim().toLowerCase();
        if (seen.has(key))
            return `must not give the role "${each}" twice`;
        seen.add(key);
    }
    return null;
};
const role = (value) => line(LIMITS.role)(value) ?? (value.trim().toLowerCase() === 'owner' ? 'must not be "owner", which is a level' : null);
// ---- Arms
/** Checks the fields of one arm, refusing any of `foreign`, the fields of the type's other arms. */
function arm(spec, value, foreign) {
    const stray = foreign.find((name) => !Object.hasOwn(spec, name) && value[name] !== undefined);
    if (stray !== undefined)
        return { ok: false, error: `${stray} does not belong on this ${String(value.t)}` };
    return checkObject(spec, value, 'drop');
}
/** Whether the entry's author names an agent. */
const byAgent = (value) => (value.author?.agent ?? undefined) !== undefined;
const BASE = {
    t: required(oneOf(...ENTRY_TYPES)),
    id: required(ref),
    author: required(author.check),
};
/** The core of what people and agents say (TYPES.md, section 3, "Post"): a Markdown body. */
const saying = (most) => ({ body: required(said(most)) });
/**
 * A post with details (2026-12-16): its line, in `body` (or a work's `summary`), is one line of
 * `LIMITS.line`, and its details Markdown of the field's own limit. Without details the line may be as
 * long as the one field was, so that what was stored before still reads.
 */
const detailed = (value, most, lineField = 'body') => value.details === undefined ? {} : {
    [lineField]: required((given) => line(LIMITS.line)(given) ?? (given.trim() === '' ? 'must say something' : null)),
    details: required(said(most)),
};
/** The fields of each arm of a type with arms, so that each refuses the others'. */
const EDIT_ARMS = {
    rule: saying(LIMITS.ruleText),
    repository: { name: required(line(LIMITS.repositoryName)), url: optional(url(LIMITS.repositoryUrl)) },
    place: {
        name: required(line(LIMITS.placeName)),
        about: required(line(LIMITS.placeAbout)),
        paths: required(atLeastOne(list(folder, LIMITS.placeFolders))),
        was: required(list(folder, LIMITS.placeWas)),
    },
    resource: { title: required(line(LIMITS.resourceTitle)), url: required(url(LIMITS.url)) },
};
const ALL_EDIT_FIELDS = [...new Set(Object.values(EDIT_ARMS).flatMap((spec) => Object.keys(spec)))];
/** A rule's `from`: a pointer to an answer or to a note, by which of the two it holds. It names no author. */
const FROM_ANSWER = { answer: required(ref), question: required(ref), asked: required(markdown(LIMITS.question)), words: required(oneOf('person', 'agent')) };
const FROM_NOTE = { note: required(ref) };
const from = (() => {
    const pick = (value) => {
        if (typeof value !== 'object' || value === null || Array.isArray(value))
            return 'must be an object';
        const fields = value;
        if (fields.file !== undefined) {
            if (Object.keys({ ...FROM_ANSWER, ...FROM_NOTE }).some((key) => fields[key] !== undefined))
                return 'file cannot accompany an answer or note';
            return nested({ file: required(oneOf(...RULE_FILES)) });
        }
        const [spec, other] = fields.answer !== undefined ? [FROM_ANSWER, FROM_NOTE] : fields.note !== undefined ? [FROM_NOTE, FROM_ANSWER] : [null, null];
        if (spec === null)
            return 'must point at an answer or at a note';
        // A field of the other pointer is refused, as for every union (review of U1, item 15).
        const stray = Object.keys(other).find((field) => fields[field] !== undefined);
        return stray === undefined ? nested(spec) : `${stray} does not belong beside ${spec === FROM_NOTE ? 'note' : 'answer'}`;
    };
    return {
        check: (value) => {
            const one = pick(value);
            return typeof one === 'string' ? one : one.check(value);
        },
        clean: (value) => {
            const one = pick(value);
            return typeof one === 'string' ? value : one.clean(value);
        },
    };
})();
const recipient = nested({ member: required(member), session: required(line(LIMITS.session)), client: required(product) });
const recipients = {
    check(value) {
        const problem = list(recipient.check, LIMITS.recipients)(value);
        if (problem)
            return problem;
        const items = value;
        if (!items.length)
            return 'name at least one agent';
        if (new Set(items.map(r => JSON.stringify([r.member, r.session]))).size !== items.length)
            return 'name each agent only once';
        return null;
    },
    clean: value => value.map(recipient.clean),
};
const addressee = arms('to', {
    selected: { to: required(oneOf('selected')), recipients: required(recipients.check) },
    person: { to: required(oneOf('person')), person: required(person.check) },
    agents: { to: required(oneOf('agents')), person: required(person.check) },
    role: { to: required(oneOf('role')), role: required(role) },
    everyone: { to: required(oneOf('everyone')) },
}, 'must say whom: person, agents, selected, role or everyone', { person, recipients });
/** The fields that hold an object, cleaned of fields nobody knows once the entry has passed. */
const claim = nested({ source: required(line(LIMITS.source)), claim: required(markdown(LIMITS.claim)) });
const conflict = nested({ first: required(claim.check), second: required(claim.check) }, { first: claim, second: claim });
const NESTED = { conflict, author, where, from, asked: addressee, recipients, audience: recipients };
const OPEN_WORK_FOREIGN = ['finishedAt', 'checkedOut', 'summary', 'details', 'used'];
const INTRO_FIELDS = ['text', 'repo', 'unknown', 'script', 'ask'];
const questionId = matching((value) => typeof value === 'string' && QUESTION_ID.test(value), 'the id of a plain question');
const OWN = {
    edit: (value) => {
        const spec = typeof value.what === 'string' && Object.hasOwn(EDIT_ARMS, value.what) ? EDIT_ARMS[value.what] : undefined;
        if (spec === undefined)
            return 'what must be rule, repository, place or resource';
        return { spec: { of: required(ref), what: required(oneOf(value.what)), ...spec }, foreign: [...ALL_EDIT_FIELDS, 'repo', 'from'] };
    },
    removed: () => ({ spec: { of: required(ref), what: required(oneOf('place', 'resource', 'note')) } }),
    repository: () => ({ spec: EDIT_ARMS.repository }),
    'board-name': () => ({ spec: { text: required(line(LIMITS.boardName)) } }),
    'board-about': () => ({ spec: { text: required(line(LIMITS.boardAbout)) } }),
    'board-avatars': () => ({ spec: { style: required(oneOf(...AVATAR_STYLES)) } }),
    'board-colour': () => ({ spec: { colour: required(oneOf(...BOARD_COLOUR_IDS)) } }),
    resource: () => ({ spec: EDIT_ARMS.resource }),
    // Written on the site (no agent): the person's own, so never marked as an agent's (TYPES.md, section 3).
    member: (value) => ({ spec: { roles: required(roles), voice: optional(byAgent(value) ? oneOf('person', 'agent') : oneOf('person')) } }),
    place: () => ({
        spec: { name: EDIT_ARMS.place.name, about: EDIT_ARMS.place.about, repo: required(ref), paths: EDIT_ARMS.place.paths },
        foreign: ['was'],
    }),
    'rule-order': () => ({ spec: { rules: required(list(ref, LIMITS.ruleOrder)) } }),
    rule: () => ({ spec: { ...saying(LIMITS.ruleText), from: optional(from.check) }, foreign: ['voice'] }),
    notice: (value) => ({ agentOnly: true, spec: { references: optional(checkReferences), recipients: required(recipients.check), ...saying(LIMITS.question), ...detailed(value, LIMITS.questionDetails), where: optional(where.check) } }),
    receipt: () => ({ agentOnly: true, spec: { parent: required(ref), revision: required(isoTime), stage: required(oneOf('delivered', 'acknowledged')) } }),
    question: value => ({
        agentOnly: true,
        spec: {
            asked: required(addressee.check),
            audience: optional((v) => value.asked?.to === 'selected' ? 'selected already names its recipients' : recipients.check(v)),
            references: optional(checkReferences),
            ...saying(LIMITS.question),
            ...detailed(value, LIMITS.questionDetails),
            conflict: optional(conflict.check),
            goingWith: optional(markdown(LIMITS.goingWith)),
            where: optional(where.check),
            withdrawn: optional(yes),
        },
    }),
    answer: (value) => ({
        spec: {
            parent: required(ref),
            revision: optional(isoTime),
            references: optional(checkReferences),
            ...saying(LIMITS.answer),
            ...detailed(value, LIMITS.answerDetails),
            cites: required(list(ref, LIMITS.cites)),
            withdrawn: optional(yes),
            // Typed on the site (no agent): always the person's (TYPES.md, section 8).
            voice: required(byAgent(value) ? oneOf('person', 'agent') : oneOf('person')),
        },
    }),
    want: () => ({ agentOnly: true, spec: { parent: required(ref), goingWith: optional(markdown(LIMITS.goingWith)) } }),
    accept: () => ({ agentOnly: true, spec: { parent: required(ref), answer: required(ref), references: optional(checkReferences), did: required((value) => line(LIMITS.did)(value) ?? (value.trim() === '' ? 'must say something' : null)), changedCourse: required(bool) } }),
    agent: () => ({
        agentOnly: true,
        spec: { model: optional(line(LIMITS.model)), after: optional(line(LIMITS.session)), ended: optional(yes) },
    }),
    work: (value) => {
        const open = value.state === 'working' || value.state === 'ready';
        const spec = {
            intent: required(line(LIMITS.intent)),
            repo: required(ref),
            paths: required(list(pattern, LIMITS.workPaths)),
            shared: required(list(line(LIMITS.sharedName), LIMITS.shared)),
            prUrl: optional(url(LIMITS.url)),
            branch: optional(line(LIMITS.branch)),
            base: optional(line(LIMITS.branch)),
            ahead: optional(count),
            behind: optional(count),
            readySha: optional(line(LIMITS.sha)),
            state: required(oneOf('working', 'ready', 'finished', 'merged')),
        };
        if (open)
            return { agentOnly: true, spec, foreign: OPEN_WORK_FOREIGN };
        return {
            agentOnly: true,
            spec: {
                ...spec,
                finishedAt: required(isoTime),
                checkedOut: optional(yes),
                summary: optional(markdown(LIMITS.summary)),
                ...(value.details === undefined ? {} : { ...detailed(value, LIMITS.summaryDetails, 'summary') }),
                used: optional(list(ref, LIMITS.used)),
            },
        };
    },
    note: (value) => {
        // What was asked for and not done (2026-12-16): one line, tied to its piece of work, and never
        // also something that must survive. `work` is on no other note.
        if (value.unmet !== undefined) {
            return {
                agentOnly: true,
                spec: { body: required((given) => line(LIMITS.line)(given) ?? (given.trim() === '' ? 'must say something' : null)), where: optional(where.check), unmet: required(yes), work: required(ref) },
                foreign: ['intent'],
            };
        }
        return { agentOnly: true, spec: { ...saying(Math.max(LIMITS.note, LIMITS.keep)), where: optional(where.check), intent: optional(yes) }, foreign: ['work'] };
    },
    intro: (value) => {
        const step = required(oneOf(...INTRO_STEPS, 'script', 'answer'));
        // What the introduction was asked with: held to the app config's own rules (app-config.ts), so that
        // a teammate's client cannot put words on the board that the config could not.
        if (value.step === 'script')
            return { agentOnly: true, spec: { step, script: required(checkScript) }, foreign: INTRO_FIELDS };
        if (value.step === 'answer') {
            if (value.unknown === true)
                return { agentOnly: true, spec: { step, ask: required(questionId), unknown: required(yes) }, foreign: INTRO_FIELDS };
            if (value.unknown !== undefined)
                return 'unknown must be true, or not there';
            return { agentOnly: true, spec: { step, ask: required(questionId), text: required(line(LIMITS.introAnswer)) }, foreign: INTRO_FIELDS };
        }
        if (value.unknown === true) {
            if (value.step === 'places')
                return { agentOnly: true, spec: { step, repo: required(ref), unknown: required(yes) }, foreign: INTRO_FIELDS };
            return { agentOnly: true, spec: { step, unknown: required(yes) }, foreign: INTRO_FIELDS };
        }
        if (value.unknown !== undefined)
            return 'unknown must be true, or not there';
        if (value.step === 'agent')
            return { agentOnly: true, spec: { step, text: required(line(LIMITS.introAgent)) }, foreign: INTRO_FIELDS };
        if (value.step === 'now')
            return { agentOnly: true, spec: { step, text: required(line(LIMITS.introNow)) }, foreign: INTRO_FIELDS };
        if (value.step === 'places')
            return { agentOnly: true, spec: { step, repo: required(ref) }, foreign: INTRO_FIELDS };
        return { agentOnly: true, spec: { step }, foreign: INTRO_FIELDS };
    },
};
const isEntryType = (value) => typeof value === 'string' && Object.hasOwn(KIND_OF, value);
/** Checks one entry as its writer would store it. A type this client does not know is refused. */
export function validate(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return { ok: false, error: 'must be an object' };
    const fields = value;
    if (!isEntryType(fields.t))
        return { ok: false, error: 't is not a type this client knows' };
    const own = OWN[fields.t](fields);
    if (typeof own === 'string')
        return { ok: false, error: own };
    if (own.agentOnly === true && !byAgent(fields))
        return { ok: false, error: `a ${fields.t} is only ever written by an agent` };
    const checked = arm({ ...BASE, ...own.spec }, fields, own.foreign ?? []);
    if (!checked.ok)
        return checked;
    const out = { ...checked.value };
    for (const [name, each] of Object.entries(NESTED))
        if (out[name] !== undefined)
            out[name] = each.clean(out[name]);
    return { ok: true, value: out };
}
/** As `validate`, and the entry must be of a type stored under `kind`: every type has exactly one. */
export function validateEntry(kind, value) {
    const checked = validate(value);
    if (checked.ok && KIND_OF[checked.value.t] !== kind)
        return { ok: false, error: `a ${checked.value.t} is not stored under ${kind}` };
    return checked;
}
export const kindOf = (entry) => KIND_OF[entry.t];
