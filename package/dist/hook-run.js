// The three hooks (CLIENT-STATE.md, sections 3 and 7): `align hook <event> --product <id>`. Each reads
// what its product hands it on standard input, works from the store, reaches the relay only when the
// place to ask from is a minute old or "still here" is due, never reads everything (a read of
// everything is owed to the next call with time), and stops at its product's time whatever it was
// doing. In a repository on no board it does nothing and reaches nothing.
//
// - session-start: the file for the product's process, the chat's file, the chat's `agent` entry;
//   prints the board and who is working, and to check in.
// - after-step: "still here" at most every five minutes; prints what is new since the chat's last call.
//   A step that brings nothing reads nothing: no kind's file is opened while the store has taken
//   nothing later than what the chat was shown, and nothing is held for it.
// - session-end: marks the chat ended, in one call to the relay, naming the author from the member
//   list held, whatever its age; every lock it takes carries its deadline.
// - turn-end: a turn ending says nothing about whether a person needs to act.
//
// `run` returns every step it took, for `align status --why`, which runs the same in the open.
import { recordShown } from './delivery.js';
import { RELAY_KINDS, boardOf } from './shared/index.js';
import { news, pendingIds, seenAfter, seenWhole, startWords } from './briefing.js';
import { afterRefusal, hereFor, homeOf, isHere } from './context.js';
import { chatsOf, pruneBoard, startChat } from './chat.js';
import { keepOnBoard } from './on-board.js';
/** How old the store may be before a hook asks the relay again. */
export const HOOK_FRESH_MS = 60_000;
const isEvent = (value) => value === 'session-start' || value === 'after-step' || value === 'session-end' || value === 'turn-end';
/** Reads the hook's input: JSON on standard input, as both products hand it. Anything else is no input. */
export function readInput(product, stdin) {
    let value = null;
    try {
        value = JSON.parse(stdin);
    }
    catch {
        // nothing usable
    }
    return product.readHook(value);
}
/** The work this chat has open, from its file and the board, for what is news to it. */
function openWork(board, here, file, chat) {
    const mine = board.agents.find((agent) => agent.member === here.member && agent.session === chat);
    const held = new Set(Object.values(file?.work ?? {}));
    return mine?.open.find((work) => held.has(work.id) && work.repo === here.repo) ?? mine?.open[0] ?? null;
}
export async function runHook(event, product, input, { cwd = process.cwd(), deadline, preview = false }) {
    const steps = [];
    const say = (step) => steps.push(step);
    try {
        return await hookSteps(event, product, input, { cwd, deadline, preview }, steps, say);
    }
    catch (error) {
        say(`Stopped: ${error instanceof Error ? error.message : String(error)}`);
        return { steps, output: '' };
    }
}
async function hookSteps(event, product, input, { cwd, deadline, preview }, steps, say) {
    if (!isEvent(event))
        return { steps: [`"${event}" is not a hook Align has. Its hooks are session-start, after-step, turn-end and session-end.`], output: '' };
    if (input.event !== null && input.event !== event)
        say(`The product said this is ${input.event}, but the hook was registered for ${event}; it runs as ${event}.`);
    const home = homeOf();
    const folder = input.cwd ?? cwd;
    const here = await hereFor({ home, folder, product, deadline });
    if (!isHere(here)) {
        say(`Nothing to do in ${folder}: ${here.why === 'board-not-held' ? 'its .align-board names a board this computer has not joined' : here.why === 'no-board' ? 'its repository is on no board on this computer' : here.why === 'no-repository' ? 'it is in no git repository' : here.why === 'not-linked' ? 'this computer is not linked' : here.why}.`);
        return { steps, output: '' };
    }
    say(`Board ${here.conn.boardId}, repository ${here.repo ?? '(not named in .align-board)'}, account ${here.member}.`);
    const chats = chatsOf(home, here.sealer);
    pruneBoard(home, here.conn.boardId);
    if (event === 'session-start') {
        const started = startChat({ home, boardId: here.conn.boardId, product, hook: input });
        if (started === null) {
            say(`${product.name} gave no chat id, so the chat could not be put on the board.`);
            return { steps, output: '' };
        }
        say(`Chat ${started.chat}, started with source ${input.source ?? '(none)'}, model ${started.model ?? '(none given)'}.`);
        if (started.noFile !== null)
            say(started.noFile === 'no-product-process' ? `${product.name} has no process of its own that Align can find, so the server and shell commands fall to the plain path.` : 'This computer\'s ps cannot say when a process started, so no file was written for the product\'s process: the server and shell commands fall to the plain path.');
        if (started.after !== null)
            say('It carries on from an earlier chat, after /clear.');
        const now = new Date().toISOString();
        // What the chat is told of the rules comes from its file as written: a write that runs out of the
        // hook's time throws, and the hook then says nothing, so it never promises rules it did not owe.
        const file = await chats.change(started.chat, product.id, (was) => ({
            ...was, product: product.id, model: started.model ?? was.model, after: started.after ?? was.after, heardAt: now, endedAt: null,
            owed: { rules: was.owed.rules || started.owedRules, team: was.owed.team },
        }), { deadline });
        const caught = await catchUp(here, deadline, say);
        if (caught === 'gone')
            return { steps, output: '' };
        const written = await keepOnBoard(here, started.chat, { model: started.model, after: started.after, deadline });
        say(written === null ? 'Its agent entry was written less than five minutes ago, so nothing was written.' : 'Wrote its agent entry.');
        const readAt = here.board.store.cursor()?.read ?? null;
        const board = await boardNow(here, deadline);
        if (board === null)
            return { steps, output: '' };
        const me = { member: here.member, session: started.chat, client: product.id, model: started.model };
        // Startup summarizes work only. Keep pending posts for the first call or hook.
        await chats.change(started.chat, product.id, (was) => (was.shownThrough === null ? { ...was, ...seenWhole(board, me, was, readAt, pendingIds(board, me)) } : was), { deadline });
        return { steps, output: product.hookOutput('session-start', startWords(board, me, here.repo, file.owed.rules && started.owedRules)) };
    }
    const chat = input.chat;
    if (chat === null) {
        say(`${product.name} gave no chat id, so there is nothing to do.`);
        return { steps, output: '' };
    }
    if (event === 'turn-end')
        return { steps, output: '' };
    if (event === 'session-end') {
        const written = await keepOnBoard(here, chat, { ended: true, membersHeld: true, deadline });
        say(written === null ? 'The chat was not on the board, or was already marked ended.' : `Marked the chat ended (${input.reason ?? 'no reason given'}).`);
        await chats.change(chat, product.id, (was) => ({ ...was, endedAt: new Date().toISOString() }), { deadline });
        return { steps, output: '' };
    }
    // after-step
    const caught = await catchUp(here, deadline, say);
    if (caught === 'gone')
        return { steps, output: '' };
    const written = await keepOnBoard(here, chat, { deadline });
    say(written === null ? 'Still here was written less than five minutes ago, so nothing was written.' : 'Wrote still here.');
    const file = await chats.read(chat);
    if (file === null || file.shownThrough === null) {
        say('This chat has not been shown the board yet, so there is no news for it.');
        return { steps, output: '' };
    }
    const cursor = here.board.store.cursor();
    if (cursor?.newest != null && cursor.newest <= file.shownThrough && file.held.length === 0) {
        say('The store has taken nothing since this chat was last shown the board, so nothing was opened.');
        return { steps, output: '' };
    }
    const readAt = cursor?.read ?? null;
    const board = await boardNow(here, deadline);
    if (board === null) {
        say('The store holds nothing yet, so there is no news for this chat.');
        return { steps, output: '' };
    }
    const told = news(board, { member: here.member, session: chat, client: product.id, model: file.model }, openWork(board, here, file, chat), file, readAt);
    say(told.text === '' ? 'Nothing new since its last call.' : 'Something is new since its last call.');
    const moved = told.seen.shownThrough !== file.shownThrough || told.seen.held.length > 0 || file.held.length > 0 || told.text !== '';
    if (moved && !preview)
        await chats.change(chat, product.id, (was) => ({ ...was, ...seenAfter(was, told.seen.shownThrough, told.seen.shown, told.seen.held), heardAt: new Date().toISOString() }), { deadline });
    const output = product.hookOutput('after-step', told.text);
    if (output && !preview)
        await recordShown(here, chat, board, told.emitted, deadline - 300);
    return { steps, output };
}
/** A hook's catch-up: from the relay only when the store is a minute old, never everything. */
async function catchUp(here, deadline, say) {
    try {
        const caught = await here.board.catchUp({ ifOlderThanMs: HOOK_FRESH_MS, noWhole: true, deadline });
        say(!caught.asked ? 'The store was read less than a minute ago, so the relay was not asked.'
            : caught.wholeOwed ? 'The store holds nothing yet, or the relay asked for a read of everything: that is owed to the next Align call.'
                : `Caught up: ${caught.pages} page${caught.pages === 1 ? '' : 's'}, ${caught.arrived.length} blob${caught.arrived.length === 1 ? '' : 's'}.`);
        if (!caught.asked && caught.wholeOwed)
            say('The store holds nothing yet: a read of everything is owed to the next Align call.');
        if (caught.leftOut > 0)
            say(`${caught.leftOut} blob${caught.leftOut === 1 ? '' : 's'} the relay sent ${caught.leftOut === 1 ? 'was' : 'were'} left out: not of a shape this client knows.`);
        return 'ok';
    }
    catch (error) {
        if (afterRefusal(here.home, here.conn.boardId, error) !== null) {
            say('The relay says the board is gone or this account is not in it: this computer has forgotten the board.');
            return 'gone';
        }
        say(`Could not reach the relay: ${error.message}`);
        return 'ok';
    }
}
/** The board as the store holds it; null when it holds nothing yet. */
async function boardNow(here, deadline) {
    const got = await here.board.entries(RELAY_KINDS, { deadline });
    if (got === null)
        return null;
    const members = here.board.store.members()?.members ?? [];
    return boardOf(got.entries, members, here.board.now() ?? new Date().toISOString());
}
