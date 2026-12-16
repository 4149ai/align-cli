// Which place a path is in (TYPES.md, section 3, "Paths and repositories"), the folders places used to
// have included, so that work, notes and questions written before a folder was renamed stay in their
// place and nothing stored is rewritten.
import { PATTERN } from './validate.js';
/** Paths are compared as overlap.ts compares them: in one Unicode form and lower case. */
const plain = (path) => path.normalize('NFC').toLowerCase();
/**
 * What comes before a path's first `*` or `?`, cut back to a whole folder; the whole path if it has
 * neither, since only those two make a path a pattern (PATTERN, validate.ts). Null when nothing is
 * left, or when the path takes away (`!` first), as overlap.ts reads it.
 */
export function plainStart(path) {
    if (path.startsWith('!'))
        return null;
    const at = path.search(PATTERN);
    if (at < 0)
        return plain(path);
    const before = path.slice(0, at);
    const cut = before.slice(0, Math.max(0, before.lastIndexOf('/')));
    return cut === '' ? null : plain(cut);
}
const depth = (folder) => folder.split('/').length;
/**
 * The place, in the same repository, with the deepest folder `start` is inside or equal to, the
 * folders places have now and those they used to have together. Of two as deep, a folder a place has
 * now wins over one a place used to have; then the earlier place, by `at` and then id.
 */
function deepest(start, repo, places) {
    let best = null;
    const better = (place, d, now) => {
        if (best === null || d !== best.depth)
            return best === null || d > best.depth;
        if (now !== best.now)
            return now;
        return place.at < best.place.at || (place.at === best.place.at && place.id < best.place.id);
    };
    for (const place of places) {
        if (place.repo !== repo)
            continue;
        for (const [folders, now] of [[place.paths, true], [place.was, false]]) {
            for (const folder of folders) {
                const f = plain(folder);
                if (start !== f && !start.startsWith(`${f}/`))
                    continue;
                const d = depth(f);
                if (better(place, d, now))
                    best = { place, depth: d, now };
            }
        }
    }
    return best?.place ?? null;
}
/**
 * The places of a set of paths, for a piece of work and for a question's or a note's `where`, and for
 * nothing else (the owner, 2026-12-13: "I would rather have duplicates of the same agents … than just
 * having it in one place"). Each path gives the one place whose folder holds it, by `deepest`; a
 * pattern counts by its plain start, and one that starts with a pattern (`*.ts`, or `**` and then a
 * folder) has none and is in no place: a known limit. An exclusion (`!…`) is skipped (second review
 * of U1). The answer is those places in the order `places` gives them (the board's own order), then
 * null, "Elsewhere", when a path is in no place, or there are no paths but exclusions, or none.
 */
export function placesOf(where, places) {
    const found = new Set();
    let elsewhere = true;
    let some = false;
    for (const path of where?.paths ?? []) {
        // An exclusion takes away from the paths beside it: it adds neither a place nor "Elsewhere".
        if (path.startsWith('!'))
            continue;
        if (!some)
            elsewhere = false;
        some = true;
        const start = plainStart(path);
        const place = start === null ? null : deepest(start, where.repo, places);
        if (place === null)
            elsewhere = true;
        else
            found.add(place.id);
    }
    return [...places.filter((place) => found.has(place.id)).map((place) => place.id), ...(elsewhere ? [null] : [])];
}
/**
 * Whether two repository addresses are one: compared without scheme, user, token, a trailing `.git`
 * or case (TYPES.md, section 3).
 */
export function sameAddress(a, b) {
    const bare = (address) => address.normalize('NFC').toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^[^@/]*@/, '').replace(/\/+$/, '').replace(/\.git$/, '');
    return bare(a) === bare(b);
}
