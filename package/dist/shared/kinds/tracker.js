import { PLAIN, plainPart, plainPlaceOf } from './plain.js';
export function ticket(text) {
    const m = /^([a-z0-9]+-\d+)(?:\s*:\s*(.+))?$/i.exec(text.trim());
    return m ? { key: m[1].toUpperCase(), title: m[2]?.trim() } : null;
}
export function linearIssue(text) {
    if (!/^https:\/\/(?:www\.)?linear\.app\//i.test(text))
        return null;
    let url;
    try {
        url = new URL(text);
    }
    catch {
        return null;
    }
    const [, workspace, kind, id] = url.pathname.split('/');
    const issue = id && ticket(id);
    return workspace && kind === 'issue' && issue && !issue.title
        ? { workspace: workspace.toLowerCase(), key: issue.key } : null;
}
export function listedTickets(part) {
    // Split only a list consisting entirely of keys, including older free-text check-ins.
    const list = part.trim().split(/\s*[,;&+]\s*|\s+and\s+/i);
    if (list.length && list.every(item => /^[a-z0-9]+-\d+$/i.test(item)))
        return [...new Set(list.map(item => item.toUpperCase()))];
    const issue = ticket(part);
    return issue ? [issue.key] : [];
}
export function ticketKeys(part, places) {
    const listed = listedTickets(part);
    if (listed.length)
        return listed;
    const title = part.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');
    const found = new Set();
    for (const place of places)
        for (const value of place.parts.slice(1)) {
            const item = ticket(value);
            if (item?.title?.normalize('NFC').toLowerCase().replace(/\s+/g, ' ') === title)
                found.add(item.key);
        }
    return [...found];
}
export const ticketPlaces = (key, places) => places.filter(place => place.parts.slice(1).some(value => ticket(value)?.key === key));
export function trackerArea(part, places) {
    return plainPlaceOf(part, places.map(p => ({ ...p, parts: p.parts.slice(0, 1) })));
}
// An area meets work on its issues. Two different issues never meet through their area.
function targets(part, places) {
    const area = trackerArea(part, places);
    if (area)
        return [{ part, key: 'area:' + area.id, areas: [area.id], whole: true }];
    const keys = ticketKeys(part, places);
    if (!keys.length || (keys.length > 1 && !listedTickets(part).length)) {
        return [{ part, key: 'part:' + plainPart(part), areas: [], whole: false }];
    }
    return keys.map(key => ({ part: key, key: 'ticket:' + key, areas: ticketPlaces(key, places).map(p => p.id), whole: false }));
}
export const TRACKER = {
    ...PLAIN,
    overlap(mine, theirs, places) {
        if (!mine.length || !theirs.length)
            return PLAIN.overlap(mine, theirs, places);
        const ours = mine.flatMap(p => targets(p, places));
        const shared = theirs.flatMap(p => targets(p, places)).filter(b => ours.some(a => a.key === b.key || ((a.whole || b.whole) && a.areas.some(id => b.areas.includes(id)))));
        return [...new Set(shared.map(b => b.part))];
    },
    placesOf(parts, places) {
        if (!parts.length)
            return [null];
        const all = parts.flatMap(part => targets(part, places));
        const ids = new Set(all.flatMap(item => item.areas));
        return [...places.filter(p => ids.has(p.id)).map(p => p.id), ...(all.some(item => !item.areas.length) ? [null] : [])];
    },
};
