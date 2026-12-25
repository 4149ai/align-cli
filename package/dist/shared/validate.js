// The validators: one for each entry type, written by hand on check.ts, as
// shared's validators are. Each refuses a field that belongs to another arm of its type (a summary
// on open work, words on a step read off the board, an agent's voice on an answer typed on the site) and what
// types.ts's comments forbid that no type can say (a folder that is a pattern, a path that is absolute or
// climbs out, an address that is not https).
// A field nobody knows, from a newer client, is dropped at every depth, as today; a field of another
// arm of the same union is refused.
import { checkReferences } from './references.js';
import { bool, checkObject, count, isoTime, list, matching, nullOr, oneOf, optional, required, text } from './check.js';
import { isId } from './ids.js';
import { BOARD_COLOUR_IDS } from './colours.js';
import { uid } from './accounts.js';
import { LIMITS } from './limits.js';
import { QUESTION_ID, checkScript } from './app-config.js';
import { IMPACTS, AVATAR_STYLES, ENTRY_TYPES, INTRO_STEPS, RULE_FILES, KIND_OF } from './types.js';
// ---- Text
/**
 * Text holds no control character and no half of a surrogate pair; Markdown may hold line breaks and
 * tabs. This is also what bounds a blob: with these refused, no character of an entry takes more
 * than three bytes in its JSON.
 */
const line = (max) => (value) => text(max)(value) ?? (/[\p{Cc}\p{Cs}]/u.test(value) ? 'must be one line, with no control characters' : null);
const markdown = (max) => (value) => text(max)(value) ?? (/[\p{Cs}]|(?![\n\r\t])\p{Cc}/u.test(value) ? 'must hold no control characters but line breaks' : null);
/** What a rule, a question, an answer or a note says: Markdown with something in it, not only white space. */
const said = (most) => (value) => markdown(most)(value) ?? (value.trim() === '' ? 'must say something' : null);
const ref = matching(isId, 'an id');
const recapWeek = matching(n => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < 15_000_000, 'a recap week');
const yes = oneOf(true);
/** An agent's product: a short word in lower case, and never `site`, which is what no agent means. */
const product = (value) => typeof value !== 'string' || value.length > LIMITS.product || !/^[a-z][a-z0-9-]*$/.test(value) ? 'must be a short word in lower case'
    : value === 'site' ? 'must not be "site": an entry typed on the site names no agent' : null;
/** https only, with no user name or token in it. */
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
 * A path relative to its repository's root, the one rule every writer asks before it saves and every
 * reader holds a stored part to: `/` between names, no leading `./`, no trailing `/`, never absolute
 * (`/…`, `~…`, a drive letter), never climbing out. A pattern may start with one `!`, right before the
 * path, which takes it away from the others. A path of a place is never a pattern (no `*` or `?`, no
 * `!`); a piece of work's paths may be.
 */
const path = (patterns) => (value) => {
    // The repository's root, given as . or found as its folder, names all of it: it says nothing of where work is.
    if (value === '' || value === '.' || value === '!' || value === '!.')
        return 'is the whole repository: name the folders or files you mean to change instead';
    const problem = line(LIMITS.path)(value);
    if (problem)
        return problem;
    const given = value;
    if (given !== given.trim())
        return 'must not start or end with a space';
    const away = given.startsWith('!');
    if (away && !patterns)
        return 'must be a literal file or folder path';
    if (away && /^!(\s|!)/.test(given))
        return 'must have one ! at most, right before the path';
    const bare = away ? given.slice(1) : given;
    if (bare.startsWith('/') || bare.startsWith('~') || /^[A-Za-z]:/.test(bare))
        return 'must be relative to its repository, not absolute';
    if (bare.includes('\\'))
        return 'must have / between names';
    const names = bare.split('/');
    if (names.some((name) => name === ''))
        return 'must have no empty name, and no / at its start or end';
    if (names.some((name) => name === '.'))
        return 'must not hold ./';
    if (names.some((name) => name === '..'))
        return 'must not climb out of its repository';
    if (!patterns && PATTERN.test(given))
        return 'must be a literal file or folder path';
    return null;
};
export const placePath = path(false);
export const pattern = path(true);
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
/**
 * A part of a resource, as any kind may hold it: one line. Its own kind's rules (kinds/) are held by the
 * board, which knows the resource's kind (`heldWhere`); a part its kind refuses is left out there.
 */
const part = (value) => line(LIMITS.path)(value) ?? (value.trim() === '' ? 'must name something' : null);
/** A commit, as git names it: hex, short or whole. */
const sha = (value) => (typeof value !== 'string' || !/^[0-9a-f]{7,64}$/.test(value) ? `must be a commit's hex name of at most ${LIMITS.sha} characters` : null);
const facts = nested({
    branch: optional(line(LIMITS.branch)),
    base: optional(line(LIMITS.branch)),
    ahead: optional(count),
    behind: optional(count),
    startSha: optional(sha),
    readySha: optional(sha),
    readyBase: optional(sha),
    readyChange: optional(matching((given) => typeof given === 'string' && /^[0-9a-f]{40,64}$/.test(given), 'a change id, in hex')),
    readyChanges: optional(list(matching((given) => typeof given === 'string' && /^[0-9a-f]{40,64}$/.test(given), 'a change id, in hex'), 20)),
    pr: optional(url(LIMITS.url)),
    mergedIn: optional(sha),
});
// Only a piece of work carries what git says; on a question's, note's or notice's touch it is a field no type has.
const touch = nested({ resource: required(ref), parts: required(list(part, LIMITS.workPaths)) });
const workTouch = nested({ resource: required(ref), parts: required(list(part, LIMITS.workPaths)), repository: optional(facts.check) }, { repository: facts });
/** Where: at least one touch, each resource once, and at most `most` parts across them. */
const whereOf = (most, touch) => ({
    check(value) {
        const problem = list(touch.check, LIMITS.touches)(value);
        if (problem)
            return problem;
        const touches = value;
        if (touches.length === 0)
            return 'must touch a resource; leave where out instead';
        if (new Set(touches.map((each) => each.resource)).size !== touches.length)
            return 'must touch each resource once';
        const parts = touches.reduce((sum, each) => sum + each.parts.length, 0);
        return parts > most ? `must name at most ${most} parts across its resources` : null;
    },
    clean: (value) => value.map(touch.clean),
});
const where = whereOf(LIMITS.wherePaths, touch);
const workWhere = whereOf(LIMITS.workPaths, workTouch);
const sourceRead = nested({ resource: required(ref), part: required(nullOr(part)), version: required(isoTime), at: required(isoTime) });
const verified = { check: list(sourceRead.check, LIMITS.workPaths), clean: value => value.map(sourceRead.clean) };
const meeting = nested({ work: required(ref), at: required(isoTime) });
const met = { check: list(meeting.check, LIMITS.met), clean: (value) => value.map(meeting.clean) };
/** A kind of resource: a short word in lower case, as a product is. */
const resourceKind = (value) => typeof value !== 'string' || value.length > LIMITS.resourceKind || !/^[a-z][a-z0-9-]*$/.test(value) ? 'must be a short word in lower case' : null;
/** A person: the one way to point at a member (the owner, 2026-12-13). */
const person = nested({ member: required(member), name: required(line(LIMITS.memberName)) });
const agentRef = nested({ client: required(product), session: required(line(LIMITS.session)), line: optional(line(LIMITS.session)) });
/** Who wrote an entry: a person, and their agent when an agent wrote it. */
const author = nested({ ...{ member: required(member), name: required(line(LIMITS.memberName)) }, agent: optional(agentRef.check) }, { agent: agentRef });
/** A profile's roles: each once, whatever its case, as roles are matched. */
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
/** The core of what people and agents say: a Markdown body. */
const saying = (most) => ({ body: required(said(most)) });
/**
 * A post with details (2026-12-16): its line, in `body` (or a work's `summary`), is one line of
 * `LIMITS.line`, and its details Markdown of the field's own limit. Without details the line may be as
 * long as the one field was, so that what was stored before still reads.
 */
const detailed = (value, most, lineField = 'body', lineMost = LIMITS.line) => value.details === undefined ? {} : {
    [lineField]: required((given) => line(lineMost)(given) ?? (given.trim() === '' ? 'must say something' : null)),
    details: required(said(most)),
};
/** The fields of each arm of a type with arms, so that each refuses the others'. */
const bearsOn = atLeastOne(list(ref, LIMITS.bearsOn));
const EDIT_ARMS = {
    rule: { ...saying(LIMITS.ruleText), bearsOn: optional(bearsOn) },
    place: {
        name: required(line(LIMITS.placeName)),
        about: required(line(LIMITS.placeAbout)),
        parts: optional(atLeastOne(list(part, LIMITS.placePaths))),
        was: required(list(part, LIMITS.placeWas)),
    },
    resource: { title: required(line(LIMITS.resourceTitle)), address: optional(url(LIMITS.url)) },
};
const ALL_EDIT_FIELDS = [...new Set(Object.values(EDIT_ARMS).flatMap((spec) => Object.keys(spec)))];
/** A rule's `from`: a pointer to an answer or to a note, by which of the two it holds. It names no author. */
const FROM_ANSWER = { answer: required(ref), question: required(ref), asked: required(markdown(LIMITS.question)), words: required(oneOf('person', 'agent')) };
const FROM_NOTE = { note: required(ref), said: required(markdown(Math.max(LIMITS.note, LIMITS.keep))) };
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
        // A field of the other pointer is refused, as for every union.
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
/** Agents, each once; `none` allows an empty list. */
const agentsOf = (none) => ({
    check(value) {
        const problem = list(recipient.check, LIMITS.recipients)(value);
        if (problem)
            return problem;
        const items = value;
        if (!items.length && !none)
            return 'name at least one agent';
        if (new Set(items.map(r => JSON.stringify([r.member, r.session]))).size !== items.length)
            return 'name each agent only once';
        return null;
    },
    clean: value => value.map(recipient.clean),
});
const recipients = agentsOf(false);
const addressee = arms('to', {
    selected: { to: required(oneOf('selected')), recipients: required(recipients.check) },
    person: { to: required(oneOf('person')), person: required(person.check) },
    role: { to: required(oneOf('role')), role: required(role) },
    subject: { to: required(oneOf('subject')), on: optional(atLeastOne(list(ref, LIMITS.subjects))) },
    everyone: { to: required(oneOf('everyone')) },
}, 'must say whom: person, selected, role, subject or everyone', { person, recipients });
/** The fields that hold an object, cleaned of fields nobody knows once the entry has passed. */
const claim = nested({ source: required(line(LIMITS.source)), claim: required(markdown(LIMITS.claim)) });
const conflict = nested({ first: required(claim.check), second: required(claim.check) }, { first: claim, second: claim });
const NESTED = { conflict, author, where, from, asked: addressee, recipients, audience: recipients, met, verified };
export const checkHeadline = value => line(LIMITS.line)(value) ?? (value.trim() ? null : 'must say something');
const OPEN_WORK_FOREIGN = ['finishedAt', 'checkedOut', 'joinedInto', 'movedOn', 'summary', 'details', 'used', 'headline', 'impact'];
const INTRO_FIELDS = ['text', 'resource', 'unknown', 'script', 'ask', 'repositories'];
const questionId = matching((value) => typeof value === 'string' && QUESTION_ID.test(value), 'the id of a plain question');
const OWN = {
    edit: (value) => {
        const spec = typeof value.what === 'string' && Object.hasOwn(EDIT_ARMS, value.what) ? EDIT_ARMS[value.what] : undefined;
        if (spec === undefined)
            return 'what must be rule, place or resource';
        return { spec: { of: required(ref), what: required(oneOf(value.what)), ...spec }, foreign: [...ALL_EDIT_FIELDS, 'resource', 'kind', 'from'] };
    },
    removed: () => ({ spec: { of: required(ref), what: required(oneOf('place', 'resource', 'note')) } }),
    'board-name': () => ({ spec: { text: required(line(LIMITS.boardName)) } }),
    'board-about': () => ({ spec: { text: required(line(LIMITS.boardAbout)) } }),
    'board-avatars': () => ({ spec: { style: required(oneOf(...AVATAR_STYLES)) } }),
    'board-colour': () => ({ spec: { colour: required(oneOf(...BOARD_COLOUR_IDS)) } }),
    // Every kind but a repository has an address: Align holds a title and an address (2026-12-18).
    resource: (value) => ({ spec: { kind: required(resourceKind), title: EDIT_ARMS.resource.title, address: value.kind === 'repository' ? optional(url(LIMITS.url)) : required(url(LIMITS.url)) } }),
    // Written on the site (no agent): the person's own, so never marked as an agent's.
    'member-roles': () => ({ agentOnly: true, spec: { forMember: required(member), roles: required(roles) } }),
    member: (value) => ({ spec: { roles: required(roles), voice: optional(byAgent(value) ? oneOf('person', 'agent') : oneOf('person')) } }),
    place: () => ({
        spec: { name: EDIT_ARMS.place.name, about: EDIT_ARMS.place.about, resource: required(ref), parts: EDIT_ARMS.place.parts },
        foreign: ['was'],
    }),
    'rule-order': () => ({ spec: { rules: required(list(ref, LIMITS.ruleOrder)) } }),
    rule: () => ({ spec: { ...saying(LIMITS.ruleText), bearsOn: optional(bearsOn), from: optional(from.check) }, foreign: ['voice'] }),
    notice: (value) => ({ agentOnly: true, spec: { references: optional(checkReferences), recipients: required(agentsOf(value.where !== undefined).check), ...saying(LIMITS.question), ...detailed(value, LIMITS.questionDetails), where: optional(where.check) } }),
    receipt: () => ({ agentOnly: true, spec: { parent: required(ref), revision: required(isoTime), stage: required(oneOf('delivered', 'acknowledged')) } }),
    question: value => ({
        agentOnly: true,
        spec: {
            asked: required(addressee.check),
            work: optional(ref),
            reader: optional(matching(v => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v) &&
                (value.asked?.to === 'subject' || value.asked?.to === 'role') && (value.needs === undefined || value.needs === 'fact'), 'expected a reader route for a factual question')),
            sourceVersion: optional(v => typeof value.reader === 'string' && Array.isArray(value.where) && value.where.length === 1
                ? isoTime(v) : 'expected one source for a reader route'),
            audience: optional((v) => value.asked?.to === 'selected' ? 'selected already names its recipients' : recipients.check(v)),
            references: optional(checkReferences),
            ...saying(LIMITS.question),
            ...detailed(value, LIMITS.questionDetails),
            conflict: optional(conflict.check),
            goingWith: optional(markdown(LIMITS.goingWith)),
            where: optional(where.check),
            retryScope: optional(matching(value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value), 'a SHA-256 scope digest')),
            needs: optional(oneOf('fact', 'review', 'decision')),
            withdrawn: optional(yes),
        },
    }),
    answer: (value) => ({
        foreign: byAgent(value) && value.voice === 'person' ? ['details'] : [],
        spec: {
            parent: required(ref),
            revision: required(isoTime),
            references: optional(checkReferences),
            ...saying(LIMITS.answer),
            // A relayed quote cannot carry an agent's commentary under the person's name.
            ...(byAgent(value) && value.voice === 'person' ? {} : detailed(value, LIMITS.answerDetails)),
            cites: required(list(ref, LIMITS.cites)),
            withdrawn: optional(yes),
            // Typed on the site (no agent): always the person's.
            voice: required(byAgent(value) ? oneOf('person', 'agent') : oneOf('person')),
        },
    }),
    want: () => ({ agentOnly: true, spec: { parent: required(ref), goingWith: optional(markdown(LIMITS.goingWith)) } }),
    // One line of why the answer does not settle it, with details held as a question's are.
    reply: (value) => ({ agentOnly: true, spec: {
            parent: required(ref), answer: required(ref),
            body: required((given) => line(LIMITS.line)(given) ?? (given.trim() === '' ? 'must say something' : null)),
            ...(value.details === undefined ? {} : { details: required(said(LIMITS.questionDetails)) }),
        } }),
    // One that names no answer goes on alone, and says what it went on with.
    accept: (value) => {
        if (value.answer === undefined && value.did === undefined)
            return 'an accept that names no answer must say, in did, what its asker went on with';
        if (value.work !== undefined && (!value.answer || !value.did))
            return 'a late use needs an answer and its effect';
        if (value.answer === undefined && value.headline !== undefined)
            return 'a headline needs an accepted answer';
        return { agentOnly: true, spec: {
                parent: required(ref), answer: optional(ref), work: optional(ref), references: optional(checkReferences),
                did: optional((value) => line(LIMITS.did)(value) ?? (value.trim() === '' ? 'must say something' : null)),
                headline: optional(checkHeadline), changedCourse: required(bool),
            } };
    },
    agent: () => ({
        agentOnly: true,
        spec: { model: optional(line(LIMITS.model)), after: optional(line(LIMITS.session)), ended: optional(yes), wakeOff: optional(yes), wakeOffSince: optional(isoTime) },
    }),
    work: (value) => {
        const open = value.state === 'working' || value.state === 'ready';
        const spec = {
            intent: required(line(LIMITS.intent)),
            where: required(workWhere.check),
            met: optional(met.check),
            recapWeeks: optional(list(recapWeek, LIMITS.recapWeeks)),
            verified: optional(verified.check),
            state: required(oneOf('working', 'ready', 'finished')),
        };
        if (open)
            return { agentOnly: true, spec, foreign: OPEN_WORK_FOREIGN };
        if ((value.headline !== undefined || value.impact !== undefined) && (value.checkedOut !== true || !Array.isArray(value.used) || !value.used.length))
            return 'a headline or impact needs a checkout with sources in used';
        return {
            agentOnly: true,
            spec: {
                ...spec,
                finishedAt: required(isoTime),
                checkedOut: optional(yes),
                joinedInto: optional(ref),
                movedOn: optional(yes),
                summary: optional(markdown(LIMITS.summary)),
                ...(value.details === undefined ? {} : { ...detailed(value, LIMITS.summaryDetails, 'summary', LIMITS.summaryLine) }),
                headline: optional(checkHeadline), impact: optional(oneOf(...IMPACTS)), used: optional(list(ref, LIMITS.used)),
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
                foreign: ['intent', 'since'],
            };
        }
        return { agentOnly: true, spec: { ...saying(Math.max(LIMITS.note, LIMITS.keep)), where: optional(where.check), intent: optional(yes), since: optional(isoTime) }, foreign: ['work'] };
    },
    intro: (value) => {
        const step = required(oneOf(...INTRO_STEPS, 'script', 'answer', 'project', 'connection'));
        // What the introduction was asked with: held to the app config's own rules (app-config.ts), so that
        // a teammate's client cannot put words on the board that the config could not.
        if (value.step === 'connection')
            return { agentOnly: true, spec: { step, resource: required(ref) }, foreign: INTRO_FIELDS };
        if (value.step === 'project')
            return { agentOnly: true, spec: { step, repositories: required(atLeastOne(list(ref, LIMITS.resources))) }, foreign: INTRO_FIELDS };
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
                return { agentOnly: true, spec: { step, resource: required(ref), unknown: required(yes) }, foreign: INTRO_FIELDS };
            return { agentOnly: true, spec: { step, unknown: required(yes) }, foreign: INTRO_FIELDS };
        }
        if (value.unknown !== undefined)
            return 'unknown must be true, or not there';
        if (value.step === 'agent')
            return { agentOnly: true, spec: { step, text: required(line(LIMITS.introAgent)) }, foreign: INTRO_FIELDS };
        if (value.step === 'now')
            return { agentOnly: true, spec: { step, text: required(line(LIMITS.introNow)) }, foreign: INTRO_FIELDS };
        if (value.step === 'places')
            return { agentOnly: true, spec: { step, resource: required(ref) }, foreign: INTRO_FIELDS };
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
    for (const [name, each] of Object.entries(NESTED)) {
        if (out[name] !== undefined)
            out[name] = (name === 'where' && fields.t === 'work' ? workWhere : each).clean(out[name]);
    }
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
