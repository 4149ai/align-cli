// A computer's account numbers are local, stable and never recycled. Only
// additional links need a directory. The first device stays where older
// installations keep it. Changing the default never rewrites a board binding.
import { join } from 'node:path';
import { existsSync, rmSync } from 'node:fs';
import { isId, quoted } from './shared/index.js';
import { MISSING, Problem, accountOf, boardsHeld, deviceOf, homeAt, readJson, saveAccount, saveDevice, where, withLock } from './home.js';
import { me, Refused } from './relay.js';
const file = (home) => join(home.root, 'accounts.json');
export const adding = (home) => homeAt(join(home.root, 'accounts', 'linking'));
export function profile(home, number) {
    return number === 1 ? home : homeAt(join(home.root, 'accounts', String(number)));
}
export function registry(home) {
    const data = readJson(file(home));
    if (data === MISSING) {
        if (existsSync(join(home.root, 'accounts')))
            throw new Problem('Restore ~/.align/accounts.json before using linked accounts.');
        return null;
    }
    const r = data;
    const valid = (n) => Number.isSafeInteger(n) && n >= 1 && n <= r.uids.length;
    if (!r || typeof r.relay !== 'string' || !r.relay || !Array.isArray(r.uids) || !r.uids.every(uid => typeof uid === 'string' && uid) ||
        new Set(r.uids).size !== r.uids.length || !valid(r.preferred) || !r.boards ||
        typeof r.boards !== 'object' || Array.isArray(r.boards) || !Object.entries(r.boards).every(([id, n]) => isId(id) && valid(n))) {
        throw new Problem('Cannot read linked accounts. Restore ~/.align/accounts.json before continuing.');
    }
    return r;
}
function change(home, update) {
    withLock(file(home), lock => {
        const uid = accountOf(home);
        const device = deviceOf(home);
        const r = registry(home) ?? (uid && device ? {
            relay: device.relay,
            uids: [uid], preferred: 1, boards: Object.fromEntries(boardsHeld(home).map(id => [id, 1])),
        } : null);
        if (!r)
            throw new Problem('Finish linking the first account with align login.');
        update(r);
        lock.writeJson(file(home), r, { sync: true });
    });
}
// Capture the previous client's UID before an expired device can be replaced.
export function rememberFirst(home) {
    if (!registry(home) && accountOf(home) && deviceOf(home))
        change(home, () => { });
}
function numberOf(r, value) {
    const n = Number(value);
    if (!Number.isSafeInteger(n) || String(n) !== value || n < 1 || n > (r?.uids.length ?? 1)) {
        throw new Problem('Choose an account number from align accounts.');
    }
    return n;
}
export function select(home, options = {}) {
    const r = registry(home);
    const pinned = options.board && isId(options.board) ? r?.boards[options.board] : undefined;
    const chosen = options.account === undefined ? undefined : numberOf(r, options.account);
    if (pinned && chosen && pinned !== chosen)
        throw new Problem('This board is already linked to account ' + pinned + '. Its account cannot be changed by setup.');
    const n = pinned ?? chosen ?? (options.uid && r ? r.uids.indexOf(options.uid) + 1 : r?.preferred ?? 1);
    if (!n)
        throw new Problem('Reconnect the account that proposed this board with align accounts add.');
    const local = profile(home, n);
    return { n, local, relay: r?.relay, expected: r?.uids[n - 1], managed: !!r, pinned };
}
/** Pin old boards before adding an account or removing the original device. */
export function register(home, uid, account) {
    let n = 0;
    change(home, r => {
        if (account.relay !== r.relay)
            throw new Problem('Use the same Align relay for all accounts on this computer.');
        n = r.uids.indexOf(uid) + 1;
        if (!n)
            n = r.uids.push(uid);
        const local = profile(home, n);
        saveDevice(local, account.deviceToken, account.relay);
        saveAccount(local, uid);
    });
    return n;
}
export function bind(home, board, uid) {
    change(home, r => {
        const n = r.uids.indexOf(uid) + 1;
        if (!n || (r.boards[board] && r.boards[board] !== n))
            throw new Problem('The account for this board changed. Check align accounts.');
        r.boards[board] = n;
    });
}
export function prefer(home, value) {
    change(home, r => {
        const n = numberOf(r, value);
        const local = profile(home, n);
        if (deviceOf(local)?.relay !== r.relay || accountOf(local) !== r.uids[n - 1])
            throw new Problem('Reconnect this account first.');
        r.preferred = n;
    });
}
export function removeDevice(local, keepSetup = false) {
    const path = where(local);
    for (const file of [path.device, path.deviceRelay, path.account, path.linking, ...(keepSetup ? [] : [path.waiting, join(local.root, 'link.html')])])
        rmSync(file, { force: true });
}
export async function describeAccounts(home) {
    const r = registry(home);
    const boards = boardsHeld(home);
    const rows = await Promise.all((r?.uids ?? [accountOf(home)]).map(async (uid, i) => {
        const local = profile(home, i + 1);
        const device = deviceOf(local);
        const label = 'Account ' + (i + 1) + ((r?.preferred ?? 1) === i + 1 ? ' (default)' : '');
        const ids = boards.filter(id => (r ? r.boards[id] : 1) === i + 1);
        if (device && (!r || device.relay === r.relay)) {
            try {
                const person = await me({ deviceToken: device.token, relay: device.relay, deviceRelay: device.relay });
                if (person.linked && (!uid || person.uid === uid)) {
                    const names = ids.map(id => quoted(person.boards.find(b => b.boardId === id)?.boardName ?? id));
                    return label + ' · ' + quoted(person.email ?? person.name ?? person.uid) + '\n  ' + (names.join(', ') || 'No boards on this computer');
                }
            }
            catch (error) {
                if (!(error instanceof Refused && error.status === 401))
                    return label + ' · Unable to verify';
            }
        }
        return label + ' · Disconnected' + (ids.length ? ' · ' + ids.length + ' saved boards' : '');
    }));
    return ['Linked accounts', ...rows, 'align accounts add   |   align accounts default <number>   |   align accounts disconnect <number>'].join('\n');
}
