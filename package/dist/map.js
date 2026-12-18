// map: "What the board is."
// With nothing, it reads the map back: the board's name and about line, and each repository with its
// places, each with its id. Given any of name, about, places or remove, it checks all of it first, and
// a problem anywhere saves nothing. Then it writes one change at a time (the board's name and about
// line, places, then what is removed), and stops at the first the relay does not take: the reply says
// what was saved and what was not, and the same call again finishes it, since what is saved already is
// matched (a place by its name) and not written twice. Then it replies with the map as every reader
// now reads it.
//
// A place is matched by id, else by its name in the repository; a place not given is left alone, and
// nothing is removed but what `remove` names. A change is an edit (things.ts), so a place is its own
// blob and at most one more a member, however often it changes. Given new folders, a place keeps those
// it leaves as folders it used to have (`was`), so earlier work there still reads in it.
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LIMITS, isBoardName, newId, oneLine, quoted, some } from './shared/index.js';
import { failed, isReply, openCall, readBoard, readGiven, withNews } from './call.js';
import { repositoryOf } from './check-in.js';
import { authorFor } from './on-board.js';
import { PATH_LEFT_OUT, sortPaths, sortPathsIn } from './paths.js';
import { Refused, Unreachable, WontSend } from './relay.js';
import { boardAfter, editOf, noChanges, removeThing, sameWords, unreached } from './things.js';
import { put, withWritten } from './write.js';
import { toolNamed } from './tool-table.js';
import { saySteps } from './intro.js';
const TOOL = toolNamed('map');
const NOT_SAVED = 'NOT SAVED';
/** Two names that are the same name: case and Unicode form aside. */
const key = (name) => name.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const unique = (list) => [...new Set(list)];
const PATTERN = /[*?]/;
// ---- Reading the map back
/** The map, as every reader reads it now. */
export function mapSaid(board) {
    const lines = ['THE MAP', `Board: ${board.name === null ? 'no name yet' : quoted(board.name)}. ${board.about === null ? 'No line yet on what it is for.' : board.about}`];
    if (board.repositories.length === 0)
        lines.push('No repository is on the board yet.');
    for (const repository of board.repositories) {
        lines.push('', `REPOSITORY ${quoted(repository.name)}${repository.url === undefined ? '' : `, ${repository.url}`}. id ${repository.id}`);
        const places = board.places.filter((each) => each.repo === repository.id);
        if (places.length === 0)
            lines.push('  No places yet. Break it into places with map, places.');
        for (const place of places) {
            lines.push(`  ${quoted(place.name)}: ${place.about} id ${place.id}`, `    folders: ${place.paths.join(', ')}`);
            if (place.was.length > 0)
                lines.push(`    folders it used to have, whose earlier work still reads here: ${place.was.join(', ')}`);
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
/** The folders given for a place, as they are stored; problems and warnings into the plan. */
function foldersOf(given, call, cwd, from, repo, named, plan, label) {
    const { here } = call;
    const sorted = named || here.repo !== repo.id
        ? sortPathsIn(given, { repo: repo.id, root: repo.root })
        : sortPaths(given, { cwd, here: here.at, repo: repo.id, board: here.conn.boardId, from });
    let ok = true;
    for (const { path, why } of sorted.leftOut) {
        plan.problems.push(`${label}: the folder ${quoted(cut(path))} ${PATH_LEFT_OUT[why]}.`);
        ok = false;
    }
    for (const [other, paths] of sorted.byRepo) {
        if (other !== repo.id) {
            plan.problems.push(`${label}: ${some(paths.map((each) => quoted(cut(each))), 3)} ${paths.length === 1 ? 'is' : 'are'} in another repository. A place's folders are all in one repository.`);
            ok = false;
        }
    }
    const paths = unique(sorted.byRepo.get(repo.id) ?? []);
    for (const path of paths) {
        if (path.startsWith('!') || PATTERN.test(path)) {
            plan.problems.push(`${label}: ${quoted(cut(path))} is a pattern. A place's folders are folders, named whole.`);
            ok = false;
        }
        else if (path === '') {
            plan.problems.push(`${label}: the repository's root is not a place's folder. Give the folders that hold what the place does.`);
            ok = false;
        }
        else if (repo.root !== null) {
            const at = join(repo.root, path);
            if (!existsSync(at))
                plan.warnings.push(`${label}: there is no folder ${quoted(cut(path))} in this checkout. It is saved as given; check the name.`);
            else if (!statSync(at).isDirectory()) {
                plan.problems.push(`${label}: ${quoted(cut(path))} is a file. A place's folders are folders: give the one it is in.`);
                ok = false;
            }
        }
    }
    return ok ? paths : null;
}
function planOf(call, got, input, author, { cwd, from }) {
    const { board, entries } = got;
    const { here } = call;
    const plan = { write: [], done: [], remove: [], said: [], warnings: [], problems: [] };
    // The board's name and about line: this member's own entry rewritten, as the newest of all counts.
    for (const [t, given, now, what] of [['board-name', input.name, board.name, 'name'], ['board-about', input.about, board.about, 'about line']]) {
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
    // What is removed, by id: places that count now.
    const removing = new Set();
    for (const id of unique(input.remove ?? [])) {
        const thing = board.places.find((each) => each.id === id);
        const entry = entries.find((each) => each.id === id);
        if (thing === undefined || entry === undefined || entry.t !== 'place') {
            // Not a problem: a call given again after it stopped partway finds what it removed gone.
            plan.said.push(`No place with id ${cut(id)} is on the board, so there was nothing to remove: removed already, or never there.`);
            continue;
        }
        removing.add(id);
        plan.remove.push({ entry, said: `the place ${quoted(thing.name)}, id ${id}` });
    }
    // Places. The repository they are in: the one this chat works in, or the one `repo` names.
    const planned = board.places.filter((each) => !removing.has(each.id)).map((each) => ({ id: each.id, name: each.name, repo: each.repo, paths: each.paths, at: each.at }));
    let repo = null;
    if (input.places !== undefined || input.repo !== undefined) {
        const found = repositoryOf(call, board, input.repo);
        if (typeof found === 'string') {
            plan.problems.push(found);
            return plan;
        }
        repo = found;
    }
    const touched = new Set();
    for (const [i, place] of (input.places ?? []).entries()) {
        const label = `The place ${quoted(place.name)}`;
        const there = place.id !== undefined
            ? board.places.find((each) => each.id === place.id)
            : board.places.find((each) => each.repo === repo.id && key(each.name) === key(place.name));
        if (place.id !== undefined && there === undefined) {
            plan.problems.push(`places, the ${i + 1}: no place with id ${place.id} is on the board. Leave id out to add one.`);
            continue;
        }
        if (there !== undefined && there.repo !== repo.id) {
            plan.problems.push(`${label} is in another repository of the board. Call map with repo naming that one to change it.`);
            continue;
        }
        if (there !== undefined && (touched.has(there.id) || removing.has(there.id))) {
            plan.problems.push(`${label} is given twice, or given and removed, in one call.`);
            continue;
        }
        const clash = planned.find((each) => each.repo === repo.id && key(each.name) === key(place.name) && each.id !== there?.id);
        if (clash !== undefined) {
            plan.problems.push(`${label}: another place in this repository has that name, id ${clash.id}.`);
            continue;
        }
        const paths = place.paths === undefined ? undefined : foldersOf(place.paths, call, cwd, from, repo, input.repo !== undefined, plan, label);
        if (paths === null)
            continue;
        if (paths !== undefined && paths.length === 0) {
            plan.problems.push(`${label} needs at least one folder.`);
            continue;
        }
        if (there === undefined) {
            if (place.about === undefined || paths === undefined) {
                plan.problems.push(`${label} is not on the board, and a new place needs about and paths too.`);
                continue;
            }
            if (planned.filter((each) => each.repo === repo.id).length >= LIMITS.placesInRepository) {
                plan.problems.push(`${label}: this repository holds ${LIMITS.placesInRepository} places, the most that count. Remove one, or fold this into one that is there.`);
                continue;
            }
            const id = newId();
            planned.push({ id, name: place.name, repo: repo.id, paths, at: `\uffff${String(i).padStart(3, '0')}` }); // written after every place there, in the order given
            touched.add(id);
            plan.write.push({ t: 'place', id, author, name: place.name, about: place.about, repo: repo.id, paths });
            plan.done.push(`Added the place ${quoted(place.name)}, id ${id}: ${paths.join(', ')}.`);
            continue;
        }
        touched.add(there.id);
        // Matched by its name, it keeps its name as it is spelled; given by id, the name given is its new one.
        const name = place.id === undefined ? there.name : place.name;
        const folders = paths ?? there.paths;
        // The folders it leaves are kept as folders it used to have, the last twenty, so earlier work stays in it.
        const was = unique([...there.was, ...there.paths.filter((each) => !folders.includes(each))]).filter((each) => !folders.includes(each)).slice(-LIMITS.placeWas);
        const about = place.about ?? there.about;
        const same = name === there.name && about === there.about && folders.join('\n') === there.paths.join('\n') && was.join('\n') === there.was.join('\n');
        if (same) {
            plan.said.push(`The place ${quoted(there.name)} is like that already. id ${there.id}`);
            continue;
        }
        Object.assign(planned.find((each) => each.id === there.id), { name, paths: folders });
        plan.write.push(editOf(entries, author, there.id, { what: 'place', name, about, paths: folders, was }));
        const left = there.paths.filter((each) => !folders.includes(each));
        plan.done.push(`Changed the place ${quoted(there.name)}${name === there.name ? '' : `, now ${quoted(name)}`}, id ${there.id}${paths === undefined ? '' : `: its folders are ${folders.join(', ')}`}${left.length === 0 ? '' : `; ${left.join(', ')} ${left.length === 1 ? 'is' : 'are'} kept as folders it used to have, so earlier work there still reads in it`}.`);
    }
    // A folder two places of one repository both hold, where this call gives one of them: said, since
    // work there reads in only one, the earlier place (`placesOf`).
    for (const a of planned) {
        if (!touched.has(a.id))
            continue;
        for (const b of planned) {
            if (b.id === a.id || b.repo !== a.repo || (touched.has(b.id) && b.id < a.id))
                continue;
            const both = a.paths.filter((folder) => b.paths.includes(folder));
            if (both.length === 0)
                continue;
            const first = b.at < a.at || (b.at === a.at && b.id < a.id) ? b : a;
            plan.warnings.push(`${some(both.map(quoted), 3)} ${both.length === 1 ? 'is a folder' : 'are folders'} of both ${quoted(a.name)} and ${quoted(b.name)}. Work there reads in ${quoted(first.name)}, the earlier place, and never in the other: give each folder to one place.`);
        }
    }
    return plan;
}
/** Which part of the map a write belongs to, for the steps of an introduction it says. */
function partOf(entry) {
    const t = entry.t === 'edit' ? entry.what : entry.t;
    return t === 'board-name' || t === 'board-about' ? 'board' : 'places';
}
/**
 * The steps of an introduction a map call says, from what the board shows after it: a part the
 * call was given is said once every write of it is on the board, so a call given again after it stopped
 * partway says it then. `board` once the board has a name; `places` once this repository has a place.
 */
function stepsOf(input, plan, wrote, after, repo) {
    const whole = (part) => !plan.write.slice(wrote).some((entry) => partOf(entry) === part);
    const steps = [];
    if ((input.name !== undefined || input.about !== undefined) && whole('board') && after.name !== null)
        steps.push({ step: 'board' });
    if (input.places !== undefined && repo !== null && whole('places') && after.places.some((each) => each.repo === repo))
        steps.push({ step: 'places', repo });
    return steps;
}
export async function map(given, { product, handed, cwd, from, ready }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    const writing = ['name', 'about', 'places', 'remove'].some((field) => input[field] !== undefined);
    const call = await openCall({ tool: 'map', product, cwd, from, ...(handed === undefined ? {} : { handed }), ...(ready === undefined ? {} : { ready }) });
    if (isReply(call))
        return call;
    const got = await readBoard('map', call);
    if (isReply(got))
        return got;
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
        const plan = planOf(call, got, input, author, { cwd, from });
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
                const how = await removeThing(call.here, got, author, entry, 'place', changes);
                saved.push(how === 'already' ? `Your person removed ${said} already.` : `Removed ${said}.`);
            }
            catch (error) {
                stoppedAt = whyNotSent(error);
                break;
            }
        }
        const after = boardAfter(got, changes);
        const placesIn = input.places === undefined ? null : repositoryOf(call, board, input.repo);
        const introduced = await saySteps(call, { entries: withWritten(got.entries, changes.written), members: got.members, board: after }, stepsOf(input, plan, wrote, after, placesIn === null || typeof placesIn === 'string' ? null : placesIn.id));
        if (stoppedAt !== null) {
            // An id a write would have had is not said: the same call again gives a new one.
            const left = [...plan.done.slice(saved.length).map((each) => each.replace(/[.,] id [A-Za-z0-9_-]{22}/, '')), ...plan.remove.slice(Math.max(0, saved.length - plan.write.length)).map((each) => `Remove ${each.said}.`)];
            return withNews(call, got, after, {
                text: [
                    `MAP SAVED IN PART: Align stopped at a change it could not save (${stoppedAt}). What is said as saved is on the board; the rest is not.`,
                    ...(saved.length === 0 ? ['Saved: nothing.'] : ['Saved:', ...saved.map((each) => `  - ${each}`)]),
                    'Not saved:', ...left.map((each) => `  - ${each}`),
                    'Give the same call again to finish it: what is saved already is matched, by name, and is not saved twice.',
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
