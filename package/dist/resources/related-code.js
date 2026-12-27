// One advisory hint, using only this board's decrypted map. Never scan a
// neighboring checkout or turn a possible dependency into a path overlap.
import { REPOSITORY, lineOfChat, quoted, termsOf } from '../shared/index.js';
import { addressBook } from '../delivery.js';
// Older check-ins can contain prose as a repository part. Only suggest a
// concrete relative filename. Reading shared startup files gives no topic signal.
export function concreteFile(part) {
    return !/(^|\/)(?:AGENTS|CLAUDE|README|HANDOFF)\.md$/i.test(part) &&
        !/^(?:[a-z]:|[\\/])|(?:^|\/)\.{1,2}(?:\/|$)|[,;*?!]/i.test(part) &&
        /(?:^|\/)(?:[^/]+\.[\w-]+|Dockerfile|Makefile)$/.test(part);
}
// Filename evidence needs two feature words. Ignore common implementation
// terms such as the shared suffix in OrderService and PaymentService.
const generic = new Set('api app base build change check client code common component config controller data default doc error file fix handler helper id index integration key lib main manager mock model new page provider read repo request response route screen server service shared spec state store support test type ui unit update util view workflow'.split(' '));
const words = (s) => [...termsOf(s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2'))]
    .filter(t => !generic.has(t) && /\p{L}/u.test(t));
const files = (paths) => paths.filter(p => concreteFile(p) && !/\.(md|lock)$/i.test(p));
const mappedPaths = (paths) => [...files(paths), ...paths.filter(p => /^[^!*?]+\/\*\*$/.test(p))];
const basename = (path) => path.slice(path.lastIndexOf('/') + 1);
const fileWords = (file) => words(basename(file).replace(/\.[^.]+$/, ''));
// Avoid reading "shop" in "workshop" as a reference to a repository.
function mentions(text, name) {
    if (!name)
        return false;
    const part = /[\p{L}\p{N}_/-]/u;
    for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) {
        if (!part.test(text[i - 1] ?? '') && !part.test(text[i + name.length] ?? ''))
            return true;
    }
    return false;
}
// Both descriptions must quote the same interface, including the HTTP
// method. Never infer a contract from free prose or a shared route parameter.
function interfaces(place) {
    return [...place.about.matchAll(/`((?:(?:GET|POST|PUT|PATCH|DELETE) \/[\w{}:/.-]+|[a-zA-Z][\w.-]*))`/g)]
        .map(m => m[1]).filter(s => s.length <= 64 && !s.includes('//'));
}
// A route such as GET /orders/{id} needs more than "orders" in the
// intent. Look for a second feature word the two descriptions agree on.
const explicitRoute = /\b(?:GET|POST|PUT|PATCH|DELETE) \//i;
function strength(key, a, b, intent, wanted) {
    const topic = words(key.replace(/^[A-Z]+ /, '').replace(/\{[^}]*\}|:[\w]+/g, ''));
    if (mentions(intent, key) && (topic.length || key.includes(' ')))
        return 3;
    if (!topic.length)
        return 0;
    // An explicit method or a longer identifier overrides fuzzy topic words.
    if (explicitRoute.test(intent) || intent.includes(key))
        return 0;
    if (!topic.every(w => wanted.has(w)))
        return 0;
    if (topic.length >= 2)
        return 2;
    const feature = (place) => words(place.about.replace(/`[^`]*`/g, ' '));
    const shared = feature(a).filter(w => w !== topic[0] && w !== 'via' && wanted.has(w));
    return feature(b).some(w => shared.includes(w)) ? 1 : 0;
}
function choose(links, similar) {
    if (!links.length) {
        if (similar.length !== 1)
            return;
        const { place, file } = similar[0];
        return { places: [place], file };
    }
    const best = links.sort((a, b) => b.score - a.score)[0];
    const targets = new Set();
    for (const { key, to, score } of links) {
        if (score < best.score)
            break;
        if (to.resource !== best.to.resource || key !== best.key)
            return;
        targets.add(to);
    }
    return { places: [...targets], key: best.key, from: best.from };
}
export function relatedCode(board, work, me, intent) {
    const repos = new Map(board.resources.filter(r => r.kind === 'repository').map(r => [r.id, r.title]));
    if (repos.size < 2)
        return;
    const current = new Set(work.where.map(t => t.resource));
    const wanted = new Set(words(intent));
    const local = [];
    const sources = [];
    for (const touch of work.where) {
        if (!repos.has(touch.resource))
            continue;
        const paths = mappedPaths(touch.parts);
        if (!paths.length)
            continue;
        local.push(...files(paths).map(fileWords));
        const here = board.places.filter(p => p.resource === touch.resource);
        const ids = REPOSITORY.placesOf(paths, here);
        for (const from of here)
            if (ids.includes(from.id)) {
                for (const key of interfaces(from))
                    sources.push({ key, from });
            }
    }
    if (!local.length && !sources.length)
        return;
    // Older maps have no recorded links. Require the same leading compound
    // in two filenames, or an identifier in the intent and a mapped file.
    const identifiers = local.length ? (intent.match(/\b\w+(?:[._-]\w+)+\b/g) ?? []).map(words) : [];
    const clues = new Set([...local, ...identifiers].filter(([a, b]) => a && b && wanted.has(a) && wanted.has(b))
        .map(([a, b]) => a + ' ' + b));
    if (!sources.length && !clues.size)
        return;
    const links = [];
    const similar = [];
    for (const to of board.places) {
        if (current.has(to.resource) || !repos.has(to.resource))
            continue;
        if (sources.length) {
            const target = interfaces(to);
            for (const { key, from } of sources) {
                if (!target.includes(key) || !mentions(from.about, repos.get(to.resource)) || !mentions(to.about, repos.get(from.resource)))
                    continue;
                const score = strength(key, from, to, intent, wanted);
                if (score)
                    links.push({ key, from, to, score });
            }
        }
        if (clues.size && !links.length && !explicitRoute.test(intent)) {
            const file = files(to.parts).find(path => clues.has(fileWords(path).slice(0, 2).join(' ')));
            if (file)
                similar.push({ place: to, file });
        }
    }
    const match = choose(links, similar);
    if (!match)
        return;
    const place = match.places[0];
    const others = board.places.filter(p => p.resource === place.resource);
    const peers = addressBook(board, lineOfChat(board, me.member, me.session)).filter(agent => agent.state === 'at work' && agent.open.some(w => w.where.some(t => {
        if (t.resource !== place.resource)
            return false;
        if ('file' in match)
            return t.parts.includes(match.file);
        const ids = REPOSITORY.placesOf(mappedPaths(t.parts), others);
        return match.places.some(p => ids.includes(p.id) && strength(match.key, match.from, p, w.intent, new Set(words(w.intent))));
    })));
    const hint = peers.length === 1 ? ` · active peer, ask if needed to ["agent:${peers[0].entry.id}"]` : '';
    const evidence = 'file' in match ? 'similar file ' + quoted(basename(match.file)) : 'mapped interface ' + quoted(match.key);
    const label = match.places.length === 1 ? ' > ' + place.name : ' (' + match.places.length + ' Places)';
    const id = match.places.length === 1 ? place.id : place.resource;
    return { resource: place.resource, line: `repository ${quoted(repos.get(place.resource) + label)} · ${evidence} · find with id ${id}${hint}` };
}
