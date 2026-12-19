// The plain kind: every resource that is not a repository, a tracker first. Align holds its title and
// address and never opens it, so where inside it is a part the agent names, and two pieces of work meet
// when they name the same part, or either names none. A part that names a place is stored as the
// place's id, resolved when it is written: a name is not an identity, and a place renamed, or a new one
// given its old name, never hides a meeting. A part that names no place stays a name. It holds nothing of git or files: it is what proves
// the core holds no repository.
import { LIMITS } from '../limits.js';
/** Parts are named freely, so "Billing epic" and "billing-epic" are one part. */
export const plainPart = (part) => part.normalize('NFC').toLowerCase().replace(/[\s_-]+/g, '');
/** The place a part is: by its id, else (a part that named no place when written) by its name now, else by one it had. */
export function plainPlaceOf(part, places) {
    const key = plainPart(part);
    return places.find((place) => place.id === part) ?? places.find((place) => place.parts.some((own) => plainPart(own) === key)) ??
        places.find((place) => place.was.some((own) => plainPart(own) === key));
}
/** The whole resource, said where a meeting has no part to name. */
const WHOLE = '*';
/**
 * Whether a query key carries a secret or lets someone in (a share key, an API key, a token, a password,
 * a signature, a session), by the parts of its name (split on `_`, `-`, `.`, any other sign and a change
 * of case), never by a word inside a part: `session` and `token` go, `sessions`, `tokenizer` and
 * `secretary` stay. `key` goes alone or after a word that makes it a credential (`api_key`, `accessKey`),
 * never as `sort_key`; `code` only alone. Removed from an address before it is kept, with the fragment,
 * which can hold a token too, and every `;jsessionid=` of its path. `author` and `authuser` say who, not
 * a secret. A secret inside a path, or inside another key's value (a redirect's), cannot be known
 * (docs/THREAT-MODEL.md).
 */
const SECRET_PARTS = new Set(['token', 'tokens', 'secret', 'secrets', 'password', 'passwd', 'pwd', 'pass', 'passcode', 'passphrase', 'signature', 'sig', 'jwt', 'session', 'sessionid', 'jsessionid', 'sid', 'credential', 'credentials', 'auth', 'bearer', 'otp', 'hmac', 'apikey', 'authkey', 'rlkey', 'resourcekey', 'invite', 'invitation']);
const KEY_AFTER = new Set(['api', 'access', 'secret', 'private', 'client', 'app', 'signing', 'share', 'sharing', 'resource', 'license', 'master', 'subscription', 'session', 'auth']);
const partsOf = (name) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((part) => part !== '');
export const isSecretKey = (name) => {
    const parts = partsOf(name);
    if (parts.length === 1 && (parts[0] === 'key' || parts[0] === 'code'))
        return true;
    return parts.some((part, i) => SECRET_PARTS.has(part) || (part === 'key' && i > 0 && KEY_AFTER.has(parts[i - 1])));
};
/** A removed key as a reply may name it: a plain name, never one that carries its value (`token%3D…`). */
const keyNamed = (name) => (/^[\w.-]{1,40}$/.test(name) ? name : 'a key that held a secret');
/** An address as it is kept: without its fragment, a path's session ids and the query keys that carry a secret; `removed` names what went. */
export function withoutSecrets(address) {
    let url;
    try {
        url = new URL(address);
    }
    catch {
        return { address, removed: [] };
    }
    const secret = [...new Set([...url.searchParams.keys()].filter(isSecretKey))];
    for (const name of secret)
        url.searchParams.delete(name);
    const removed = [...new Set(secret.map(keyNamed))];
    const session = /;jsessionid=[^/?#;]*/gi;
    if (session.test(url.pathname)) {
        url.pathname = url.pathname.replace(session, '');
        removed.push('jsessionid');
    }
    if (url.hash !== '')
        removed.push('#');
    url.hash = '';
    return { address: url.toString(), removed };
}
/** Query keys that only choose a view of the same thing, by host: dropped when two addresses are compared. */
const VIEW_KEYS = [
    [/(^|\.)figma\.com$/, ['node-id', 't']],
    [/(^|\.)notion\.(so|site)$/, ['pvs']],
    [/^(docs|drive)\.google\.com$/, ['usp', 'authuser']],
];
/**
 * The one id a kind's address carries that stays when the rest changes (a Notion page's id, whose words
 * before it follow the title; a Figma file's key; a Linear issue's key or project's id; a Google
 * document's or Drive file's id), or null where it carries none Align knows.
 */
function stableId(host, path, query) {
    const [a, b, c] = path;
    // GitHub names an owner and a repository whatever their case.
    if (host === 'github.com' && a !== undefined)
        return ['github.com', ...path.slice(0, 2).map((each) => each.toLowerCase()), ...path.slice(2)].join('/');
    // A Jira project by its key, whichever of its pages (a board, its issues) the address is.
    const projects = host.endsWith('.atlassian.net') && a === 'jira' ? path.indexOf('projects') : -1;
    if (projects > 0 && path[projects + 1] !== undefined)
        return `${host}/jira/projects/${path[projects + 1].toUpperCase()}`;
    if (/(^|\.)figma\.com$/.test(host) && ['file', 'design', 'proto', 'board', 'slides'].includes(a ?? '') && b !== undefined)
        return `figma.com/file/${b}`;
    const notion = /(^|\.)notion\.(so|site)$/.test(host) ? /([0-9a-f]{32})$/i.exec((path.at(-1) ?? '').replaceAll('-', '')) : null;
    if (notion !== null)
        return `notion.so/${notion[1].toLowerCase()}`;
    if (/(^|\.)linear\.app$/.test(host) && a !== undefined && c !== undefined) {
        if (b === 'issue')
            return `linear.app/${a.toLowerCase()}/issue/${c.toUpperCase()}`;
        if (b === 'team')
            return `linear.app/${a.toLowerCase()}/team/${c.toUpperCase()}`;
        const id = b === 'project' ? /([0-9a-f]{12})$/i.exec(c) : null;
        if (id !== null)
            return `linear.app/${a.toLowerCase()}/project/${id[1].toLowerCase()}`;
    }
    if (host === 'docs.google.com' || host === 'drive.google.com') {
        // /u/1/ names which signed-in account looks, not the file.
        const at = path[1] === 'u' && path[2] !== undefined ? [path[0], ...path.slice(3)] : [...path];
        const where = at.indexOf('d');
        if (where > 0 && at[where + 1] !== undefined)
            return `${host}/${at.slice(0, where).join('/')}/d/${at[where + 1]}`;
        if (at[0] === 'drive' && at.at(-2) === 'folders')
            return `${host}/drive/folders/${at.at(-1)}`;
        // Drive's older address of a file: open?id=<its id>.
        if (host === 'drive.google.com' && at[0] === 'open' && query.get('id') !== null)
            return `${host}/file/d/${query.get('id')}`;
    }
    return null;
}
/**
 * What an address is, to tell one resource from another (2026-12-18): the kind's own id where its
 * address carries one (`stableId`); else the address without its fragment, a trailing slash, `www.` or
 * the case of its host, its port and its query kept (but for the keys that only choose a view, and those
 * that carry a secret), the query's keys in one order. The path's case is kept, since the case of a
 * document's id tells two apart. What is stored is the address as given, less its secrets; this is only
 * how two are compared.
 */
export function addressIdentity(address) {
    let url;
    try {
        url = new URL(withoutSecrets(address).address);
    }
    catch {
        return address;
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const path = url.pathname.split('/').filter((each) => each !== '');
    const id = stableId(host, path, url.searchParams);
    if (id !== null)
        return id;
    const views = VIEW_KEYS.find(([pattern]) => pattern.test(host))?.[1] ?? [];
    const query = [...url.searchParams].filter(([name]) => !views.includes(name.toLowerCase())).map(([name, value]) => `${name}=${value}`).sort();
    return `${host}${url.port === '' ? '' : `:${url.port}`}/${path.join('/')}${query.length === 0 ? '' : `?${query.join('&')}`}`;
}
const sameResource = (a, b) => addressIdentity(a) === addressIdentity(b);
export const PLAIN = {
    partProblem(part) {
        if (typeof part !== 'string' || part.length > LIMITS.path)
            return `must be a name of at most ${LIMITS.path} characters`;
        if (/[\p{Cc}\p{Cs}]/u.test(part))
            return 'must be one line';
        return plainPart(part) === '' ? 'must name something' : null;
    },
    overlap(mine, theirs, places) {
        if (theirs.length === 0)
            return [WHOLE];
        if (mine.length === 0)
            return [...theirs];
        // A part is the place it is, by id: work named before a rename meets work after it, and a new place
        // with a former name is another place.
        const keyOf = (part) => {
            const place = plainPlaceOf(part, places);
            return place === undefined ? `part:${plainPart(part)}` : `place:${place.id}`;
        };
        const ours = new Set(mine.map(keyOf));
        return theirs.filter((part) => ours.has(keyOf(part)));
    },
    placesOf(parts, places) {
        if (parts.length === 0)
            return [null];
        const found = new Set();
        let elsewhere = false;
        for (const part of parts) {
            const place = plainPlaceOf(part, places);
            if (place === undefined)
                elsewhere = true;
            else
                found.add(place.id);
        }
        return [...places.filter((place) => found.has(place.id)).map((place) => place.id), ...(elsewhere ? [null] : [])];
    },
    sameAddress: sameResource,
};
