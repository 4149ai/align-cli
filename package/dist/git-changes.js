import { createHash } from 'node:crypto';
/**
 * Parse Git's --raw --no-abbrev --no-renames output. The work's base-to-tip diff has no
 * header. A log has one header per commit. Reject unexpected formats rather than compare
 * a partial change. Sorting avoids differences in a user's diff.orderFile.
 */
export function changeIds(raw) {
    const result = [];
    let commit = '';
    const files = [];
    const finish = () => {
        if (files.length === 0)
            return;
        const id = createHash('sha256').update(files.sort().join('\n')).digest('hex');
        result.push([id, commit]);
        files.length = 0;
    };
    for (const line of raw.split('\n')) {
        if (!line)
            continue;
        if (/^commit [0-9a-f]{40,64}$/.test(line)) {
            finish();
            commit = line.slice('commit '.length);
        }
        else if (/^:[0-7]{6} [0-7]{6} [0-9a-f]{40,64} [0-9a-f]{40,64} [AMDT]\t./.test(line)) {
            files.push(line);
        }
        else
            return null;
    }
    finish();
    return result;
}
/** Both lists are newest first. Require distinct commits in order, including repeated changes. */
export function replayedIn(commits, ids, changes) {
    if (!changes?.length)
        return null;
    let newest = null;
    let index = 0;
    for (const commit of commits) {
        if (ids[commit] !== changes[index])
            continue;
        newest ??= commit;
        if (++index === changes.length)
            return newest;
    }
    return null;
}
