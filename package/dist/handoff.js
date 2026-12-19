import { LIMITS } from './shared/index.js';
import { git } from './paths.js';
import { branchOf } from './resources/repository.js';
/** What a ready recorded on a repository touch: kept whole on one work, never split. */
const RECORD = ['readySha', 'readyBase', 'readyChange', 'readyChanges', 'pr', 'mergedIn'];
const recordOf = (facts) => Object.fromEntries(RECORD.flatMap((key) => (facts?.[key] === undefined ? [] : [[key, facts[key]]])));
export const withoutRecord = (facts) => Object.fromEntries(Object.entries(facts ?? {}).filter(([key]) => !RECORD.includes(key)));
// Compute the union before writing anything. A whole document subsumes its sections.
// The older start and the descendant tip preserve commit history across a handoff.
export function joinWhere(mine, theirs, { earliest, at, rootOf, titled }) {
    const joined = mine.map((touch) => ({ ...touch, parts: [...touch.parts] }));
    let room = LIMITS.workPaths - joined.reduce((sum, touch) => sum + touch.parts.length, 0);
    for (const touch of theirs) {
        let same = joined.find((each) => each.resource === touch.resource);
        const earlier = earliest.get(touch.resource);
        const theirsEarlier = earlier === undefined || at < earlier;
        if (theirsEarlier)
            earliest.set(touch.resource, at);
        if (same === undefined) {
            if (joined.length >= LIMITS.touches)
                return { blocked: 'more than ' + LIMITS.touches + ' resources' };
            joined.push(same = { ...touch, parts: [] });
        }
        else if (same.parts.length === 0 || touch.parts.length === 0) {
            // On a tracker or document no parts means the entire resource.
            room += same.parts.length;
            same.parts.length = 0;
            continue;
        }
        const fresh = touch.parts.filter((part) => !(same?.parts.includes(part) ?? false));
        room -= fresh.length;
        same.parts.push(...fresh);
        if (same.repository === undefined && touch.repository === undefined)
            continue;
        const a = same.repository;
        const b = touch.repository;
        const ra = recordOf(a);
        const rb = recordOf(b);
        let record = ra.readySha !== undefined ? ra : rb;
        const root = rootOf(touch.resource);
        if (ra.readySha !== undefined && rb.readySha !== undefined && ra.readySha !== rb.readySha) {
            const descends = (from, to) => root !== null && git(root, 'merge-base', '--is-ancestor', from, to) !== null;
            if (descends(ra.readySha, rb.readySha))
                record = rb;
            else if (!descends(rb.readySha, ra.readySha)) {
                return { blocked: "independent commits " + ra.readySha.slice(0, 7) + " and " + rb.readySha.slice(0, 7) + " in " + titled(touch.resource) };
            }
        }
        const start = (theirsEarlier ? b?.startSha ?? a?.startSha : a?.startSha ?? b?.startSha);
        // The branch the kept commit is on, as at ready (`factsAt`); else the branch of the work it came from.
        const branch = (record.readySha !== undefined && root !== null ? branchOf(root, record.readySha) : undefined) ?? (record === rb ? b?.branch : a?.branch);
        same.repository = { ...withoutRecord(b), ...withoutRecord(a), ...(start === undefined ? {} : { startSha: start }), ...(branch === undefined ? {} : { branch }), ...record };
    }
    return room < 0 ? { blocked: 'more than ' + LIMITS.workPaths + ' paths' } : { where: joined };
}
