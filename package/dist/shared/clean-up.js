// Cleaning up: the blobs that no longer count, which their
// writer, or the board's owner, deletes so that what is kept for good does not grow with edits and
// removals. One list for every reader that cleans up: the client and the site. The site's
// own copy (`web/src/logic/clean-up.ts`) reads the same and is to be replaced by this one by
// an S push; a U push does not edit the site.
//
// Only a reader that holds the whole board may ask, with nothing in it that did not open: one that
// holds part of a board must not take "I cannot see it" for "it is gone". The caller holds that; this
// is given the entries it opened.
import { mayRemove, newestFirst, profileMember } from './board.js';
/** What a `removed` can take away. */
const THINGS = new Set(['rule', 'place', 'resource', 'note']);
/** Of these, every one but the newest no longer counts, whoever wrote it. */
const NEWEST_ONLY = new Set(['board-name', 'board-about', 'board-colour', 'board-avatars', 'rule-order']);
/**
 * The ids of the blobs that no longer count and that `uid` may delete: its own, and, with `anyone`,
 * anyone's when `uid` owns the board (the site; a linked computer deletes only its own, since the
 * relay lets the owner delete another's blob only on the site). `membersAsOf` is the relay's time the
 * member list was read: a profile reads as a member's who left only by a list read after its newest
 * blob. A removal whose thing is gone is listed only once the thing is gone, never in the same sweep
 * as the thing, so that no reader meets the removal gone while the thing is still there.
 */
export function noLongerCounting(entries, members, uid, { membersAsOf, anyone }) {
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const owner = members.find((member) => member.level === 'owner')?.uid ?? null;
    const listed = new Set(members.map((member) => member.uid));
    // Without the member list in hand, every profile would read as a member's who left.
    if (!listed.has(uid))
        return [];
    const newestBy = new Map();
    for (const entry of entries) {
        // A teammate's assignment can arrive before the new member list.
        const members = entry.t === 'member-roles' ? [entry.author.member, entry.forMember] : [entry.author.member];
        for (const member of members) {
            if (entry.changed > (newestBy.get(member) ?? ''))
                newestBy.set(member, entry.changed);
        }
    }
    const left = (member) => !listed.has(member) && membersAsOf !== null && (newestBy.get(member) ?? '') < membersAsOf;
    const out = new Set();
    const groups = (key) => {
        const found = new Map();
        for (const entry of entries) {
            const k = key(entry);
            if (k !== null)
                found.set(k, [...(found.get(k) ?? []), entry]);
        }
        return found.values();
    };
    for (const entry of entries) {
        if (entry.t === 'removed') {
            const thing = byId.get(entry.of);
            // A thing a removal from someone who may names; the removal itself once its thing is gone.
            if (thing === undefined)
                out.add(entry.id);
            else if (THINGS.has(thing.t) && mayRemove(entry, thing))
                out.add(thing.id);
        }
        // An edit whose thing is gone.
        if (entry.t === 'edit' && !byId.has(entry.of))
            out.add(entry.id);
        // The profile of an account that is no longer a member.
        if ((entry.t === 'member' || entry.t === 'member-roles') && left(profileMember(entry)))
            out.add(entry.id);
    }
    // Of the board's names, about lines, colours, avatar styles and orders of the rules, every one but the newest.
    for (const group of groups((entry) => (NEWEST_ONLY.has(entry.t) ? entry.t : null)))
        for (const old of [...group].sort(newestFirst).slice(1))
            out.add(old.id);
    // Of two entries where a member may have one, a profile or an edit of one thing, the older.
    for (const group of groups((entry) => {
        if (entry.t === 'member' || entry.t === 'member-roles')
            return `member ${profileMember(entry)}`;
        return entry.t === 'edit' ? `edit ${entry.author.member} ${entry.of}` : null;
    })) {
        for (const old of [...group].sort(newestFirst).slice(1))
            out.add(old.id);
    }
    return [...out].filter((id) => {
        const entry = byId.get(id);
        return entry !== undefined && (entry.author.member === uid || (anyone && owner === uid));
    }).sort();
}
