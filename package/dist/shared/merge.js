// The one way two copies of a blob are merged, by the client's store and the site's alike
// (TYPES.md, section 2, "Reading"). A page read twice, or two pages out of order, change nothing.
/** How long before a time a reader asks from: a slow write can land behind a faster one. */
export const SLACK_MS = 5 * 60_000;
/**
 * Merges what arrived, in the order it arrived, into what is held, and returns a new map. Of two
 * copies of one id, the later `updatedAt` stays. At the same `updatedAt`, a marker (`gone`) wins over
 * a copy, and of two copies, or two markers, the one that arrived later: the relay moves `updatedAt`
 * on every write, so two copies at one `updatedAt` differ only in `expiresAt`, restamped when the
 * board's window changed. A marker is kept in place of its entry, so that an older copy arriving late
 * is refused. What has expired by `now`, the relay's time, is dropped, markers included.
 *
 * `whole`: what arrived is a read of everything, every page of it, and replaces what is held: it
 * starts from nothing and never merges into an old copy, so a blob the relay no longer lists is gone.
 */
export function merge(held, arrived, now, whole = false) {
    const out = whole ? new Map() : new Map(held);
    for (const copy of arrived) {
        const before = out.get(copy.id);
        if (before !== undefined && (before.updatedAt > copy.updatedAt || (before.updatedAt === copy.updatedAt && before.gone && !copy.gone)))
            continue;
        out.set(copy.id, copy);
    }
    for (const [id, copy] of out)
        if (copy.expiresAt !== null && copy.expiresAt <= now)
            out.delete(id);
    return out;
}
/** The copies that are entries: markers taken out. */
export const present = (held) => [...held.values()].filter((copy) => !copy.gone);
/** The time to ask from: the latest held, less the slack. Nothing held: read everything. */
export function askFrom(held) {
    let latest = null;
    for (const copy of held.values())
        if (latest === null || copy.updatedAt > latest)
            latest = copy.updatedAt;
    return latest === null ? null : new Date(Date.parse(latest) - SLACK_MS).toISOString();
}
/**
 * Whether to read everything again: when nothing is held; when the board's window differs from the
 * one held (changing it restamps every `expiresAt` without moving `updatedAt`); when the relay
 * answered `read-again`. Nothing else, and never on a clock. What it reads goes to `merge` as `whole`.
 */
export const readEverything = (state) => state.holding === 0 || state.window !== state.boardWindow || state.readAgain;
