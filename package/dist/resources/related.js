// Search only this board's decrypted map and completed work. Suggestions never enter
// work.where, routing, overlap, or citations unless the agent explicitly acts on them.
import { some, quoted, oneLine, addressIdentity, linearIssue, termsOf, ticket, listedTickets, partSaid, newestFirst } from '../shared/index.js';
import { issueLink, issueTarget } from './issues.js';
// Older check-ins can contain prose as a repository part. Only suggest a
// concrete relative filename. Reading shared startup files gives no topic signal.
function concreteFile(part) {
    return !/(^|\/)(?:AGENTS|CLAUDE|README|HANDOFF)\.md$/i.test(part) &&
        !/^(?:[a-z]:|[\\/])|(?:^|\/)\.{1,2}(?:\/|$)|[,;*?!]/i.test(part) &&
        /(?:^|\/)(?:[^/]+\.[\w-]+|Dockerfile|Makefile)$/.test(part);
}
export function relatedResources({ board, work, whole }) {
    const title = 'RELATED RESOURCES · If relevant and authorized, read now and check in with on + verified. No access? Use find with kind resources and on.';
    if (!work || work.state !== 'working')
        return { title, lines: [] };
    // Resolve URLs separately. A foreign workspace or an old slug must never
    // become a bare issue key or a bag of words on this board.
    const urls = [];
    const prose = work.intent.replace(/https?:\/\/[^\s<>"']+/gi, url => {
        urls.push(url.replace(/[.,;)\]]+$/, ''));
        return ' ';
    });
    const wanted = termsOf(prose);
    // Rank explicit issues and addresses first, then shared files or tickets,
    // then word matches. Several explicit keys can belong to the same tracker.
    const links = new Set(urls.map(addressIdentity));
    const exact = new Map();
    for (const value of [...urls, ...(prose.match(/\b[a-z0-9]+-\d+\b/gi) ?? [])]) {
        const key = linearIssue(value)?.key ?? ticket(value)?.key;
        if (!key)
            continue;
        const target = issueTarget(board, value);
        if (!target || 'unclear' in target)
            continue;
        const keys = exact.get(target.resource) ?? new Set();
        keys.add(key);
        exact.set(target.resource, keys);
    }
    const matches = new Map();
    const resources = new Map(board.resources.map(r => [r.id, r]));
    const current = new Map(work.where.map(t => [t.resource, t]));
    const kinds = new Set();
    function offer(resource, part, score, reason) {
        if (!score || current.has(resource.id))
            return;
        const keys = exact.get(resource.id);
        if (keys && !keys.has(part))
            return;
        const id = keys ? resource.id + ':' + part : resource.id;
        if (score <= (matches.get(id)?.score ?? 0))
            return;
        const name = part ? resource.title + ' > ' + part : resource.title;
        const issue = resource.kind === 'tracker' && ticket(part);
        const url = issue ? issueLink(resource.address, issue.key) : resource.address;
        const link = url && url.length <= 120 ? oneLine(url) : `find with id ${resource.id}`;
        matches.set(id, { score, line: `${resource.kind} ${quoted(name)} · ${reason} · ${link}` });
    }
    // A single product name should not light up all the links that mention it.
    const common = (terms) => [...terms].filter(word => wanted.has(word));
    const score = (name, about = '') => {
        const label = termsOf(name);
        const full = label.size > 0 && [...label].every(word => wanted.has(word));
        const shared = common(termsOf(name + ' ' + about)).length;
        return full ? Math.min(shared + 2, 8) : shared >= 2 ? Math.min(shared, 6) : 0;
    };
    for (const r of board.resources) {
        if (r.kind === 'repository' || current.has(r.id))
            continue;
        kinds.add(r.kind);
        for (const key of exact.get(r.id) ?? [])
            offer(r, key, 30, 'issue key');
        if (r.address && links.has(addressIdentity(r.address)))
            offer(r, '', 25, 'link match');
        offer(r, '', score(r.title), 'title match');
        const parts = new Map();
        for (const place of board.places) {
            if (place.resource !== r.id)
                continue;
            const placeScore = score(place.name, place.about);
            if (placeScore)
                parts.set(place.name, { strength: placeScore, reason: 'place match' });
            if (r.kind !== 'tracker')
                continue;
            for (const value of place.parts.slice(1)) {
                const item = ticket(value);
                if (!item?.title)
                    continue;
                const strength = score(item.title);
                if (strength && strength + 1 > (parts.get(item.key)?.strength ?? 0))
                    parts.set(item.key, { strength: strength + 1, reason: 'issue title' });
            }
        }
        // Do not choose between equally plausible issues or document sections.
        const [best, next] = [...parts].sort((a, b) => b[1].strength - a[1].strength);
        if (best && best[1].strength !== next?.[1].strength)
            offer(r, best[0], best[1].strength, best[1].reason);
    }
    // Only direct co-use. A shared file or ticket is specific. For a document or
    // broader area, also require matching intent. Never link through a whole tracker.
    const recent = board.agents.flatMap(agent => agent.work).filter(w => w.state === 'finished' && w.checkedOut && !w.joinedInto && w.where.length > 1 &&
        w.where.some(t => current.has(t.resource))).sort(newestFirst).slice(0, 100);
    const parts = (t) => {
        const kind = resources.get(t.resource)?.kind;
        if (kind === 'repository')
            return t.parts.filter(concreteFile);
        if (kind !== 'tracker')
            return t.parts;
        return t.parts.flatMap(part => {
            const keys = listedTickets(part);
            return keys.length ? keys : [part];
        });
    };
    for (const prior of recent) {
        const shared = common(termsOf(prior.intent)).length;
        let strength = 0;
        for (const t of prior.where) {
            const here = current.get(t.resource);
            if (!here)
                continue;
            const kind = resources.get(t.resource)?.kind;
            const mine = parts(here);
            for (const part of parts(t)) {
                if (!mine.includes(part) || /[*?!]/.test(part))
                    continue;
                if (kind === 'repository' || (kind === 'tracker' && ticket(part)))
                    strength = 12;
                else if (shared >= 2 && !strength)
                    strength = 3;
            }
        }
        if (!strength)
            continue;
        for (const t of prior.where) {
            const resource = resources.get(t.resource);
            if (!resource || current.has(t.resource))
                continue;
            const part = parts(t).find(p => !/[*?!]/.test(p) && !p.includes('://'));
            if (!part)
                continue;
            const label = partSaid(board, resource.id, part);
            offer(resource, label, strength + Math.min(shared, 4), `used together, find work by id ${prior.id}`);
        }
    }
    if (whole && !matches.size && kinds.size)
        return {
            title: 'BOARD DIRECTORY',
            lines: [`For context beyond this work, find with kind resources lists links and places. Kinds here: ${some([...kinds], 4)}.`],
        };
    const lines = [...matches.values()].sort((a, b) => b.score - a.score).map(match => match.line);
    return { title, lines, most: 3, rest: 'find with kind resources lists the board’s resources.' };
}
