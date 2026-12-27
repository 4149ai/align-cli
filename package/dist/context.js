// Where a call stands before it does anything: this computer's
// home, whether it is linked and to which account, which board the folder's repository is on and
// which repository of the board it is, the board's keys, and the connection to the relay that issued
// the computer's token. One function, so that the server, the hooks and the shell commands agree.
import { select } from './accounts.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { accountOf, deviceOf, forgetBoard, homeAt, isUnwritable, joinLinkOf, saveAccount, sweepForgotten } from './home.js';
import { repoAt, unsupported, whichBoard } from './paths.js';
import { boardChoice, chooseBoard } from './chat.js';
import { Refused, me } from './relay.js';
import { NotAJoinLink, sealerFor } from './seal.js';
import { boardOf } from './sync.js';
/** ~/.align. A test gives its own HOME. */
export const homeOf = () => homeAt(join(homedir(), '.align'));
export const isHere = (value) => 'member' in value;
/** The account a linked computer is: from `~/.align/account`, else asked of the relay once and noted. Null while it waits to be approved. */
export async function memberOf(home, account, options = {}) {
    const noted = account.linkedUid ?? accountOf(home);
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
function disconnected(home, board) {
    const { pinned } = select(home, { board });
    return { why: 'not-linked', ...(pinned && { number: pinned }) };
}
/** The account's calls, for a linked computer, or null. */
export function accountFor(home, product, board, account) {
    const { local, expected, managed, pinned, relay } = select(home, { ...(board && { board }), ...(account && { account }) });
    if (managed && board && !pinned && joinLinkOf(home, board))
        return null;
    const device = deviceOf(local);
    if (expected && (accountOf(local) !== expected || device?.relay !== relay))
        return null;
    return device === null ? null : { ...(expected && { linkedUid: expected }), relay: device.relay, deviceToken: device.token, deviceRelay: device.relay, agent: product?.id ?? null };
}
/**
 * Where a call in `folder` stands. Reaches the relay only to learn the account's id, once a computer.
 * Throws what the relay throws. In a repository its own marker decides (paths.ts, `whichBoard`), and
 * nothing outranks it. In no repository the board is the one the chat picked with boards use: by
 * `chat`, whose pick is read and kept another 30 days by each use, or `chosen`, a pick the caller already
 * read for the chat. `board`: setup's, for a board this computer holds that the repository is being
 * put on, before `.align-board` says so (nothing is written in the repository until setup knows what
 * to write).
 */
export async function hereFor({ home, folder, product, deadline, board, chat, chosen: given, discoverNearby = true }) {
    if (unsupported() !== null)
        return { why: 'windows' };
    // Before anything can stop the call: a board forgotten seven days ago goes for good, linked or not.
    sweepForgotten(home);
    const held = (each) => joinLinkOf(home, each) !== null;
    const setupAt = board === undefined ? null : repoAt(folder);
    const inRepo = board === undefined ? whichBoard(home, folder, held, discoverNearby)
        : setupAt === null ? { on: false, why: 'no-repository' }
            : held(board) ? { on: true, board, repo: null, at: setupAt, note: null, by: { rule: 'record' } } : { on: false, why: 'board-not-held', board };
    // A pick only where no repository is: a chat that picked a board and then works in a repository is on the repository's board there.
    const choice = inRepo.on || inRepo.why !== 'no-repository' || given !== undefined || chat === undefined ? null : boardChoice(home, product, chat);
    const picked = inRepo.on || inRepo.why !== 'no-repository' ? null : given !== undefined ? given ?? null : choice?.board ?? null;
    if (given === undefined && picked !== null && chat !== undefined && chat !== null)
        chooseBoard(home, product, chat, picked, choice?.how ?? 'use');
    if (!inRepo.on && picked === null) {
        if (!accountFor(home, product))
            return { why: 'not-linked' };
        const by = inRepo.by === undefined ? {} : { by: inRepo.by };
        if (inRepo.why === 'board-not-held')
            return { why: 'board-not-held', board: inRepo.board ?? null, ...(inRepo.pending && { pending: inRepo.pending }), ...by };
        if (inRepo.why === 'malformed')
            return { why: 'malformed', problem: inRepo.problem ?? '', ...by };
        if (inRepo.why === 'no-board')
            return { why: 'no-board', ...(inRepo.near === undefined ? {} : { near: inRepo.near }), ...(inRepo.unknown === undefined ? {} : { unknown: inRepo.unknown }), ...(inRepo.left === undefined ? {} : { left: inRepo.left }) };
        return { why: 'no-repository' };
    }
    if (picked !== null && !held(picked))
        return { why: 'board-not-held', board: picked };
    const found = inRepo.on ? inRepo
        : { board: picked, repo: null, at: null, note: null, by: { rule: 'pick', until: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10), how: choice?.how ?? 'use', open: choice?.open ?? false } };
    const account = accountFor(home, product, found.board);
    return account ? connected(home, product, account, found, folder, deadline) : disconnected(home, found.board);
}
/**
 * A call on a board this computer holds, from no repository: for a chat's work open on a board other
 * than the one its call is on, as after its repository moved (check-out.ts). Never a board not held.
 */
export async function hereOnBoard({ home, product, board, deadline }) {
    if (unsupported() !== null)
        return { why: 'windows' };
    const account = accountFor(home, product, board);
    if (account === null)
        return disconnected(home, board);
    if (joinLinkOf(home, board) === null)
        return { why: 'board-not-held', board };
    return connected(home, product, account, { board, repo: null, at: null, note: null, by: { rule: 'record' } }, home.root, deadline);
}
async function connected(home, product, account, found, folder, deadline) {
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
    return { home, product, account, member, conn, sealer, board: boardOf({ home, conn, sealer }), at: found.at, folder, repo: found.repo, note: found.note, by: found.by };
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
        return disconnected(home, boardId);
    return null;
}
