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
import { registry } from './accounts.js';
import { browserHere } from './browser.js';
import { ago, boardOf as boardNow, isBoardName, isId, quoted } from './shared/index.js';
import { failed, readGiven } from './call.js';
import { chooseBoard, boardChoice, choiceSaid, isChatId, pickingChat } from './chat.js';
import { openWorkOn } from './route.js';
import { accountFor, homeOf } from './context.js';
import { Problem, readConfig } from './config.js';
import { DEFAULT_RELAY, boardsHeld, joinLinkOf } from './home.js';
import { labelsOf, pendingMove, repoAt, whichBoard } from './paths.js';
import { isKnown, shellWord } from './product.js';
import { Refused, Unreachable, WontSend, fillBoardName, me, requestAccess } from './relay.js';
import { PLAIN_FOLDER, nearSaid } from './replies.js';
import { sealerFor } from './seal.js';
import { cancelCreation, confirmCreation, init, join } from './setup.js';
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
    if (input.cancel && Object.keys(input).length !== 1)
        return { ok: false, text: 'Review cancellation alone.' };
    if (input.confirm !== undefined && Object.keys(input).length !== 1)
        return { ok: false, text: 'Confirm the exact proposal alone. For changes, propose it again.' };
    const proposing = input.create !== undefined || input.include !== undefined || input.space !== undefined;
    if (input.create !== undefined && !isBoardName(input.create))
        return { ok: false, text: 'Choose a board name without a private link, key or control characters. Nothing was changed.' };
    if (input.space !== undefined && input.space !== 'home' && !isId(input.space))
        return { ok: false, text: 'Use a Space ID or home.' };
    if (proposing && input.join !== undefined)
        return { text: `Give create or join, not both. Nothing was changed.\n\n${TOOL.help}`, ok: false };
    if (input.repo !== undefined && input.join === undefined && input.create === undefined)
        return { text: 'repo goes with join, when setup asked which repository of the board this one is. Nothing was changed.', ok: false };
    if (input.repo !== undefined && input.repo !== 'new' && input.repo !== 'alias' && !isId(input.repo))
        return { text: 'repo is the id of a repository of the board, "alias" for a verified alternate address, or "new". Nothing was changed.', ok: false };
    // In the shell, an invite link goes in ALIGN_JOIN, as `align join` takes it: an argument can be seen
    // by other people on the computer, and stays in the shell's history.
    if (from === 'shell' && input.join !== undefined && !isId(input.join)) {
        return { text: 'In the shell, --join takes a board\'s id. For an invite link, run the join line the teammate sent, `ALIGN_JOIN=\'<the link>\' align join`, which keeps the link out of the command\'s arguments. Nothing was changed.', ok: false };
    }
    try {
        if (input.use !== undefined) {
            if (!isId(input.use) || Object.keys(input).length > 1)
                return { ok: false, text: 'Give use alone, with a board\'s id. Nothing was changed.' };
            return await use(input.use, product, cwd, handed);
        }
        if (input.request !== undefined) {
            if (!isId(input.request) || proposing || input.join !== undefined || input.repo !== undefined) {
                return { ok: false, text: 'Give request only a board ID. Nothing was sent.' };
            }
            const r = registry(homeOf());
            if (r && r.uids.length > 1 && !input.account && !r.boards[input.request]) {
                return { ok: false, text: 'Confirm which account should request access. Use align accounts, then repeat with its account number. Nothing was sent.' };
            }
            const account = accountFor(homeOf(), product, input.request, input.account);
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
        if (!input.cancel && input.confirm === undefined && !proposing && input.join === undefined)
            return await list(product, cwd, from, handed, input.account);
        // Do not create or join a board and only then discover that we cannot
        // attribute the introduction to the invoking chat.
        if (from === 'server' && product.sharedProcess && !isChatId(product.chatFromMeta(handed?.meta, handed?.envelope))) {
            return { ok: false, text: `Nothing was changed. ${product.name} did not identify this chat. Run setup in the repository with the Align CLI.` };
        }
        if (input.cancel)
            return { ok: true, text: await cancelCreation(cwd, from === 'server' ? 'server' : 'boards') };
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
 * Puts a chat that runs in no repository's folder on one of its person's boards (SHAPE §6), on this
 * computer only: by the chat's own id, so another chat sharing the process is not moved with it. A
 * folder in a repository is that repository's: its own board always wins, so use is refused there.
 */
async function use(board, product, cwd, handed) {
    const home = homeOf();
    if (repoAt(cwd) !== null)
        return { ok: false, text: 'This chat runs in a repository\'s folder, which decides its board: use is only for a chat in no repository. To put this repository on a board, boards with join and its id. Nothing was changed.' };
    const chat = pickingChat(home, product, handed ?? {});
    if (chat === null)
        return { ok: false, text: `${product.name} did not say which chat this is, so a board cannot be chosen for this chat alone. Tell your person; work from a folder of one of the board's repositories meanwhile. Nothing was changed.` };
    const account = accountFor(home, product, board);
    const said = account === null ? null : await me(account);
    if (account === null || said === null || !said.linked)
        return { ok: false, text: 'This computer is not linked to an Align account. Tell your person; boards with join and an invite link links it. Nothing was changed.' };
    if (!said.boards.some((each) => each.boardId === board) || joinLinkOf(home, board) === null) {
        return { ok: false, text: `Your person is not on board ${board} from this computer: boards with nothing lists the boards it can use. Nothing was changed.` };
    }
    // A chat's board changes only while it has no open work.
    const before = boardChoice(home, product, chat);
    if (before !== null && before.board !== board && await openWorkOn(home, product, chat, before.board)) {
        return { ok: false, text: `This chat's work is open on the board ${before.board}: check out there first, then use another. Nothing was changed.` };
    }
    chooseBoard(home, product, chat, board, 'use');
    const name = await nameOf(home, account, board);
    return {
        ok: true,
        text: [`ON THE BOARD`, `This chat is on ${name ? quoted(name) : `board ${board}`} now, from this folder, on this computer, for 30 days.`,
            'Check in as usual, naming what you work on with on: "<resource> > <place>", a resource of the board by its title, and its part.'].join('\n'),
    };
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
    const args = input.confirm !== undefined ? '--confirm ' + input.confirm : input.create !== undefined ? `--create ${shellWord(input.create)}` : input.join !== undefined ? `--join ${input.join}` : '';
    const folders = (input.include ?? []).map(folder => ' --include ' + shellWord(folder)).join('');
    const again = from === 'server' ? { call: 'boards' } : { run: `align boards ${args}${folders}${input.space ? ` --space ${input.space}` : ''}${input.repo === undefined ? '' : ` --repo ${input.repo}`}` };
    const run = { from, again, ...(input.account !== undefined && { account: input.account }), byBoards: true, ...(input.space === undefined ? {} : { space: input.space }), ...(input.repo === undefined ? {} : { choice: input.repo }), ...(input.create === undefined ? {} : { name: input.create }), ...(handed === undefined ? {} : { handed }), ...(from === 'server' ? { product } : {}) };
    // Whole, or waiting on its person: either way the call did what it should (setup.ts `Ended`).
    if (input.confirm !== undefined)
        await confirmCreation(config, say, cwd, input.confirm, run);
    else if (input.join === undefined)
        await init(config, say, cwd, { own: true, run: { ...run, ...(input.include && { include: input.include }) } });
    else if (isId(input.join))
        await init(config, say, cwd, { board: input.join, run });
    else
        await join(config, say, cwd, input.join, run); // which checks the link against the relay this computer is linked with
    return { text: lines.join('\n').trim(), ok: true };
}
/** The boards the account is in, with readable names and a local fallback for older boards, and which one this repository is on. */
async function list(product, cwd, from, handed, number) {
    const home = homeOf();
    const found = whichBoard(home, cwd, id => !!joinLinkOf(home, id));
    const choice = boardChoice(home, product, pickingChat(home, product, handed ?? {}));
    const current = found.on ? found.board : found.why === 'no-repository' ? choice?.board : undefined;
    const account = accountFor(home, product, number ? undefined : current, number);
    const said = account === null ? null : await me(account).catch((error) => {
        if (error instanceof Refused && error.status === 401)
            return null;
        throw error;
    });
    const how = from === 'server' ? { join: 'boards with join and its id', create: 'boards with create and its name' } : { join: 'align boards --join <its id>', create: 'align boards --create "<its name>"' };
    if (account === null || said === null || !said.linked) {
        if (registry(home))
            return { ok: false, text: 'This account is disconnected. Run align accounts to see linked accounts or align accounts add to reconnect it.' };
        return {
            text: ['NOT LINKED', 'This computer is not linked to an Align account, so it has no boards to list.', `To start a board for this repository: ${how.create}. To join a teammate's: ${from === 'server' ? 'boards with join and the invite link they sent' : 'run the join line they sent'}. Either links this computer first.`, DELETE].join('\n'),
            ok: true,
        };
    }
    const r = registry(home);
    const held = new Set(boardsHeld(home).filter(id => !r || r.boards[id] === r.uids.indexOf(said.uid) + 1));
    const chosen = choice?.board ?? null;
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
    const repo = found.on || found.why !== 'no-repository' ? labelsOf(found.on ? found.at.root : cwd).title : null;
    const where = number && current && r && r.boards[current] !== Number(number) ? ''
        : !found.on && found.pending ? pendingMove(found.pending)
            : !found.on && found.why === 'board-not-held' && found.board && !said.boards.some(b => b.boardId === found.board)
                ? `This repository references board ${found.board}. It may be stale. To create a new board, propose replacing the reference with ${how.create}. Only if your person wants to join that board, request access with ${from === 'shell' ? 'align boards --request ' : 'boards with request '}${found.board}. Its admin receives their name and email in Align and by email.`
                : repo === null ? (chosen === null ? `To work on one of these boards from this folder: ${from === 'server' ? 'boards with use and its id' : 'align boards --use <its id>'}. ${PLAIN_FOLDER}` : choiceSaid(choice, rows.find(({ each }) => each.boardId === chosen)?.name ?? null))
                    : thisOne !== null ? '' : [`This repository (${quoted(repo)}) is on none of them. To put it on one: ${how.join}. To start a board of its own: ${how.create}.`,
                        ...(!found.on && found.near !== undefined ? [nearSaid(found.near)] : [])].join(' ');
    return {
        text: [
            ...(r && r.uids.length > 1 ? ['Linked account ' + (r.uids.indexOf(said.uid) + 1) + ' · ' + quoted(said.email ?? said.name ?? said.uid) + '. Use align accounts to see the others.'] : []),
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
