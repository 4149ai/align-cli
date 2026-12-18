// A host of the idle wake that runs apart from any chat (Antigravity's sidecar) leaves a mark in
// ~/.align each time it looks, so that `align wake` and `align status` say whether it is running, and
// never claim a wake nobody is there to make. The mark holds a time and whether the host was given
// what it needs; nothing else.
import { join } from 'node:path';
import { readJson, writeJson } from './home.js';
const FILE = 'wake-hosts.json';
/** Seen within this, a host counts as running: three of its 30-second steps. */
export const HOST_FRESH_MS = 90_000;
const marks = (home) => {
    const kept = readJson(join(home, FILE));
    return typeof kept === 'object' && kept !== null && !Array.isArray(kept) ? kept : {};
};
/** Says that the host for a product's wake is running now, and what it lacks to wake anything (null: nothing). Never fails its caller. */
export function markHost(home, product, missing, now = new Date()) {
    try {
        writeJson(join(home, FILE), { ...marks(home), [product]: { seen: now.toISOString(), ready: missing === null, ...(missing === null ? {} : { missing }) } });
    }
    catch { /* the next step tries again */ }
}
/** The host's last mark for a product, or null when none was ever left. */
export function hostSeen(home, product) {
    const mark = marks(home)[product];
    return typeof mark?.seen === 'string' && typeof mark.ready === 'boolean'
        ? { seen: mark.seen, ready: mark.ready, ...(typeof mark.missing === 'string' ? { missing: mark.missing } : {}) } : null;
}
