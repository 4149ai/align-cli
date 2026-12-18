// Where a call stands before it does anything: this computer's
// home, whether it is linked and to which account, which board the folder's repository is on and
// which repository of the board it is, the board's keys, and the connection to the relay that issued
// the computer's token. One function, so that the server, the hooks and the shell commands agree.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { accountOf, deviceOf, forgetBoard, homeAt, isUnwritable, joinLinkOf, saveAccount, sweepForgotten } from './home.js';
import { repoAt, unsupported, whichBoard } from './paths.js';
import { Refused, me } from './relay.js';
import { NotAJoinLink, sealerFor } from './seal.js';
import { boardOf } from './sync.js';
/** ~/.align. A test gives its own HOME. */
export const homeOf = () => homeAt(join(homedir(), '.align'));
export const isHere = (value) => 'member' in value;
/** The account a linked computer is: from `~/.align/account`, else asked of the relay once and noted. Null while it waits to be approved. */
export async function memberOf(home, account, options = {}) {
    const noted = accountOf(home);
    if (noted !== null)
        return noted;
    const said = await me(account, options);
    if (!said.linked)
        return null;
    try {
        saveAccount(home, said.uid);
    }
    catch (error) {
        if (!isUnwritable(error))
            throw error; // a held shell (Codex's) cannot write ~/.align: asked again next time
    }
    return said.uid;
}
/** The account's calls, for a linked computer, or null. */
export function accountFor(home, product) {
    const device = deviceOf(home);
    return device === null ? null : { relay: device.relay, deviceToken: device.token, deviceRelay: device.relay, agent: product?.id ?? null };
}
/**
 * Where a call in `folder` stands. Reaches the relay only to learn the account's id, once a computer.
 * Throws what the relay throws. `board`: setup's, for a board this computer holds that the folder's
 * repository is being put on, before `.align-board` says so (nothing is written in the
 * repository until setup knows what to write).
 */
export async function hereFor({ home, folder, product, deadline, board }) {
    if (unsupported() !== null)
        return { why: 'windows' };
    // Before anything can stop the call: a board forgotten seven days ago goes for good, linked or not.
    sweepForgotten(home);
    const account = accountFor(home, product);
    if (account === null)
        return { why: 'not-linked' };
    const at = board === undefined ? null : repoAt(folder);
    const found = board === undefined ? whichBoard(home, folder, (each) => joinLinkOf(home, each) !== null)
        : at === null ? { on: false, why: 'no-repository' }
            : joinLinkOf(home, board) === null ? { on: false, why: 'board-not-held', board }
                : { on: true, board, repo: null, at, note: null };
    if (!found.on)
        return found.why === 'board-not-held' ? { why: 'board-not-held', board: found.board ?? null } : { why: found.why };
    let sealer;
    try {
        sealer = await sealerFor(account.relay, joinLinkOf(home, found.board));
    }
    catch (error) {
        // A link for another relay than the one that issued the token: it is not used, and never sent anywhere.
        if (error instanceof NotAJoinLink)
            return { why: 'board-not-held', board: found.board };
        throw error;
    }
    let member;
    try {
        member = await memberOf(home, account, { deadline });
    }
    catch (error) {
        if (error instanceof Refused && error.code === 'not-signed-in')
            return { why: 'not-linked' };
        throw error;
    }
    if (member === null)
        return { why: 'not-linked' };
    const conn = { ...account, boardId: found.board, accessToken: sealer.accessToken };
    return { home, product, account, member, conn, sealer, board: boardOf({ home, conn, sealer }), at: found.at, repo: found.repo, note: found.note };
}
/**
 * What a refusal means for this computer: the board is gone or the account is not in it, so the board
 * is forgotten here (THREAT-MODEL.md): it stops working at once, and its folder is deleted seven days
 * on. Or the computer is not linked. Null for any other.
 */
export function afterRefusal(home, boardId, error) {
    if (!(error instanceof Refused))
        return null;
    if (error.code === 'no-such-board' || error.code === 'not-a-member' || error.code === 'removed') {
        forgetBoard(home, boardId);
        return { why: 'gone', board: boardId };
    }
    if (error.code === 'not-signed-in')
        return { why: 'not-linked' };
    return null;
}
