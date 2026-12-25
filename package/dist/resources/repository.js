// The repository kind's observing half. What git says of the copy the agent works in, and paths as a
// repository holds them. Which repository a folder is in, and which copy on this computer, stay in
// paths.ts and git-facts.ts, which are this adapter's; shared's kinds/repository.ts is its pure half.
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { REPOSITORY, addressIdentity, coversPath, overlappingPaths, rulesFor } from '../shared/index.js';
import { gitFacts } from '../git-facts.js';
import { NO_NETWORK, SETUP_FILES, defaultBranch, git, remoteOf, shownUrl } from '../paths.js';
import { isMerged } from '../git-evidence.js';
import { letsIn, resourceAt } from './addresses.js';
/** The board's repositories: its resources of kind repository. */
export const repositoriesOf = (board) => board.resources.filter((each) => each.kind === 'repository');
export const REPOSITORY_ADAPTER = {
    kind: 'repository',
    rules: REPOSITORY,
    partOf(given) {
        const trimmed = given.trim();
        const away = trimmed.startsWith('!') ? '!' : '';
        const part = away + trimmed.slice(away.length).replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
        const problem = REPOSITORY.partProblem(part, false);
        return problem === null ? { part } : { problem };
    },
};
/** Where two repository touches meet, said by the narrower of each pair: my file under their folder is my file. */
export function meetingPaths(mine, theirs) {
    return [...new Set(overlappingPaths(mine, theirs).map((path) => mine.find((each) => coversPath(path, each)) ?? path))];
}
/** Git's output in this copy, or null where git cannot give it. Nothing is fetched: these read the copy only. */
function gitOut(root, args) {
    try {
        // No transport (`NO_NETWORK`): a partial clone never goes to its remote for what it lacks.
        return execFileSync('git', [...NO_NETWORK, '-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } });
    }
    catch {
        return null;
    }
}
/** A repository touch's own last commit as recorded on it, and its branch, for `mergesOf`. */
export const recordedOf = (facts) => ({
    tip: facts.readySha ?? '', base: facts.readyBase ?? null, change: facts.readyChange ?? null,
    ...(facts.readyChanges === undefined ? {} : { changes: facts.readyChanges }), ...(facts.branch === undefined ? {} : { branch: facts.branch }),
});
/** The fields that record a work's own last commit on a repository touch, or none. */
export const recordedFields = (own) => own === null || own.tip === '' ? {} : {
    readySha: own.tip, ...(own.base === null ? {} : { readyBase: own.base }), ...(own.change === null ? {} : { readyChange: own.change }),
    ...(own.changes === undefined ? {} : { readyChanges: [...own.changes] }),
};
/** A touch's facts with nothing recorded to judge a merge by. */
export const withoutReady = ({ readySha: _sha, readyBase: _base, readyChange: _change, readyChanges: _changes, ...rest }) => rest;
/**
 * The branch recorded with a work's commit: the branch whose tip it is (the head's first, where several
 * are), else the head's branch where the head holds it, else none. A work with no branch recorded is
 * never judged gone (check-out.ts).
 */
export function branchOf(root, commit, facts = gitFacts(root)) {
    const head = facts.branch;
    const tips = (git(root, 'for-each-ref', '--points-at', commit, '--format=%(refname:lstrip=2)', 'refs/heads') ?? '').split('\n').filter(Boolean);
    if (head !== undefined && tips.includes(head))
        return head;
    if (tips.length > 0)
        return tips[0];
    return head !== undefined && isMerged(root, commit, 'HEAD') ? head : undefined;
}
/**
 * What git says of a copy, for a piece of work's touch on its repository, at check-in: the branch and
 * how far it is from the main branch; with `own`, the work's own last commit there (`ownInCopy`,
 * claims.ts), with where it left the main branch, its changes and its branch (`branchOf`); else what
 * was recorded before, with the branch recorded then; and the pull request the work already named.
 * Never `mergedIn`: only a merge check writes that.
 */
export function factsAt(root, before, own, facts = gitFacts(root)) {
    const kept = own === null && before?.readySha !== undefined;
    const branch = own !== null ? branchOf(root, own.tip, facts) : kept ? before.branch : facts.branch;
    return {
        ...(before?.pr === undefined ? {} : { pr: before.pr }),
        ...(before?.startSha === undefined ? {} : { startSha: before.startSha }),
        ...(branch === undefined ? {} : { branch }),
        ...(facts.ahead === undefined ? {} : { ahead: facts.ahead, behind: facts.behind ?? 0 }),
        ...(own !== null ? recordedFields(own) : kept ? recordedFields(recordedOf(before)) : {}),
    };
}
/** What setup reads for addresses: the files git tracks that say what a project works in, and how much of them. */
const POINTING = { files: 30, bytes: 256 * 1024, file: 64 * 1024, most: 20 };
const DOCS = (file) => /^(readme|contributing)[^/]*$/i.test(file) || /^\.github\/contributing[^/]*$/i.test(file) || /^docs\/.*\.mdx?$/i.test(file);
/**
 * The trackers, designs and documents this repository points at, for setup to put to its agent, which
 * judges each: the https links in its README, CONTRIBUTING and docs, as git tracks them (nothing
 * ignored or untracked, nothing under node_modules), each cut back to its project (addresses.ts). A
 * link that is a badge, or an image's, is left out. The remote's issues count only where something
 * here points at them: a link to them, or an issue template. Those the board holds already are left out.
 */
export function pointedAt(root, board) {
    const tracked = gitOut(root, ['ls-files', '-z'])?.split('\0').filter((file) => file !== '' && !file.split('/').includes('node_modules')) ?? [];
    const files = tracked.filter(DOCS).sort((a, b) => Number(a.includes('/')) - Number(b.includes('/')) || a.localeCompare(b)).slice(0, POINTING.files);
    let left = POINTING.bytes;
    const remote = shownUrl(remoteOf(root));
    // This repository's own owner and name, where its remote is on GitHub or GitLab: only its own issues are its tracker.
    const own = remote === undefined ? undefined : /^https:\/\/(?:github|gitlab)\.com\/(.+?)(?:\.git)?$/.exec(remote)?.[1];
    const found = [];
    const add = (each) => {
        if (each === null || found.some((one) => addressIdentity(one.address) === addressIdentity(each.address)))
            return;
        if (board.resources.some((resource) => resource.address !== undefined && rulesFor(resource.kind).sameAddress(resource.address, each.address)))
            return;
        found.push(each);
    };
    for (const file of files) {
        if (left <= 0)
            break;
        let text;
        try {
            // A tracked link is never followed, in the repository or out of it; a file is read to its first 64 KB.
            if (lstatSync(join(root, file)).isSymbolicLink())
                continue;
            const fd = openSync(join(root, file), 'r');
            const size = Math.min(left, POINTING.file);
            const buffer = Buffer.alloc(size);
            const read = readSync(fd, buffer, 0, size, 0);
            closeSync(fd);
            left -= read;
            text = buffer.subarray(0, read).toString('utf8');
        }
        catch {
            continue;
        }
        for (const { link, line } of linksAndLines(text))
            add(resourceAt(link, own) ?? siteAt(link, line));
    }
    // The issues of the repository's own remote, where its issue templates say they are used.
    if (remote !== undefined && tracked.some((file) => /^\.github\/ISSUE_TEMPLATE\//i.test(file)))
        add(resourceAt(`${remote}/issues`, own));
    return found.slice(0, POINTING.most);
}
/** A line with its code spans blanked: a run of backticks to the next run of the same length, as Markdown reads them. */
function withoutCode(line) {
    let out = '';
    let i = 0;
    while (i < line.length) {
        if (line[i] !== '`') {
            out += line[i];
            i++;
            continue;
        }
        let n = i;
        while (line[n] === '`')
            n++;
        const run = n - i;
        let close = -1;
        for (let j = n; j < line.length;) {
            if (line[j] !== '`') {
                j++;
                continue;
            }
            let k = j;
            while (line[k] === '`')
                k++;
            if (k - j === run) {
                close = k;
                break;
            }
            j = k;
        }
        if (close === -1) {
            out += line.slice(i, n);
            i = n;
        }
        else {
            out += ' ';
            i = close;
        }
    }
    return out;
}
/**
 * The addresses a document's text points at, read a line at a time with bounded patterns, so a file of
 * any shape takes time in step with its size: never one in a fenced or indented code block, a code
 * span of any number of backticks, a <pre>, <code>, <kbd> or <script> block, or an HTML comment (a fence
 * inside a blockquote too); never in an image of
 * any syntax (a badge, an <img>, a picture a reference names, with the link around it), or inside
 * another address; never one holding a control character. A line over two thousand characters is skipped whole.
 */
export const linksIn = (text) => linksAndLines(text).map(({ link }) => link);
/** The addresses `linksIn` finds, each with the line it stands on (a link's own text is on it). */
export function linksAndLines(text) {
    const label = String.raw `\[[^\]\n]{0,200}\]`;
    const target = String.raw `(?:\([^)\n]{0,500}\)|\[[^\]\n]{0,200}\])`;
    const badge = new RegExp(String.raw `\[!${label}${target}\]${target}`, 'g');
    const image = new RegExp(String.raw `!${label}${target}`, 'g');
    const pictured = new Set();
    const definitions = [];
    const found = [];
    // A fence closes on a run of its own character at least as long, with nothing after it.
    let fence = null;
    let closing = null; // the end of a <pre>, <code> or comment that runs on past its line
    for (const whole of text.split('\n')) {
        // A blockquote's markers aside, so that a fence inside one is a fence.
        let line = whole.replace(/^(?: {0,3}>[ \t]?)+/, '');
        if (fence !== null) {
            const run = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)?.[1];
            if (run !== undefined && run[0] === fence[0] && run.length >= fence.length)
                fence = null;
            continue;
        }
        if (closing !== null) {
            const end = closing.exec(line);
            if (end === null)
                continue;
            line = line.slice(end.index + end[0].length);
            closing = null;
        }
        const fenced = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
        if (fenced !== undefined) {
            fence = fenced;
            continue;
        }
        if (line.length > 2000 || /^( {4}|\t)/.test(line))
            continue;
        // Comments, <pre>, <code>, <kbd> and <script>: blanked where they end on this line, else to their end on a later one.
        line = line.replace(/<!--[^]*?-->/g, ' ').replace(/<(pre|code|kbd|script)\b[^>]{0,500}>[^]*?<\/\1\s*>/gi, ' ');
        const opened = /<!--|<(pre|code|kbd|script)\b[^>]{0,500}>/i.exec(line);
        if (opened !== null) {
            closing = opened[0] === '<!--' ? /-->/ : new RegExp(String.raw `</${opened[1]}\s*>`, 'i');
            line = line.slice(0, opened.index);
        }
        const definition = /^ {0,3}\[([^\]]{1,200})\]:\s*(\S+)/.exec(line);
        if (definition !== null) {
            definitions.push([definition[1].toLowerCase(), definition[2], line]);
            continue;
        }
        let plain = withoutCode(line);
        for (const [each] of plain.matchAll(badge))
            for (const [, ref] of each.matchAll(/\]\[([^\]]*)\]/g))
                pictured.add(ref.toLowerCase());
        for (const [each] of plain.matchAll(image))
            for (const [, ref] of each.matchAll(/\]\[([^\]]*)\]/g))
                pictured.add(ref.toLowerCase());
        plain = plain.replace(badge, ' ').replace(image, ' ').replace(/<(img|source)\b[^>]{0,2000}>/gi, ' ');
        found.push(...addressesIn(plain).map((link) => ({ link, line })));
    }
    for (const [name, address, line] of definitions)
        if (!pictured.has(name))
            found.push(...addressesIn(address).map((link) => ({ link, line })));
    return found;
}
/** Hosts whose links are code, packages, badges or a kind Align knows, never a team's own site. */
const NOT_SITES = /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|npmjs\.com|shields\.io|linear\.app|atlassian\.net|trello\.com|asana\.com|figma\.com|google\.com|notion\.so|notion\.site|slack\.com|discord\.com|discord\.gg)$/i;
/**
 * A link whose own text or host says it is the team's site, offered at its host, a hint like the rest:
 * its host begins staging., stage., demo., preview. or app.; or the words it is the link of (a Markdown
 * link's text, an HTML link's) say staging, production, live, demo, the app or our app. Never other
 * words on its line ("Inspired by this demo", "Postgres in production"). Nothing is opened.
 */
function siteAt(link, line) {
    let url;
    try {
        url = new URL(link);
    }
    catch {
        return null;
    }
    if (url.protocol !== 'https:' || NOT_SITES.test(url.hostname) || letsIn(url) !== null)
        return null;
    const byHost = /^(staging|stage|demo|preview|app)\./i.test(url.hostname);
    const said = /\b(staging|production|live|demo)\b|\b(the|our) app\b/i;
    return byHost || linkWords(line, link).some((words) => said.test(words)) ? { kind: 'site', address: `https://${url.host.toLowerCase()}` } : null;
}
/** The words `link` is the link of on `line`: a Markdown link's text, an HTML link's. */
function linkWords(line, link) {
    const words = [];
    for (const [, text, target] of line.matchAll(/\[([^\]]{1,200})\]\(\s*<?([^)\s>]+)/g))
        if (target.replace(/[.,;:!?*_]+$/, '') === link)
            words.push(text);
    for (const [, target, text] of line.matchAll(/<a\b[^>]{0,500}?href=["']([^"']+)["'][^>]{0,500}>([^<]{1,200})<\/a>/gi))
        if (target === link)
            words.push(text);
    return words;
}
/** Each https address that stands alone in `text`: one inside another address, as a redirect's, is not taken. */
const addressesIn = (text) => [...text.matchAll(/(?<![^\s<>()"'`[\]])https:\/\/[^\s<>()"'`\]]+/g)].filter(([link]) => !/\p{Cc}/u.test(link)).map(([link]) => link.replace(/[.,;:!?*_]+$/, ''));
/** Words of the shape of an issue key that are not one: a standard's or an encoding's name and number. */
const NOT_KEYS = new Set(['UTF', 'SHA', 'ISO', 'RFC', 'CVE', 'ES', 'HTTP', 'TLS', 'SSL', 'IPV', 'MD', 'PEP', 'COVID', 'X', 'V', 'WIP', 'AES', 'RSA']);
/**
 * The signs setup hands its agent of a tracker the team works in (FOUNDATION, "Resources from what the
 * team already uses"): an issue key that this person's commit subjects of the last 90 days and the
 * branches here name three times or more, and the repository's own remote, whose issues may be its
 * tracker. Read from git on this computer only; nothing is fetched or sent. The agent looks a sign up
 * with its own tools, if it has them, or leaves it.
 */
export function signsIn(root) {
    const signs = [];
    // A key is two letters, then up to eight letters or digits ("WEB2-11"), a dash and a number; never
    // one joined to a word before it ("MY_APP-12", "V2-0"). In a subject it counts only where it stands as
    // a reference: at the start, in brackets or parentheses, or after a trailer word (Refs, Fixes, Closes,
    // Resolves, See); so "GPT-4", "UTC-5" or "PHP-8" inside a sentence is no key. A branch name counts as one.
    const P = '([A-Za-z]{2}[A-Za-z0-9]{0,8})-(\\d{1,6})(?![A-Za-z0-9_])';
    const KEY = new RegExp(`(?<![A-Za-z0-9_])${P}`, 'g');
    const REFERENCES = [new RegExp(`^\\s*${P}`, 'g'), new RegExp(`[[(]\\s*${P}`, 'g'), new RegExp(`\\b(?:refs?|fix(?:es|ed)?|close[sd]?|resolve[sd]?|see)\\b:?\\s+${P}`, 'gi')];
    const referencesIn = (subject) => REFERENCES.flatMap((each) => [...subject.matchAll(each)]);
    const seen = new Map();
    const count = (text, fromSubject) => {
        const once = new Set();
        for (const [, prefix, number] of fromSubject ? referencesIn(text) : text.matchAll(KEY)) {
            const key = prefix.toUpperCase();
            if (NOT_KEYS.has(key))
                continue;
            const held = seen.get(key) ?? { times: 0, numbers: new Set(), capitals: false };
            if (!once.has(key))
                held.times += 1;
            once.add(key);
            held.numbers.add(String(Number(number)));
            if (fromSubject && prefix === key)
                held.capitals = true;
            seen.set(key, held);
        }
    };
    const given = gitOut(root, ['config', 'user.email'])?.trim() ?? '';
    if (given !== '') {
        const email = (/<([^>]*)>\s*$/.exec(gitOut(root, ['check-mailmap', `<${given}>`]) ?? '')?.[1] ?? given).toLowerCase();
        const since = Date.now() / 1000 - 90 * 24 * 60 * 60;
        for (const line of (gitOut(root, ['log', '--use-mailmap', '--no-merges', '--max-count=2000', '--format=%at %aE %s']) ?? '').split('\n')) {
            const [at, author, ...subject] = line.split(' ');
            if (Number(at) >= since && author?.toLowerCase() === email)
                count(subject.join(' '), true);
        }
    }
    // A prefix is a key only where the person wrote it in capitals in a commit subject; a branch name then
    // counts toward it, never toward another ("fix-1", "release-2"). A key is seen three times or more, with two numbers or more.
    for (const branch of (gitOut(root, ['for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads']) ?? '').split('\n')) {
        const once = new Set();
        for (const [, prefix, number] of branch.matchAll(KEY)) {
            const held = seen.get(prefix.toUpperCase());
            if (held === undefined || !held.capitals)
                continue;
            if (!once.has(prefix.toUpperCase()))
                held.times += 1;
            once.add(prefix.toUpperCase());
            held.numbers.add(String(Number(number)));
        }
    }
    const keys = [...seen].filter(([, each]) => each.capitals && each.times >= 3 && each.numbers.size >= 2);
    for (const [key, { times }] of keys.sort((a, b) => b[1].times - a[1].times || a[0].localeCompare(b[0])).slice(0, 3))
        signs.push({ kind: 'issue key', key, times });
    const remote = /^https:\/\/(github|gitlab)\.com\/(.+?)(?:\.git)?$/.exec(shownUrl(remoteOf(root)) ?? '');
    if (remote !== null)
        signs.push({ kind: 'remote issues', host: remote[1] === 'github' ? 'GitHub' : 'GitLab', project: remote[2] });
    return signs;
}
/**
 * The folders of this repository, one or two names deep, holding files this person committed in the
 * last 90 days that no place of it covers, most commits first, at most six: where a joining agent may
 * add places for its person's own work, and nowhere a teammate works. The person is the one git names
 * here (`user.email`). Their address is only ever an argument to git on this computer: it is in no
 * reply, log or entry, and is never sent.
 */
export function mineUncovered(root, board, repo) {
    const given = gitOut(root, ['config', 'user.email'])?.trim() ?? '';
    if (given === '')
        return [];
    // As .mailmap names the person, and in any case: git's own %aE is the mapped address.
    const email = (/<([^>]*)>\s*$/.exec(gitOut(root, ['check-mailmap', `<${given}>`]) ?? '')?.[1] ?? given).toLowerCase();
    // A shallow clone holds too little history to say whose a folder is: nothing is found, as the merge rule's "cannot tell".
    if (gitOut(root, ['rev-parse', '--is-shallow-repository'])?.trim() !== 'false')
        return [];
    // Each commit's own date is judged, so one old-dated commit hides none after it (git's --since stops
    // the walk there); names as they are, not quoted, so a folder named in any script is kept.
    const log = gitOut(root, ['-c', 'core.quotePath=false', 'log', '--use-mailmap', '--no-merges', '--max-count=5000', '--name-only', '--format=%x00%at %aE']);
    if (log === null)
        return [];
    const since = Date.now() / 1000 - 90 * 24 * 60 * 60;
    const places = board.places.filter((place) => place.resource === repo);
    const commits = new Map();
    for (const commit of log.split('\0').filter((each) => each.trim() !== '')) {
        const [head, ...files] = commit.split('\n');
        const [at, author] = head.split(' ');
        if (!(Number(at) >= since) || author?.toLowerCase() !== email)
            continue;
        const folders = new Set();
        for (const file of files.map((line) => line.trim()).filter((line) => line !== '')) {
            const names = file.split('/');
            if (names.length < 2 || !REPOSITORY.placesOf([file], places).includes(null))
                continue;
            folders.add(names.slice(0, names.length > 2 ? 2 : 1).join('/'));
        }
        for (const folder of folders)
            commits.set(folder, (commits.get(folder) ?? 0) + 1);
    }
    return [...commits].filter(([folder]) => existsSync(join(root, folder)))
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([folder, count]) => ({ folder, commits: count }));
}
/**
 * What git shows of the person's own recent work in this copy, for setup's now step (2026-12-18: an
 * agent with nothing to go on made one up): their commits of the last 90 days, by this copy's git user
 * with .mailmap, never a repository's first commit; changes not committed, but what setup writes; and a
 * branch other than the default one. A few words each; none where git shows nothing.
 */
export function recentWork(root) {
    const found = [];
    const given = gitOut(root, ['config', 'user.email'])?.trim() ?? '';
    if (given !== '') {
        const email = (/<([^>]*)>\s*$/.exec(gitOut(root, ['check-mailmap', `<${given}>`]) ?? '')?.[1] ?? given).toLowerCase();
        const since = Date.now() / 1000 - 90 * 24 * 60 * 60;
        const log = gitOut(root, ['log', '--use-mailmap', '--min-parents=1', '--max-parents=1', '--max-count=200', '--no-show-signature', '--format=%at%x09%aE%x09%s']) ?? '';
        const subjects = log.split('\n').flatMap((line) => {
            const [at = '', author = '', subject = ''] = line.split('\t');
            return Number(at) >= since && author.toLowerCase() === email && subject.trim() !== '' ? [subject.trim()] : [];
        });
        if (subjects.length > 0)
            found.push(`your person's commits ${subjects.slice(0, 3).map((each) => `"${each.slice(0, 80)}"`).join(', ')}`);
    }
    const changed = (gitOut(root, ['-c', 'core.quotePath=false', 'status', '--porcelain', '--untracked-files=normal']) ?? '').split('\n')
        .map((line) => line.slice(3).trim().replace(/^.* -> /, '')).filter((path) => path !== '' && !SETUP_FILES.includes(path));
    if (changed.length > 0)
        found.push(`changes not committed in ${[...new Set(changed.map((path) => path.split('/').slice(0, path.includes('/') ? -1 : 1).slice(0, 2).join('/')))].slice(0, 3).join(', ')}`);
    const branch = gitOut(root, ['symbolic-ref', '--quiet', 'HEAD'])?.trim().replace(/^refs\/heads\//, '') ?? '';
    const main = defaultBranch(root);
    if (branch !== '' && 'ref' in main && branch !== main.branch)
        found.push(`the branch "${branch.slice(0, 80)}"`);
    return found;
}
/**
 * Whether this copy holds changes not yet committed under these parts of a work, files not yet added
 * among them (`git status` for those paths only). A part list with no folder or file of its own, or
 * none, is the whole copy. Such a touch records no commit and is never called merged.
 */
export function uncommittedUnder(root, parts) {
    const given = parts.filter((part) => !part.startsWith('!'));
    const specs = given.length === 0 ? [] : [...given.map((part) => `:(glob)${part}`), ...parts.filter((part) => part.startsWith('!')).map((part) => `:(exclude,glob)${part.slice(1)}`)];
    return (gitOut(root, ['status', '--porcelain', '--untracked-files=all', ...(specs.length === 0 ? [] : ['--', ...specs])]) ?? '').trim() !== '';
}
/** A commit as the chat that claimed it sees it: its short id and its subject, read in this copy. */
export const commitSaid = (root, commit) => (gitOut(root, ['log', '-1', '--no-show-signature', '--format=%h "%s"', commit]) ?? commit.slice(0, 7)).trim();
