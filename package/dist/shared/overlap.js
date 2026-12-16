// Whether two sets of paths can touch the same file.
//
// Saying yes when the answer is no costs an agent one line of reading. Saying no when the
// answer is yes is the failure this product exists to prevent. So wherever a pattern is
// unusual, it is read as matching more than it really does, never less.
//
// - A path stands for itself and everything under it, since it may be a folder.
// - Letter case is ignored, because many disks ignore it.
// - `*` and `?` match any run of characters in one name. `**` matches any number of names.
// - A file name alone, such as `invoice.js`, or a pattern alone, such as `*.ts`, is read at any depth.
// - No paths at all means the whole repository: an agent may not know its files yet.
// - A name holding [ ] { } ( ) or | matches any name. If such a bracket is left open, the
//   pattern may go on across a slash, so it matches everything from there.
const EVERYTHING = ['**'];
const BRACKETS = [['[', ']'], ['{', '}'], ['(', ')']];
/** Cuts text where an escaped character makes the rest hard to read. */
function beforeEscape(text) {
    const at = text.search(/\\[*?[\]{}()!+@|]/);
    return at < 0 ? null : text.slice(0, at).replace(/[^/\\]*$/, '');
}
/** Alone, these often mean a file somewhere, not one at the root. Folders such as `src` do not. */
const isFileLike = (name) => name.includes('*') || name.lastIndexOf('.') > 0 ||
    /^(\.env|\.gitignore|\.npmrc|makefile|dockerfile|gemfile|podfile|procfile|license|readme|codeowners)$/.test(name);
function toPattern(path) {
    const clean = path.normalize('NFC').trim().toLowerCase();
    const before = beforeEscape(clean);
    if (before !== null)
        return [...toPattern(`${before}x`).slice(0, -1), '**'];
    const names = [];
    for (const name of clean.replaceAll('\\', '/').split('/')) {
        if (name === '' || name === '.')
            continue;
        if (name === '..') {
            if (names.length === 0 || names.includes('**'))
                return EVERYTHING;
            names.pop();
            continue;
        }
        const leftOpen = BRACKETS.some(([open, close]) => name.split(open).length !== name.split(close).length);
        if (leftOpen || (name !== '**' && name.includes('**'))) {
            names.push('**');
            return names;
        }
        names.push(/[[\]{}()|]/.test(name) ? '*' : name.replaceAll('?', '*'));
    }
    if (names.length === 0)
        return EVERYTHING;
    if (names.length === 1 && isFileLike(names[0]))
        return ['**', names[0]];
    return names;
}
/** `!path` takes away from the others. Leaving it out can only make the set larger. */
function toPatterns(paths) {
    const isTakenAway = (path) => /^\s*!(?!\()/.test(path);
    if (paths.every(isTakenAway))
        return [EVERYTHING];
    if (paths.some((path) => /^\s*!!/.test(path)))
        return [EVERYTHING];
    return paths.filter((path) => !isTakenAway(path)).map(toPattern);
}
/** Whether some name matches both, where `*` is any run of characters. */
function namesMeet(a, b) {
    if (!a.includes('*') && !b.includes('*'))
        return a === b;
    const known = new Map();
    const from = (i, j) => {
        if (i === a.length && j === b.length)
            return true;
        const key = i * (b.length + 1) + j;
        const before = known.get(key);
        if (before !== undefined)
            return before;
        known.set(key, false);
        const answer = a[i] === '*' ? from(i + 1, j) || (j < b.length && from(i, j + 1))
            : b[j] === '*' ? from(i, j + 1) || (i < a.length && from(i + 1, j))
                : i < a.length && j < b.length && a[i] === b[j] && from(i + 1, j + 1);
        known.set(key, answer);
        return answer;
    };
    return from(0, 0);
}
function patternsMeet(a, b) {
    const known = new Map();
    const from = (i, j) => {
        if (i === a.length || j === b.length)
            return true; // one may be a folder holding the other
        const key = i * b.length + j;
        const before = known.get(key);
        if (before !== undefined)
            return before;
        const answer = a[i] === '**' || b[j] === '**'
            ? from(i + 1, j) || from(i, j + 1)
            : namesMeet(a[i], b[j]) && from(i + 1, j + 1);
        known.set(key, answer);
        return answer;
    };
    return from(0, 0);
}
/** Those of `theirs` that can touch a file `mine` can touch, both being in one repository. */
export function overlappingPaths(mine, theirs) {
    if (theirs.length === 0)
        return ['**']; // not known yet, so it may be anything
    const ours = toPatterns(mine);
    const all = toPatterns(theirs);
    return theirs.filter((path) => {
        if (/^\s*!(?!\()/.test(path) && all[0] !== EVERYTHING)
            return false;
        return ours.some((each) => patternsMeet(each, all.length === 1 && all[0] === EVERYTHING ? EVERYTHING : toPattern(path)));
    });
}
/**
 * Whether every file `path` can touch is one that `cover` matches. It may say no when the answer is
 * yes, never the reverse, as long as `cover` has nothing unusual in it.
 */
export function coversPath(cover, path) {
    if (/[[\]{}()|?\\!]/.test(cover))
        return false;
    const [a, b] = [toPattern(cover), toPattern(path)];
    const name = (x, y) => x === y || x === '*' || (!y.includes('*') && namesMeet(x, y));
    const from = (i, j) => {
        if (i === a.length)
            return true; // it is the folder all of this is in
        if (a[i] === '**')
            return i === a.length - 1 || from(i + 1, j) || (j < b.length && from(i, j + 1));
        return j < b.length && b[j] !== '**' && name(a[i], b[j]) && from(i + 1, j + 1);
    };
    return from(0, 0);
}
/** Those of `theirs` that a file at the root of the repository can be in. A bare name otherwise stands for any depth. */
export const overlappingAtRoot = (name, theirs) => theirs.filter((path) => patternsMeet([name.normalize('NFC').trim().toLowerCase()], toPattern(path)));
/** How many names a path begins with before its first pattern. */
export const literalDepth = (path) => {
    const at = toPattern(path).findIndex((name) => name.includes('*'));
    return at < 0 ? toPattern(path).length : at;
};
const plainResource = (name) => name.normalize('NFC').toLowerCase().replace(/[\s_-]+/g, '');
/** Shared things are named freely, so "ios build" and "iOS-Build" are the same one. */
export function sharedResources(mine, theirs) {
    const ours = new Set(mine.map(plainResource));
    return theirs.filter((name) => ours.has(plainResource(name)));
}
