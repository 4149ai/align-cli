import { linearIssue, listedTickets, ticketKeys, ticketPlaces, trackerArea } from '../shared/index.js';
function workspace(address) {
    return address?.match(/^https:\/\/(?:www\.)?linear\.app\/([^/?#]+)\//i)?.[1]?.toLowerCase();
}
// Use only a mapped workspace and a canonical issue key. Do not echo the
// title slug, query parameters or fragment from a pasted link.
export function issueLink(address, key) {
    const space = workspace(address);
    return space && /^[a-z0-9_-]+$/.test(space) && /^[A-Z0-9]+-\d+$/.test(key)
        ? `https://linear.app/${space}/issue/${key}` : undefined;
}
// A Linear URL identifies its workspace, not its project. Prefer a mapped key.
// Only infer the tracker for a bare URL when the workspace has a single tracker.
export function issueTarget(board, name) {
    const url = linearIssue(name);
    const candidates = board.resources.filter(r => r.kind === 'tracker' && (!url || workspace(r.address) === url.workspace));
    const mapped = candidates.filter(r => {
        const places = board.places.filter(p => p.resource === r.id);
        const keys = url ? [url.key] : ticketKeys(name, places);
        return keys.length > 0 && keys.every(key => ticketPlaces(key, places).length);
    });
    const choices = mapped.length || !url ? mapped : candidates;
    if (!choices.length)
        return null;
    if (choices.length > 1)
        return { unclear: choices.map(r => ({ id: r.id, title: r.title, what: 'resource' })) };
    return { resource: choices[0].id, place: undefined, issue: true };
}
export function trackerParts(board, id, part) {
    const places = board.places.filter(p => p.resource === id);
    const area = trackerArea(part, places);
    if (area)
        return [area.id];
    if (part.includes('://')) {
        const url = linearIssue(part);
        if (!url || url.workspace !== workspace(board.resources.find(r => r.id === id)?.address)) {
            return 'Give a Linear issue URL from this tracker’s workspace or an issue key.';
        }
        return [url.key];
    }
    const keys = ticketKeys(part, places);
    if (keys.length > 1 && !listedTickets(part).length)
        return 'More than one issue has that title. Name it by its key.';
    return keys.length ? keys : [part];
}
