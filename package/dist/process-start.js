import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
/** When a process started, as an ISO time, or null where that cannot be found out (no `ps -o lstart`). Tells a process from a later one given its number. */
export function processStart(pid) {
    const found = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });
    const time = found.status === 0 ? Date.parse(`${found.stdout.trim()} UTC`) : NaN;
    return Number.isNaN(time) ? null : new Date(time).toISOString();
}
const LINUX_MARKER = /^linux:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}:\d+$/;
// Linux /proc/<pid>/stat field 22 is measured from boot. Field 2 can contain spaces and ')'.
export function linuxLockStart(stat, boot) {
    const end = stat.lastIndexOf(')');
    if (end < 0)
        return null;
    const ticks = stat.slice(end + 1).trim().split(/\s+/)[19];
    const marker = 'linux:' + boot + ':' + ticks;
    return LINUX_MARKER.test(marker) ? marker : null;
}
/** A lock must never depend on changes to the system clock on Linux. */
export function lockStart(pid) {
    if (process.platform !== 'linux')
        return processStart(pid);
    try {
        return linuxLockStart(readFileSync('/proc/' + pid + '/stat', 'utf8'), readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim());
    }
    catch {
        return null;
    }
}
/** An unavailable or incomparable marker leaves the lock held. */
export function reusedPid(recorded, live) {
    if (LINUX_MARKER.test(live))
        return LINUX_MARKER.test(recorded) && recorded !== live;
    const start = Date.parse(recorded);
    // ps reports wall-clock seconds. Small differences do not prove PID reuse.
    return Number.isFinite(start) && new Date(start).toISOString() === recorded && Date.parse(live) > start + 2000;
}
