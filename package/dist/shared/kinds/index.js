// What every reader asks of a kind of resource: the pure half of each adapter (the client's
// `resources/` holds the half that looks at git and the disk). The board, the briefing and the site all
// call these, so they agree on where work is and when two pieces of it meet, and none of them names a
// repository. docs/design/general-shape/SHAPE.md, "Adapters".
import { TRACKER } from './tracker.js';
export { ticket, ticketKeys, ticketPlaces, linearIssue, listedTickets, trackerArea } from './tracker.js';
import { PLAIN } from './plain.js';
import { REPOSITORY } from './repository.js';
/** The repository kind's rules for a repository, and the plain kind's for every other kind, one this client does not know included. */
export const rulesFor = (kind) => (kind === 'repository' ? REPOSITORY : kind === 'tracker' ? TRACKER : PLAIN);
const kindIn = (map, resource) => map.resources.find((each) => each.id === resource)?.kind ?? null;
/**
 * The places a `where` touches, by resource, in the order of its touches: each touch's places in the
 * board's order, then null, "Elsewhere", where a part is in no place. A touch on a resource the board
 * does not hold is left out.
 */
export function placesByResource(where, map) {
    const out = [];
    for (const touch of where ?? []) {
        const kind = kindIn(map, touch.resource);
        if (kind === null)
            continue;
        out.push({ resource: touch.resource, places: rulesFor(kind).placesOf(touch.parts, map.places.filter((place) => place.resource === touch.resource)) });
    }
    return out;
}
/**
 * Every place a `where` touches, in the board's order of places, then null, "Elsewhere", when a part of
 * some touch is in no place, or there is no `where`. For work, a question's or a note's `where`.
 */
export function placesOf(where, map) {
    const found = new Set();
    let elsewhere = where === undefined || where.length === 0;
    for (const { places } of placesByResource(where, map)) {
        for (const place of places) {
            if (place === null)
                elsewhere = true;
            else
                found.add(place);
        }
    }
    return [...map.places.filter((place) => found.has(place.id)).map((place) => place.id), ...(elsewhere ? [null] : [])];
}
/** Where two `where`s meet: for each resource both touch, the parts of `theirs` that meet `mine`. Empty: they do not meet. */
export function touchesMeet(map, mine, theirs) {
    const out = [];
    for (const a of mine) {
        const b = theirs.find((each) => each.resource === a.resource);
        const kind = kindIn(map, a.resource);
        if (b === undefined || kind === null)
            continue;
        const parts = rulesFor(kind).overlap(a.parts, b.parts, map.places.filter((place) => place.resource === a.resource));
        if (parts.length > 0)
            out.push({ resource: a.resource, parts });
    }
    return out;
}
/**
 * The parts where a piece of work meets `mine`, each resource met as a whole counting one: matched as
 * overlapping work is, with no place widening it. For a heads-up, which says that something changed
 * there: it reaches the work on those parts, not all of their place.
 */
export function partsMeet(map, mine) {
    return (where) => touchesMeet(map, mine, where).reduce((n, met) => n + Math.max(1, met.parts.length), 0);
}
/** A part as a person reads it: a plain kind's place by its name now, where the part is its id; else the part as stored. */
export function partSaid(map, resource, part) {
    const kind = kindIn(map, resource);
    if (kind === null || kind === 'repository')
        return part;
    return map.places.find((place) => place.resource === resource && place.id === part)?.name ?? part;
}
/** The touch of a `where` on one resource. */
export const touchOn = (where, resource) => where?.find((each) => each.resource === resource);
/**
 * A `where` held to its resources' kinds: a touch on a resource the board does not hold is left out, and
 * so is each part its kind refuses, never the rest of the touch; a touch whose every part is refused is
 * left out, never read as the whole resource. Null when nothing is left. The count left out is for `leftOut`.
 */
export function heldWhere(where, map) {
    let leftOut = 0;
    const kept = [];
    for (const touch of where) {
        const kind = kindIn(map, touch.resource);
        if (kind === null) {
            leftOut += 1;
            continue;
        }
        const parts = touch.parts.filter((part) => rulesFor(kind).partProblem(part, false) === null);
        if (parts.length < touch.parts.length)
            leftOut += 1;
        if (touch.parts.length > 0 && parts.length === 0)
            continue;
        kept.push(parts.length === touch.parts.length ? touch : { ...touch, parts });
    }
    return { where: kept.length > 0 ? kept : null, leftOut };
}
const plainTitle = (text) => text.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
/**
 * What `text` names, the one way every tool names a thing: by id first, then by address, then by title
 * (a resource's title, or a place's name). Of several of the same name, it is unclear, and the caller
 * says which there are; a resource's title wins over a place's name only when it is the one resource of
 * that title and no place has it.
 */
export function named(board, text) {
    const given = text.trim();
    const byId = board.resources.find((each) => each.id === given);
    if (byId !== undefined)
        return { resource: byId.id };
    const byAddress = /^https:\/\//i.test(given) ? board.resources.filter((each) => each.address !== undefined && rulesFor(each.kind).sameAddress(each.address, given)) : [];
    if (byAddress.length === 1)
        return { resource: byAddress[0].id };
    const placeById = board.places.find((each) => each.id === given);
    if (placeById !== undefined)
        return { place: placeById.id, resource: placeById.resource };
    const want = plainTitle(given);
    const resources = board.resources.filter((each) => plainTitle(each.title) === want);
    const places = board.places.filter((each) => plainTitle(each.name) === want);
    if (resources.length + places.length === 0)
        return null;
    if (resources.length === 1 && places.length === 0)
        return { resource: resources[0].id };
    if (places.length === 1 && resources.length === 0)
        return { place: places[0].id, resource: places[0].resource };
    return { unclear: [...resources.map((each) => ({ id: each.id, title: each.title, what: 'resource' })), ...places.map((each) => ({ id: each.id, title: each.name, what: 'place' }))] };
}
export { PLAIN, addressIdentity, plainPart, plainPlaceOf, withoutSecrets } from './plain.js';
export { REPOSITORY } from './repository.js';
/**
 * The repository touches a piece of work has to merge: each with a commit of its own (`readySha`, by
 * git's log of the commits made in its copy since its first check-in there), and each whose copy git
 * could not read here (no branch or count), which may hold commits nobody can see. A touch git read with
 * no commit of the work's own has nothing to merge.
 */
const toMerge = (where) => where.filter((touch) => {
    const facts = touch.repository;
    return facts !== undefined && (facts.readySha !== undefined || (facts.branch === undefined && facts.ahead === undefined));
});
/**
 * Whether a piece of work is merged: it is finished, and every repository touch it has to merge
 * (`toMerge`) has `mergedIn`, from a git check. Never stored; every reader asks this.
 */
export function workMerged(work) {
    if (work.state !== 'finished')
        return false;
    const touches = toMerge(work.where);
    return touches.length > 0 && touches.every((touch) => touch.repository.mergedIn !== undefined);
}
/** The repository touches of a piece of work that it has to merge and are not in their main branch yet. */
export const notMergedYet = (work) => toMerge(work.where).filter((touch) => touch.repository.mergedIn === undefined);
/** Whether a piece of work has anything to merge: a tracker or a document alone has none. */
export const hasToMerge = (work) => toMerge(work.where).length > 0;
