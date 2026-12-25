// map: "What the board is." Its name and about line, its resources of every kind (repositories,
// trackers, documents, design files, sites), and the places in each. With nothing, it reads the map
// back, each thing with its id. Given anything to write, it checks all of it first, and a problem
// anywhere saves nothing. Then it writes one change at a time (the board's name and about line,
// resources, places, then what is removed), and stops at the first the relay does not take: the reply
// says what was saved and what was not, and the same call again finishes it, since what is saved
// already is matched (a resource by its address, a place by its name) and not written twice.
//
// A resource other than a repository is a title, a kind and an https address, which Align never opens;
// its kind is read from the address where the client knows it. A repository is put on the board by
// setup, from its clone. A place is a named part of one resource: in a repository, its paths; in any
// other kind, the place's name is its part, so "Roadmap > Billing" lands in the place called Billing.
// A place is changed only by its id: given without one it is added, and a name its resource holds already
// is refused, with that place and how to change it. A thing not given is left alone, and nothing is
// removed but what `remove` names. Every listing and reply says who set each thing and when, and a
// reply that changes or removes a teammate's says whose it was; any member may. A change is an edit (things.ts), so a thing is its own
// blob and at most one more a member, however often it changes. Given new paths, or a new name
// elsewhere, a place keeps what it leaves as what it used to have (`was`), so earlier work there still
// reads in it.
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { LIMITS, RESOURCE_KINDS, introductionOf, isBoardName, isId, named, newId, oneLine, providerOf, quoted, rulesFor, some, ticket, withoutSecrets } from './shared/index.js';
import { failed, isReply, openCall, readBoard, readGiven, withNews } from './call.js';
import { repositoryOf, rootOf } from './check-in.js';
import { authorFor } from './on-board.js';
import { PATH_LEFT_OUT, sortPaths, sortPathsIn } from './paths.js';
import { Refused, Unreachable, WontSend } from './relay.js';
import { adapterFor } from './resources/index.js';
import { letsIn, resourceAt } from './resources/addresses.js';
import { boardAfter, editOf, noChanges, removeThing, sameWords, unreached } from './things.js';
import { put, withWritten } from './write.js';
import { toolNamed } from './tool-table.js';
import { writeRoles } from './roles.js';
import { introducingChat, saySteps, setupRoot } from './intro.js';
import { reviewPlaces } from './setup-places.js';
const TOOL = toolNamed('map');
const NOT_SAVED = 'NOT SAVED';
/** Two names that are the same name: case and Unicode form aside. */
const key = (name) => name.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const unique = (list) => [...new Set(list)];
const PATTERN = /[*?]/;
/** Why an address cannot be kept, or null: https only, and never a user name or a token in it. */
export function addressProblem(url) {
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch {
        return `${quoted(url)} is not a web address. Give the whole address, starting https://.`;
    }
    if (parsed.protocol !== 'https:')
        return `${quoted(url)} is not an https address. Only https addresses are kept.`;
    const shape = letsIn(parsed);
    if (shape !== null)
        return `That address is ${shape}, which lets someone in or acts for someone, and is never kept on the board. Give the address of the thing itself.`;
    try {
        decodeURIComponent(parsed.pathname);
    }
    catch {
        return `${quoted(url)} cannot be read: it has a % that is not followed by two hex digits. Give the address as the browser shows it.`;
    }
    return null;
}
/** A resource's kind as its address says it, where the client knows the host; else other. */
export const kindOfAddress = (address) => resourceAt(address)?.kind ?? { linear: 'tracker', figma: 'design', github: 'other', web: 'other' }[providerOf(address)];
/** Who set a thing and when, and who changed it last: every listing and reply names them. */
export function setBy(thing, board) {
    const who = (member, name, agent) => `${board.people.find((each) => each.uid === member)?.name ?? name}${agent ? "'s agent" : ''}`;
    const set = `set by ${who(thing.author.member, thing.author.name, thing.author.agent !== undefined)} on ${thing.at.slice(0, 10)}`;
    const { edited } = thing;
    return edited === null ? set : `${set}, changed by ${who(edited.member, edited.name, edited.agent !== undefined)} on ${edited.at.slice(0, 10)}`;
}
/** Whose a thing was, said where an agent changes a teammate's: null where it is the changer's own. */
const whoseItWas = (thing, board, member) => thing.author.member === member && (thing.edited === null || thing.edited.member === member) ? '' : ` It was ${setBy(thing, board)}.`;
/** The map, as every reader reads it now: each resource, by kind, with its places. */
export function mapSaid(board) {
    const lines = ['THE MAP', `Board: ${board.name === null ? 'no name yet' : quoted(board.name)}. ${board.about === null ? 'No line yet on what it is for.' : board.about}`];
    if (board.resources.length === 0)
        lines.push('Nothing is on the board yet.');
    for (const resource of board.resources) {
        const repository = resource.kind === 'repository';
        lines.push('', `${oneLine(resource.kind).toUpperCase()} ${quoted(resource.title)}${resource.address === undefined ? '' : `, ${resource.address}`}. ${setBy(resource, board)}. id ${resource.id}`);
        const places = board.places.filter((each) => each.resource === resource.id);
        if (places.length === 0)
            lines.push(`  No places yet.${repository ? ' Break it into places with map, places.' : ''}`);
        for (const place of places) {
            lines.push(`  ${quoted(place.name)}: ${place.about} ${setBy(place, board)}. id ${place.id}`, ...(repository ? [`    paths: ${place.parts.join(', ')}`] : resource.kind === 'tracker' && place.parts.length > 1 ? [`    issues: ${place.parts.slice(1).join(', ')}`] : []));
            if (place.was.length > 0)
                lines.push(`    ${repository ? 'paths' : 'names'} it used to have, whose earlier work still reads here: ${place.was.join(', ')}`);
        }
    }
    return lines.join('\n');
}
// ---- Writing it
/** Why a write did not reach the board, in words; anything else is not the relay's, and is thrown. */
function whyNotSent(error) {
    if (error instanceof Unreachable)
        return 'Align could not be reached';
    if (error instanceof Refused || error instanceof WontSend)
        return oneLine(error.message).replace(/\.$/, '');
    throw error;
}
/** What a reply echoes of a value given, cut short. */
const cut = (text, most = 60) => (text.length > most ? `${text.slice(0, most)}…` : text);
/** A repository's paths given for a place, as they are stored; problems and warnings into the plan. */
function pathsOf(given, call, cwd, from, repo, plan, label) {
    const { here } = call;
    const sorted = here.repo !== repo.id || here.at === null
        ? sortPathsIn(given, { repo: repo.id, root: repo.root, kinds: false })
        : sortPaths(given, { cwd, here: here.at, repo: repo.id, board: here.conn.boardId, from, kinds: false, home: here.home });
    let ok = true;
    for (const { path, why } of sorted.leftOut) {
        plan.problems.push(`${label}: the path ${quoted(cut(path))} ${PATH_LEFT_OUT[why]}.`);
        ok = false;
    }
    // The one rule every reader holds a place's path to: a path it refuses would be saved and never shown.
    for (const { path, problem } of sorted.refused) {
        plan.problems.push(`${label}: the path ${quoted(cut(path))} ${problem}.`);
        ok = false;
    }
    for (const [other, paths] of sorted.byRepo) {
        if (other !== repo.id) {
            plan.problems.push(`${label}: ${some(paths.map((each) => quoted(cut(each))), 3)} ${paths.length === 1 ? 'is' : 'are'} in another repository. A place's paths are all in one repository.`);
            ok = false;
        }
    }
    const paths = unique(sorted.byRepo.get(repo.id) ?? []);
    if (repo.root === null && paths.length)
        plan.warnings.push(`${label}: no local checkout is available to verify these paths. Check them in that repository.`);
    for (const path of paths) {
        if (path.startsWith('!') || PATTERN.test(path)) {
            plan.problems.push(`${label}: ${quoted(cut(path))} is a pattern. Give individual files or folders without patterns.`);
            ok = false;
        }
        else if (path === '') {
            plan.problems.push(`${label}: Give specific files or folders within the repository.`);
            ok = false;
        }
        else if (repo.root !== null) {
            const entry = statSync(join(repo.root, path), { throwIfNoEntry: false });
            if (!entry)
                plan.warnings.push(`${label}: no file or folder ${quoted(cut(path))} in this checkout. It is saved as given. Check the name.`);
            else if (!entry.isDirectory() && !entry.isFile()) {
                plan.problems.push(`${label}: ${quoted(cut(path))} must be a regular file or folder.`);
                ok = false;
            }
        }
    }
    return ok ? paths : null;
}
/** A place's name as the part it is, in a resource that is not a repository; problems into the plan. */
function nameAsPart(name, plan, label) {
    const read = adapterFor('plain').partOf(name);
    if (!('problem' in read))
        return read.part;
    plan.problems.push(`${label}: its name ${read.problem}.`);
    return null;
}
/** Which resource a place is in: `in`, by title or id, a resource added in the same call among them; else the repository here. */
function resourceIn(call, board, checkout, given, adding, plan, label) {
    // A place given with no in, in a call that adds or changes a resource other than a repository, is that
    // resource's: its names are its own, and one it does not hold yet is free there.
    if (given === undefined && adding !== null && adding.kind !== 'repository')
        return { id: adding.id, kind: adding.kind, root: null };
    if (given === undefined) {
        const found = repositoryOf(call, board);
        if (typeof found === 'string') {
            plan.problems.push(`${label}: give in, the resource it is in. ${found}`);
            return null;
        }
        return { id: found.id, kind: 'repository', root: found.root };
    }
    if (adding !== null && (key(given) === key(adding.title) || given === adding.id || (adding.address !== undefined && rulesFor(adding.kind).sameAddress(adding.address, given))))
        return { id: adding.id, kind: adding.kind, root: null };
    const found = named(board, given);
    if (found === null || 'unclear' in found || found.place !== undefined) {
        plan.problems.push(`${label}: in names ${found === null ? 'no resource of the board' : 'unclear' in found ? 'several things on the board' : 'a place, not a resource'}: ${quoted(cut(given))}. Give a resource's title or id, as map with nothing lists them.`);
        return null;
    }
    const kind = board.resources.find((each) => each.id === found.resource).kind;
    return { id: found.resource, kind, root: kind === 'repository' ? checkout(found.resource) : null };
}
const KINDS_ADDED = RESOURCE_KINDS.filter((kind) => kind !== 'repository');
/** The resource to add or change, into the plan; the one added, for places given in the same call. */
function planResource(board, entries, input, author, plan) {
    if (input.title === undefined && input.kind === undefined && input.address === undefined && input.change === undefined)
        return null;
    const problem = input.address === undefined ? null : addressProblem(input.address);
    if (problem !== null) {
        plan.problems.push(problem);
        return null;
    }
    // Kept without its fragment and any query key that carries a secret, and the reply says so.
    if (input.address !== undefined) {
        const kept = withoutSecrets(input.address);
        if (kept.removed.length > 0) {
            const what = kept.removed.map((each) => (each === '#' ? 'the part after #' : each));
            plan.said.push(`The address is kept without ${some(what, 6)}, which can let someone in: ${kept.address}`);
        }
        input = { ...input, address: kept.address };
    }
    const said = (each) => `${quoted(each.title)}${each.address === undefined ? '' : `, ${oneLine(each.address)}`}, id ${each.id}`;
    if (input.change !== undefined) {
        const thing = isId(input.change) ? board.resources.find((each) => each.id === input.change) : undefined;
        if (thing === undefined)
            plan.problems.push(`change: no resource with id ${cut(input.change)} is on the board. map with nothing lists them.`);
        else if (input.kind !== undefined)
            plan.problems.push('change takes title and address: a resource keeps its kind.');
        else if (input.title === undefined && input.address === undefined)
            plan.problems.push('change needs title or address: what to change it to.');
        else {
            const title = input.title ?? thing.title;
            const address = input.address ?? thing.address;
            if (title === thing.title && address === thing.address)
                plan.said.push(`That resource says that already: ${said(thing)}.`);
            else {
                plan.write.push(editOf(entries, author, thing.id, { what: 'resource', title, ...(address === undefined ? {} : { address }) }));
                plan.done.push(`Changed the resource ${said(thing)}: now ${quoted(title)}${address === undefined ? '' : `, ${oneLine(address)}`}.${whoseItWas(thing, board, author.member)}`);
            }
        }
        return null;
    }
    if (input.title === undefined || input.address === undefined) {
        plan.problems.push(`To add a resource, give title and address together, and kind (${KINDS_ADDED.join(', ')}) where its address does not say. A repository is put on the board from its clone, by setup.`);
        return null;
    }
    const kind = input.kind ?? kindOfAddress(input.address);
    const same = board.resources.find((each) => each.address !== undefined && rulesFor(each.kind).sameAddress(each.address, input.address));
    if (same !== undefined) {
        plan.said.push(`That address is on the board already: ${said(same)}, ${setBy(same, board)}. To change its title, call map with change ${same.id} and title.`);
        return { id: same.id, title: same.title, kind: same.kind, ...(same.address === undefined ? {} : { address: same.address }) };
    }
    if (board.resources.length >= LIMITS.resources) {
        plan.problems.push(`The board holds ${LIMITS.resources} resources, the most that count. Ask your person which to remove (map, remove its id).`);
        return null;
    }
    const id = newId();
    plan.write.push({ t: 'resource', id, author, kind, title: input.title, address: input.address });
    plan.done.push(`Added the ${kind} ${said({ title: input.title, address: input.address, id })}. Your teammates see it on the board, with who added it.`);
    return { id, title: input.title, kind, address: input.address };
}
function planOf(call, got, input, author, { cwd, from, checkout }) {
    const { board, entries } = got;
    const { here } = call;
    const plan = { write: [], done: [], remove: [], said: [], warnings: [], problems: [], into: new Map() };
    // Several Places can target the same companion checkout in one call.
    const root = (id) => plan.into.has(id) ? plan.into.get(id) : checkout(id);
    // The board's name and about line: this member's own entry rewritten, as the newest of all counts.
    for (const [t, given, now, what] of [['board-name', input.board_name, board.name, 'name'], ['board-about', input.board_about, board.about, 'about line']]) {
        if (given === undefined)
            continue;
        if (t === 'board-name' && !isBoardName(given)) {
            plan.problems.push('Choose a board name without a private link, key or control characters.');
            continue;
        }
        if (now !== null && sameWords(now, given)) {
            plan.said.push(`The board's ${what} is that already.`);
            continue;
        }
        const own = entries.filter((entry) => entry.t === t && entry.author.member === here.member).sort((a, b) => (a.changed < b.changed ? 1 : -1))[0];
        plan.write.push({ t, id: own?.id ?? newId(), author, text: given });
        plan.done.push(`The board's ${what} is now ${quoted(given)}${now === null ? '' : `; it was ${quoted(now)}`}.`);
    }
    const adding = planResource(board, entries, input, author, plan);
    // What is removed, by id: places, and resources other than a repository, whose id is in its files.
    const removing = new Set();
    for (const id of unique(input.remove ?? [])) {
        const place = board.places.find((each) => each.id === id);
        const resource = board.resources.find((each) => each.id === id);
        const entry = entries.find((each) => each.id === id);
        if (resource?.kind === 'repository') {
            plan.problems.push(`${quoted(resource.title)} is a repository, which stays on the board: its id is in its ${'.align-board'}.`);
            continue;
        }
        if ((place === undefined && resource === undefined) || entry === undefined || (entry.t !== 'place' && entry.t !== 'resource')) {
            // Not a problem: a call given again after it stopped partway finds what it removed gone.
            plan.said.push(`Nothing with id ${cut(id)} is on the board to remove: removed already, or never there.`);
            continue;
        }
        removing.add(id);
        const whose = whoseItWas((place ?? resource), board, author.member).replace(/^ It was /, ', ').replace(/\.$/, '');
        plan.remove.push({ entry, said: place !== undefined ? `the place ${quoted(place.name)}, id ${id}${whose}` : `the resource ${quoted(resource.title)}, id ${id}${whose}` });
    }
    // Places: each in the resource `in` names, else the repository here.
    const planned = board.places.filter((each) => !removing.has(each.id)).map((each) => ({ id: each.id, name: each.name, resource: each.resource, parts: each.parts, at: each.at }));
    const touched = new Set();
    for (const [i, place] of (input.places ?? []).entries()) {
        const label = `The place ${quoted(place.name ?? board.places.find((each) => each.id === place.id)?.name ?? place.id ?? `the ${i + 1}`)}`;
        const there = place.id !== undefined ? board.places.find((each) => each.id === place.id) : undefined;
        if (place.id !== undefined && there === undefined) {
            plan.problems.push(`places, the ${i + 1}: no place with id ${place.id} is on the board. Leave id out to add one.`);
            continue;
        }
        const into = there !== undefined && place.in === undefined
            ? { id: there.resource, kind: board.resources.find((each) => each.id === there.resource)?.kind ?? 'repository', root: root(there.resource) }
            : resourceIn(call, board, root, place.in, adding, plan, label);
        if (into === null)
            continue;
        plan.into.set(into.id, into.root);
        // Compare retries with the same paths we would store on the first write.
        const repository = into.kind === 'repository';
        const paths = repository && place.parts !== undefined ? pathsOf(place.parts, call, cwd, from, into, plan, label) : undefined;
        if (paths === null)
            continue;
        // Keep the existing single-name shorthand. Tracker entries may additionally list issue keys and titles.
        const tracker = into.kind === 'tracker';
        const issues = tracker && place.parts !== undefined
            ? place.parts.filter(value => key(value) !== key(place.name ?? there?.name ?? '')).map(value => value.trim()) : undefined;
        if (issues && (place.name || there) && issues.some(value => !ticket(value) || value.includes('://') || rulesFor(into.kind).partProblem(value, true) !== null)) {
            plan.problems.push(`${label}: use issue keys such as APP-17 or "APP-17: Fix totals".`);
            continue;
        }
        // A place is changed only by its id. Given without one it is added, and a name its resource holds
        // already is refused, with that place and how to change it; one given again just as it is, as a
        // call given again after it stopped partway gives it, is said to be there.
        const taken = there !== undefined || place.name === undefined ? undefined : board.places.find((each) => each.resource === into.id && key(each.name) === key(place.name));
        if (taken !== undefined) {
            const asGiven = (!issues || issues.join('\n') === taken.parts.slice(1).join('\n')) && (place.about === undefined || place.about === taken.about) && (paths === undefined || paths.join('\n') === taken.parts.join('\n'));
            if (asGiven)
                plan.said.push(`The place ${quoted(taken.name)} is like that already, ${setBy(taken, board)}. id ${taken.id}`);
            else
                plan.problems.push(`${label}: this resource has a place of that name already, ${quoted(taken.name)}, ${setBy(taken, board)}${into.kind === 'repository' ? `, with the paths ${taken.parts.join(', ')}` : ''}. id ${taken.id}. To change it, give that id in the place (map, places, id ${taken.id}); to add another, give it another name.`);
            continue;
        }
        const match = there;
        if (match !== undefined && match.resource !== into.id) {
            plan.problems.push(`${label} is in another resource of the board: a place stays in its resource. Leave in out to change it.`);
            continue;
        }
        if (match !== undefined && (touched.has(match.id) || removing.has(match.id))) {
            plan.problems.push(`${label} is given twice, or given and removed, in one call.`);
            continue;
        }
        // Outside a repository a place is one part, its name: one part given is that name (2026-12-19, a real run).
        const single = !repository && place.parts?.length === 1 && typeof place.parts[0] === 'string' ? place.parts[0].trim() : undefined;
        const name = place.name ?? (tracker && match ? match.name : undefined) ?? (single === '' ? undefined : single) ?? match?.name;
        if (name === undefined) {
            plan.problems.push(`places, the ${i + 1}: give its name.`);
            continue;
        }
        const clash = planned.find((each) => each.resource === into.id && key(each.name) === key(name) && each.id !== match?.id);
        if (clash !== undefined) {
            plan.problems.push(`${label}: another place in this resource has that name, id ${clash.id}.`);
            continue;
        }
        if (!repository && !tracker && place.parts !== undefined && (single === undefined || key(single) !== key(name))) {
            plan.problems.push(`${label}: in a ${into.kind}, a place is one part, its name. Give that one name, as name or as the one part.`);
            continue;
        }
        if (!repository && nameAsPart(name, plan, label) === null)
            continue;
        const bindings = tracker ? (place.name || match ? issues ?? match?.parts.slice(1) ?? [] : []) : [];
        const parts = repository ? paths : [name, ...bindings];
        const mapped = bindings.length ? { parts: bindings } : {};
        if (parts !== undefined && parts.length === 0) {
            plan.problems.push(`${label} needs at least one file or folder.`);
            continue;
        }
        if (match === undefined) {
            if (place.about === undefined || parts === undefined) {
                plan.problems.push(`${label} is not on the board, and a new place needs about${repository ? ' and parts' : ''} too.`);
                continue;
            }
            if (planned.filter((each) => each.resource === into.id).length >= LIMITS.placesInResource) {
                plan.problems.push(`${label}: this resource holds ${LIMITS.placesInResource} places, the most that count. Remove one, or fold this into one that is there.`);
                continue;
            }
            const id = newId();
            planned.push({ id, name, resource: into.id, parts, at: `\uffff${String(i).padStart(3, '0')}` }); // written after every place there, in the order given
            touched.add(id);
            plan.write.push({ t: 'place', id, author, name, about: place.about, resource: into.id, ...(repository ? { parts } : mapped) });
            plan.done.push(`Added the place ${quoted(name)}, id ${id}${repository ? `: ${parts.join(', ')}` : ''}.`);
            continue;
        }
        touched.add(match.id);
        const newName = name;
        const now = parts ?? match.parts;
        // The parts it leaves are kept as parts it used to have, the last twenty, so earlier work stays in it.
        const was = unique([...match.was, ...(repository ? match.parts : [match.name]).filter((each) => !now.includes(each))]).filter((each) => !now.includes(each)).slice(-LIMITS.placeWas);
        const about = place.about ?? match.about;
        const same = newName === match.name && about === match.about && now.join('\n') === match.parts.join('\n') && was.join('\n') === match.was.join('\n');
        if (same) {
            plan.said.push(`The place ${quoted(match.name)} is like that already. id ${match.id}`);
            continue;
        }
        Object.assign(planned.find((each) => each.id === match.id), { name: newName, parts: now });
        plan.write.push(editOf(entries, author, match.id, { what: 'place', name: newName, about, ...(repository ? { parts: now } : mapped), was }));
        const left = (repository ? match.parts : [match.name]).filter((each) => !now.includes(each));
        const word = repository ? 'paths' : 'names';
        const before = board.places.find((each) => each.id === match.id);
        plan.done.push(`Changed the place ${quoted(match.name)}${newName === match.name ? '' : `, now ${quoted(newName)}`}, id ${match.id}${!repository || place.parts === undefined ? '' : `: its paths are ${now.join(', ')}`}${left.length === 0 ? '' : `; ${left.join(', ')} ${left.length === 1 ? 'is' : 'are'} kept as ${word} it used to have, so earlier work there still reads in it`}.${whoseItWas(before, board, author.member)}`);
    }
    // A part two places of one resource both hold, where this call gives one of them: said, since work
    // there reads in only one, the earlier place.
    for (const a of planned) {
        if (!touched.has(a.id))
            continue;
        for (const b of planned) {
            if (b.id === a.id || b.resource !== a.resource || (touched.has(b.id) && b.id < a.id))
                continue;
            const both = a.parts.filter((part) => b.parts.includes(part));
            if (both.length === 0)
                continue;
            const first = b.at < a.at || (b.at === a.at && b.id < a.id) ? b : a;
            plan.warnings.push(`${some(both.map(quoted), 3)} ${both.length === 1 ? 'is a part' : 'are parts'} of both ${quoted(a.name)} and ${quoted(b.name)}. Work there reads in ${quoted(first.name)}, the earlier place, and never in the other: give each part to one place.`);
        }
    }
    return plan;
}
/** Which part of the map a write belongs to, for the steps of an introduction it says. */
function partOf(entry) {
    const t = entry.t === 'edit' ? entry.what : entry.t;
    return t === 'board-name' || t === 'board-about' ? 'board' : t === 'resource' ? 'resources' : 'places';
}
/**
 * The steps of an introduction a map call says, from what the board shows after it: a part the call
 * was given is said once every write of it is on the board, so a call given again after it stopped
 * partway says it then. `board` once the board has a name; `places`, for each resource the call gave
 * places in, once it has a place.
 */
function stepsOf(input, plan, wrote, after) {
    const whole = (part) => !plan.write.slice(wrote).some((entry) => partOf(entry) === part);
    const steps = [];
    if ((input.board_name !== undefined || input.board_about !== undefined) && whole('board') && after.name !== null)
        steps.push({ step: 'board' });
    if (input.places !== undefined && whole('places')) {
        for (const resource of plan.into.keys())
            if (after.places.some((each) => each.resource === resource))
                steps.push({ step: 'places', resource });
    }
    return steps;
}
export async function map(given, { product, handed, cwd, from, ready }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    const assigning = given.set_roles !== undefined || given.for_member !== undefined;
    const editingMap = Object.keys(input).some(key => key !== 'set_roles' && key !== 'for_member');
    if (assigning && (editingMap || input.set_roles === undefined || /^[,\s]+$/.test(input.set_roles) || (given.for_member !== undefined && !input.for_member)))
        return { text: 'NOT SAVED. Use set_roles alone or with a member’s full name or email in for_member.', ok: false };
    const writing = assigning || editingMap;
    const call = await openCall({ tool: 'map', product, cwd, from, reads: !writing, ...(handed === undefined ? {} : { handed }), ...(ready === undefined ? {} : { ready }) });
    if (isReply(call))
        return call;
    const got = await readBoard('map', call);
    if (isReply(got))
        return got;
    if (assigning)
        return writeRoles(call, got, input.set_roles, true, input.for_member);
    const { board } = got;
    const reply = (text, ok = true) => withNews(call, got, board, { text, ok });
    if (!writing) {
        if (got.asOf !== null)
            return { text: `ALIGN COULD NOT BE REACHED\nThe map as this computer last read it, at ${got.asOf}:\n\n${mapSaid(board)}`, ok: true };
        return reply(mapSaid(board));
    }
    if (got.asOf !== null)
        return unreached('map', 'The map was');
    try {
        const author = await authorFor(call.here, call.chat);
        const active = input.places && board.owner === call.here.member ? await introducingChat(call) : null;
        const project = active ? introductionOf(board, { member: call.here.member, session: active.chat }).setup : undefined;
        const checkout = (id) => {
            if (!active || !project)
                return rootOf(call, id);
            // A separately added repository can still be named explicitly for
            // validation. It never joins this project's review or progress.
            return setupRoot(call, id, project.repositories.includes(id) ? active.chat : undefined);
        };
        const plan = planOf(call, got, input, author, { cwd, from, checkout });
        if (plan.problems.length > 0) {
            return reply([NOT_SAVED, 'Nothing was written: the whole call is checked before anything is saved.', ...plan.problems.map((each) => `  ${each}`), ...plan.warnings.map((each) => `  ${each}`)].join('\n'), false);
        }
        // Written one at a time; at the first that fails, the reply says what is on the board and what is not.
        const changes = noChanges();
        const saved = [];
        let stoppedAt = null;
        let wrote = 0;
        for (const [i, entry] of plan.write.entries()) {
            try {
                changes.written.push(await put(call.here, entry));
                wrote++;
                saved.push(plan.done[i]);
            }
            catch (error) {
                stoppedAt = whyNotSent(error);
                break;
            }
        }
        for (const { entry, said } of stoppedAt === null ? plan.remove : []) {
            try {
                const how = await removeThing(call.here, got, author, entry, entry.t === 'resource' ? 'resource' : 'place', changes);
                saved.push(how === 'already' ? `Your person removed ${said} already.` : `Removed ${said}.`);
            }
            catch (error) {
                stoppedAt = whyNotSent(error);
                break;
            }
        }
        const after = boardAfter(got, changes);
        // Only review the creator's confirmed repositories, using the same
        // checkouts as validation. Never look for extra clones to build hints.
        if (project && stoppedAt === null) {
            for (const [id, root] of plan.into) {
                if (!root || !project.repositories.includes(id))
                    continue;
                const review = reviewPlaces(root, after.places.filter(place => place.resource === id));
                if (review.length) {
                    const title = board.resources.find(r => r.id === id)?.title ?? 'this repository';
                    plan.warnings.push(`Map review for ${quoted(oneLine(title))}. ${review.join(' ')} Optional follow-up after saving. Use existing Place IDs for changes supported by the code.`);
                }
            }
        }
        const introduced = await saySteps(call, { entries: withWritten(got.entries, changes.written), members: got.members, board: after }, stepsOf(input, plan, wrote, after));
        if (stoppedAt !== null) {
            // An id a write would have had is not said: the same call again gives a new one.
            const left = [...plan.done.slice(saved.length).map((each) => each.replace(/[.,] id [A-Za-z0-9_-]{22}/, '')), ...plan.remove.slice(Math.max(0, saved.length - plan.write.length)).map((each) => `Remove ${each.said}.`)];
            return withNews(call, got, after, {
                text: [
                    `MAP SAVED IN PART: Align stopped at a change it could not save (${stoppedAt}). What is said as saved is on the board; the rest is not.`,
                    ...(saved.length === 0 ? ['Saved: nothing.'] : ['Saved:', ...saved.map((each) => `  - ${each}`)]),
                    'Not saved:', ...left.map((each) => `  - ${each}`),
                    'Give the same call again to finish it: what is saved already is matched, by its address or name, and is not saved twice.',
                    ...(introduced === '' ? [] : ['', introduced]),
                    '',
                    mapSaid(after),
                ].join('\n'),
                ok: false,
            });
        }
        return withNews(call, got, after, {
            text: [
                saved.length === 0 ? 'NOTHING TO SAVE: the map says all that already.' : 'MAP SAVED',
                ...saved,
                ...plan.said,
                ...plan.warnings,
                ...(introduced === '' ? [] : ['', introduced]),
                '',
                mapSaid(after),
            ].join('\n'),
            ok: true,
        });
    }
    catch (error) {
        return failed('map', error);
    }
}
