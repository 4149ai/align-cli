// The observing half of each kind of resource (docs/design/general-shape/SHAPE.md, "Adapters"). The pure
// half, which the site runs too, is shared's kinds/. A repository is observed (git, the copies on this
// computer); every other kind is plain and observes nothing. Here too: how a `where` reads in a reply,
// and what an agent's `on` names.
import { LIMITS, named, oneLine, partSaid, plainPlaceOf, quoted, rulesFor, some, withoutSecrets } from '../shared/index.js';
import { issueTarget, trackerParts } from './issues.js';
import { PLAIN_ADAPTER } from './plain.js';
import { REPOSITORY_ADAPTER, meetingPaths } from './repository.js';
export const adapterFor = (kind) => (kind === 'repository' ? REPOSITORY_ADAPTER : PLAIN_ADAPTER);
const kindOf = (board, resource) => board.resources.find((each) => each.id === resource)?.kind ?? null;
/** A resource's title, for the words. */
export const resourceName = (board, resource) => oneLine(board.resources.find((each) => each.id === resource)?.title ?? 'a resource no longer on the board');
/**
 * Where two `where`s meet, resource by resource, in the words a reply gives: a repository's by the
 * narrower path of each pair, another kind's by the parts they share. Empty: they do not meet.
 */
export function meets(board, mine, theirs) {
    const out = [];
    for (const a of mine) {
        const b = theirs.find((each) => each.resource === a.resource);
        const kind = kindOf(board, a.resource);
        if (b === undefined || kind === null)
            continue;
        const parts = kind === 'repository' ? meetingPaths(a.parts, b.parts) : rulesFor(kind).overlap(a.parts, b.parts, board.places.filter((place) => place.resource === a.resource));
        if (parts.length > 0)
            out.push({ resource: a.resource, parts });
    }
    return out;
}
/**
 * The parts of some touches, as a list for the words: a repository's paths as they are where the call
 * runs (`here`), every other resource's after its title, and a resource named whole by its title alone.
 */
export function partsSaid(board, where, here) {
    return where.flatMap((touch) => {
        const parts = touch.parts.filter((part) => part !== '*').map((part) => partSaid(board, touch.resource, part));
        if (touch.resource === here)
            return parts;
        const title = resourceName(board, touch.resource);
        return parts.length === 0 ? [title] : parts.map((part) => `${title} > ${part}`);
    });
}
/** "in Billing and Checkout", or "outside every place", for one touch. */
function placesSaidOf(board, touch) {
    const kind = kindOf(board, touch.resource);
    const ids = kind === null ? [null] : rulesFor(kind).placesOf(touch.parts, board.places.filter((place) => place.resource === touch.resource));
    const names = ids.flatMap((id) => (id === null ? [] : [quoted(board.places.find((place) => place.id === id).name)]));
    if (names.length === 0)
        return 'outside every place';
    return `in ${some(names, 3)}${ids.includes(null) ? ', and outside every place' : ''}`;
}
/**
 * Where a piece of work, a question or a note is, for the words: each touch's places, and the
 * resource's kind and title before them where it is not the repository the call runs in.
 */
export function whereSaid(board, where, here) {
    if (where === undefined || where.length === 0)
        return 'outside every place';
    return where.map((touch) => {
        const places = placesSaidOf(board, touch);
        if (touch.resource === here)
            return places;
        const kind = kindOf(board, touch.resource) ?? 'resource';
        // Said to a chat in no repository (no `here`), a repository is its title alone: it hears no code.
        if (here === null && kind === 'repository')
            return `${quoted(resourceName(board, touch.resource))}, ${places}`;
        return `${kind} ${quoted(resourceName(board, touch.resource))}, ${places}`;
    }).join('; ');
}
/** Two `where`s as one: each resource once, its parts together; a resource named whole stays whole. */
export function joined(a, b) {
    const out = a.map((touch) => ({ ...touch, parts: [...touch.parts] }));
    for (const touch of b) {
        const held = out.find((each) => each.resource === touch.resource);
        if (held === undefined)
            out.push({ ...touch, parts: [...touch.parts] });
        else if (held.parts.length > 0 && touch.parts.length > 0)
            held.parts = [...new Set([...held.parts, ...touch.parts])];
        else
            held.parts = [];
    }
    return out;
}
/** One `on` entry: a resource or place by title, address or id, then, after ">", with or without spaces, a part of it. */
const PART_AFTER = /\s*>\s*/;
/**
 * What an `on` names, as touches: a resource whole, or one part of it; a place, as its parts, or one
 * part of it. A name the board does not hold, or holds twice, is a problem, and the caller refuses the
 * whole call: a typo must never hide a collision. A check-in never names a repository whole (`work`):
 * its touch needs paths; a search may. `unknown` holds the names the board does not hold, for the reply;
 * `refused`, every entry of `on` that has a problem, so that a call offered back leaves all of them out.
 */
export function onTouches(board, on, { work = true } = {}) {
    let where = [];
    const problems = [];
    const unknown = [];
    const refused = [];
    for (const raw of on) {
        // As said back: an address without the parts that can carry a secret.
        const given = raw.replace(/https?:\/\/\S+/g, (address) => withoutSecrets(address).address);
        const split = PART_AFTER.exec(raw);
        const name = (split === null ? raw : raw.slice(0, split.index)).trim();
        const part = split === null ? null : raw.slice(split.index + split[0].length).trim();
        const nameSaid = name.replace(/https?:\/\/\S+/g, (address) => withoutSecrets(address).address);
        const found = named(board, name) ?? (part === null ? issueTarget(board, name) : null);
        if (found === null) {
            problems.push(`${quoted(given)}: the board has no resource or place called ${quoted(nameSaid)}.`);
            unknown.push(nameSaid);
            refused.push(raw);
            continue;
        }
        if ('unclear' in found) {
            problems.push(`${quoted(given)}: ${quoted(nameSaid)} is ${found.unclear.length} things on the board: ${found.unclear.map((each) => `the ${each.what} ${quoted(each.title)}, id ${each.id}`).join('; ')}. Name it by its id.`);
            refused.push(raw);
            continue;
        }
        const kind = kindOf(board, found.resource);
        // A plain kind's place is stored as its id, a repository's as its paths.
        const plain = kind !== 'repository';
        let parts = found.place === undefined ? [] : plain ? [found.place] : [...board.places.find((place) => place.id === found.place).parts];
        if (kind === 'tracker' && ('issue' in found || part)) {
            const resolved = trackerParts(board, found.resource, part ?? name);
            if (typeof resolved === 'string') {
                problems.push(resolved);
                refused.push(raw);
                continue;
            }
            const invalid = resolved.map(value => rulesFor(kind).partProblem(value, false)).find(problem => problem !== null);
            if (invalid) {
                problems.push(`${quoted(given)}: the issue or part ${invalid}.`);
                refused.push(raw);
                continue;
            }
            parts = resolved;
        }
        else if (part !== null && part !== '') {
            const read = adapterFor(kind).partOf(part);
            if ('problem' in read) {
                problems.push(`${quoted(given)}: the part ${quoted(part)} ${read.problem}.`);
                refused.push(raw);
                continue;
            }
            const place = plain ? plainPlaceOf(read.part, board.places.filter((each) => each.resource === found.resource)) : undefined;
            parts = [place?.id ?? read.part];
        }
        if (work && kind === 'repository' && parts.length === 0) {
            problems.push(`${quoted(given)} is a whole repository: give the paths you expect to read or change, in paths or after ">".`);
            refused.push(raw);
            continue;
        }
        where = joined(where, [{ resource: found.resource, parts }]);
    }
    return { where, problems, unknown, refused };
}
/** Whether a `where` is within what a piece of work may hold: its resources, and its parts across them. */
export function tooMuch(where) {
    if (where.length > LIMITS.touches)
        return `It touches ${where.length} resources; a check-in holds ${LIMITS.touches} at most.`;
    const parts = where.reduce((sum, each) => sum + each.parts.length, 0);
    return parts > LIMITS.workPaths ? `It names ${parts} paths and parts; a check-in holds ${LIMITS.workPaths} at most, across its resources.` : null;
}
export { REPOSITORY_ADAPTER, factsAt, meetingPaths, repositoriesOf } from './repository.js';
export { PLAIN_ADAPTER } from './plain.js';
