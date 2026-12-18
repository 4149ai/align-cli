// boards: lists the person's boards, makes one for this repository, or joins one.
// The one tool that works where there is no board. `create`
// and `join` run `align init` and `align join` (setup.ts), through the same code, and the reply carries
// on into setup as theirs does. Linking from a tool is as from the shell: the reply gives the code, and
// the agent calls again with the same arguments, which waits for the approval. Deleting a board stays a
// person's act on the site; the tool says so and does nothing.
//
// An invite link given here passes through the agent as one given to the shell does: it is in the
// chat's own record on this computer, and goes to the agent's provider with the chat
// (docs/THREAT-MODEL.md). Nothing new sees a key.
import { browserHere } from './browser.js';
import { ago, boardOf as boardNow, isBoardName, isId, quoted } from './shared/index.js';
import { failed, readGiven } from './call.js';
import { isChatId } from './chat.js';
import { accountFor, homeOf } from './context.js';
import { Problem, readConfig } from './config.js';
import { DEFAULT_RELAY, boardsHeld, joinLinkOf } from './home.js';
import { labelsOf, whichBoard } from './paths.js';
import { isKnown, shellWord } from './product.js';
import { Refused, Unreachable, WontSend, fillBoardName, me, requestAccess } from './relay.js';
import { sealerFor } from './seal.js';
import { STILL_WAITING, init, join } from './setup.js';
import { boardOf } from './sync.js';
import { toolNamed } from './tool-table.js';
const TOOL = toolNamed('boards');
/**
 * How long a call of the tool waits for the person to approve a linking code, at most. Codex stops a
 * tool call after 60 seconds by default (`tool_timeout_sec`, read in its documentation, not run).
 */
const TOOL_WAIT_MS = 45_000;
const DELETE = 'To delete a board: only its admin can, on the site, under "Manage", "Delete this board". Align does not delete boards from here: tell your person.';
export async function boards(given, { product, cwd, from, handed }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    if (input.create !== undefined && !isBoardName(input.create))
        return { ok: false, text: 'Choose a board name without a private link, key or control characters. Nothing was changed.' };
    if (input.space !== undefined && ((input.space !== 'home' && !isId(input.space)) || input.create === undefined))
        return { ok: false, text: 'Use space with create and a Space ID or home.' };
    if (input.create !== undefined && input.join !== undefined)
        return { text: `Give create or join, not both. Nothing was changed.\n\n${TOOL.help}`, ok: false };
    if (input.repo !== undefined && input.join === undefined && input.create === undefined)
        return { text: 'repo goes with join, when setup asked which repository of the board this one is. Nothing was changed.', ok: false };
    if (input.repo !== undefined && input.repo !== 'new' && !isId(input.repo))
        return { text: 'repo is the id of a repository of the board, or "new". Nothing was changed.', ok: false };
    // In the shell, an invite link goes in ALIGN_JOIN, as `align join` takes it: an argument can be seen
    // by other people on the computer, and stays in the shell's history.
    if (from === 'shell' && input.join !== undefined && !isId(input.join)) {
        return { text: 'In the shell, --join takes a board\'s id. For an invite link, run the join line the teammate sent, `ALIGN_JOIN=\'<the link>\' align join`, which keeps the link out of the command\'s arguments. Nothing was changed.', ok: false };
    }
    try {
        if (input.request !== undefined) {
            if (!isId(input.request) || input.create !== undefined || input.join !== undefined || input.repo !== undefined) {
                return { ok: false, text: 'Give request only a board ID. Nothing was sent.' };
            }
            const account = accountFor(homeOf(), product);
            if (!account)
                return { ok: false, text: `This computer is not linked. To request access, sign in at ${DEFAULT_RELAY}/boards?request=${input.request} and confirm. The board admin will see your account name and email. Nothing was sent.` };
            const person = await me(account);
            if (!person.linked)
                return { ok: false, text: 'Finish linking this computer first. Nothing was sent.' };
            if (person.boards.some(b => b.boardId === input.request)) {
                return { ok: true, text: 'Already a board member. If this computer needs the key, use the private invite link. No request was sent.' };
            }
            return await requested(account, input.request);
        }
        if (input.create === undefined && input.join === undefined)
            return await list(product, cwd, from);
        // Do not create or join a board and only then discover that we cannot
        // attribute the introduction to the invoking chat.
        if (from === 'server' && product.sharedProcess && !isChatId(product.chatFromMeta(handed?.meta, handed?.envelope))) {
            return { ok: false, text: `Nothing was changed. ${product.name} did not identify this chat. Run setup in the repository with the Align CLI.` };
        }
        return await setUp(input, product, cwd, from, handed);
    }
    catch (error) {
        if (error instanceof Problem)
            return { text: error.message, ok: false };
        if (error instanceof Refused || error instanceof Unreachable || error instanceof WontSend)
            return failed('boards', error);
        throw error;
    }
}
/**
 * What a request came to, in words an agent can act on. `sent` never says whether the board exists:
 * it is the same for a new request, one already waiting, an unknown board and a full one.
 */
async function requested(account, boardId) {
    const when = (ms) => `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    let said;
    try {
        said = await requestAccess(account, boardId);
    }
    catch (error) {
        if (!(error instanceof Refused) || error.code !== 'too-many-requests')
            throw error;
        return { ok: false, text: 'This account already has the most board requests waiting for a reply. Nothing was sent. Try again once someone responds or you join a board.' };
    }
    const tail = 'Nothing changed in this repository.';
    switch (said.outcome) {
        case 'member': return { ok: true, text: `Already a board member. If this computer needs the key, use the private invite link. No request was sent. ${tail}` };
        case 'approved': return { ok: true, text: `The board admin already approved this request. Your person joins with the private invite the board admin shares. The approval expires ${when(said.until)}; it only matters if your person was removed from the board. No new request was sent. ${tail}` };
        case 'sent': return { ok: true, text: `If board ${boardId} exists and is taking requests, Align notifies its admin in the app and by email with your person's name and email address. Replies appear at ${account.relay}/boards. A pending request is sent only once. Ask your person to paste the private invite instructions here when they receive them. After a Space removal, ask the Space admin for a request link to a board they administer. ${tail}` };
    }
}
/** create and join, as `align init --new` and `align join` run them, with the words gathered for the reply. */
async function setUp(input, product, cwd, from, handed) {
    const base = readConfig(process.env, from === 'shell' && process.stdout.isTTY === true);
    const runningUnder = isKnown(product.id) ? product.id : base.runningUnder;
    const config = {
        ...base, runningUnder, agentUnclear: runningUnder === null && base.agentUnclear, browser: browserHere(process.env, process.platform),
        ...(from === 'server' ? { waitMs: Math.min(base.waitMs, TOOL_WAIT_MS) } : {}),
    };
    const lines = [];
    const say = (text) => lines.push(text);
    const args = input.create !== undefined ? `--create ${shellWord(input.create)}` : `--join ${input.join}`;
    const again = from === 'server' ? { call: 'boards' } : { run: `align boards ${args}${input.space ? ` --space ${input.space}` : ''}${input.repo === undefined ? '' : ` --repo ${input.repo}`}` };
    const run = { from, again, byBoards: true, ...(input.space === undefined ? {} : { space: input.space }), ...(input.repo === undefined ? {} : { choice: input.repo }), ...(input.create === undefined ? {} : { name: input.create }), ...(handed === undefined ? {} : { handed }), ...(from === 'server' ? { product } : {}) };
    let code;
    if (input.create !== undefined)
        code = await init(config, say, cwd, { own: true, run });
    else if (isId(input.join))
        code = await init(config, say, cwd, { board: input.join, run });
    else
        code = await join(config, say, cwd, input.join, run); // which checks the link against the relay this computer is linked with
    return { text: lines.join('\n').trim(), ok: code === 0, ...(code === STILL_WAITING ? { person: true } : {}) };
}
/** The boards the account is in, with readable names and a local fallback for older boards, and which one this repository is on. */
async function list(product, cwd, from) {
    const home = homeOf();
    const account = accountFor(home, product);
    const said = account === null ? null : await me(account).catch((error) => {
        if (error instanceof Refused && error.status === 401)
            return null;
        throw error;
    });
    const how = from === 'server' ? { join: 'boards with join and its id', create: 'boards with create and its name' } : { join: 'align boards --join <its id>', create: 'align boards --create "<its name>"' };
    if (account === null || said === null || !said.linked) {
        return {
            text: ['NOT LINKED', 'This computer is not linked to an Align account, so it has no boards to list.', `To start a board for this repository: ${how.create}. To join a teammate's: ${from === 'server' ? 'boards with join and the invite link they sent' : 'run the join line they sent'}. Either links this computer first.`, DELETE].join('\n'),
            ok: true,
        };
    }
    const held = new Set(boardsHeld(home));
    const found = whichBoard(home, cwd, (board) => held.has(board));
    const thisOne = found.on ? found.board : null;
    const now = new Date();
    const rows = await Promise.all(said.boards.map(async (each) => ({ each, name: each.boardName ?? (held.has(each.boardId) ? await nameOf(home, account, each.boardId) : undefined) })));
    const lines = rows.map(({ each, name }) => {
        const title = name === undefined ? `A board whose key this computer does not hold, id ${each.boardId}` : name === null ? `A board with no name yet, id ${each.boardId}` : `${quoted(name)}, id ${each.boardId}`;
        const facts = [
            each.level === 'owner' ? 'your person is the board admin' : 'your person is a member',
            ...(each.members === null ? [] : [`${each.members} ${each.members === 1 ? 'person' : 'people'}`]),
            ...(each.lastActivityAt === null ? [] : [`last written to ${ago(each.lastActivityAt, now)}`]),
        ];
        const more = each.boardId === thisOne ? ' This repository is on it.' : !held.has(each.boardId) ? ' To use it here, join it with an invite link from someone on it.' : '';
        return `- ${title}: ${facts.join('; ')}.${more}`;
    });
    const notIn = [...held].filter((board) => !said.boards.some((each) => each.boardId === board));
    const repo = found.on || found.why !== 'no-repository' ? labelsOf(found.on ? found.at.root : cwd).name : null;
    const where = !found.on && found.why === 'board-not-held' && found.board && !said.boards.some(b => b.boardId === found.board)
        ? `This repository names board ${found.board}. Only if your person asks, request access with ${from === 'shell' ? 'align boards --request ' : 'boards with request '}${found.board}. Its admin receives their name and email in Align and by email.`
        : repo === null ? 'This folder is in no git repository.'
            : thisOne !== null ? '' : `This repository (${quoted(repo)}) is on none of them. To put it on one: ${how.join}. To start a board of its own: ${how.create}.`;
    return {
        text: [
            said.boards.length === 0 ? 'YOUR PERSON\'S BOARDS\nNone yet.' : `YOUR PERSON'S BOARDS (${said.boards.length})`,
            ...lines,
            ...(notIn.length === 0 ? [] : [`This computer also holds the key of ${notIn.length === 1 ? 'a board' : `${notIn.length} boards`} your person's account is not in: ${notIn.join(', ')}.`]),
            ...(where === '' ? [] : [where]),
            DELETE,
        ].join('\n'),
        ok: true,
    };
}
/** A board's name, read from what this computer holds of it after catching up; null for a board with no name yet, undefined where it cannot be read. */
async function nameOf(home, account, boardId) {
    try {
        const sealer = await sealerFor(account.relay, joinLinkOf(home, boardId));
        const conn = { ...account, boardId, accessToken: sealer.accessToken };
        const board = boardOf({ home, conn, sealer });
        await board.catchUp({});
        const got = await board.entries(['board']);
        const name = got === null ? undefined : boardNow(got.entries, [], board.now() ?? new Date().toISOString()).name;
        if (name)
            await fillBoardName(conn, name).catch(() => { });
        return name;
    }
    catch {
        return undefined;
    }
}
