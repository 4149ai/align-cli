// The three hooks: `align hook <event> --product <id>`. Each reads
// what its product hands it on standard input, works from the store, reaches the relay only when the
// place to ask from is a minute old or "still here" is due, never reads everything (a read of
// everything is owed to the next call with time), and stops at its product's time whatever it was
// doing. In a repository on no board it does nothing and reaches nothing.
//
// - session-start: the file for the product's process, the chat's file, the chat's `agent` entry;
//   prints the board and who is working, and to check in.
// - after-step: "still here" at most every five minutes; prints what is new since the chat's last call.
//   While a question of the chat's waits for a reply, or one asked of it by name waits for its own, it
//   asks the relay when the store is 15 seconds old, not a minute (2026-12-16).
//   A step that brings nothing reads nothing: no kind's file is opened while the store has taken
//   nothing later than what the chat was shown, and nothing is held for it.
// - session-end: marks the chat ended, in one call to the relay, naming the author from the member
//   list held, whatever its age; every lock it takes carries its deadline.
// - turn-end: says "still here" under the after-step's one five-minute limit, so a chat that only talks
//   reads Active (the owner, 2026-12-16: "add the turn-end hook write"). Then, before the chat goes
//   idle, whether anything is new for it or its person (the same as ends `align wait`): a question or
//   notice put to it, a question for its person, an answer to its own. With some, the product keeps
//   the turn going once with one fixed line that carries nothing of the board (the owner, 2026-12-17:
//   "the fixed turn-end line"): the agent reads it with its own call, which records it Delivered. That
//   call is find, which opens no work, so a chat that had checked out does not show at work again.
//   Never twice in a turn, never again for what a turn end or a wake already put to the chat (the
//   chat file's `prompted`, which the wake reads too), never for other agents' work. It marks the turn
//   ended before anything else, then still going if it keeps it going; a step marks it going, and the
//   wake waits for the end or for the mark to lapse (wake.ts). It asks the
//   relay when the store is 15 seconds old, once. A turn ending still says nothing about whether a
//   person needs to act.
//
// `run` returns every step it took, for `align status --why`, which runs the same in the open.
import { newerLine } from './notices.js';
import { recordShown } from './delivery.js';
import { RELAY_KINDS, boardOf } from './shared/index.js';
import { askedFor, news, owedLine, pendingIds, seenAfter, seenWhole, startWords, withOwed } from './briefing.js';
import { afterRefusal, hereFor, homeOf, isHere } from './context.js';
import { chatsOf, pruneBoard, rememberChatRepo, startChat } from './chat.js';
import { noteCopy } from './git-facts.js';
import { keepOnBoard } from './on-board.js';
import { STEP_MARK_MS, keepListening, keepPrompted, promptKeys, putKeys, wakeLeased } from './wake.js';
/** How old the store may be before a hook asks the relay again. */
export const HOOK_FRESH_MS = 60_000;
/**
 * How old the store may be before the after-step hook asks the relay while something is owed between
 * this chat and another: a question it asked or joined still waits for a reply, or one asked of it by
 * name waits for its own. A reply is then at most this late while the chat works, not a minute.
 */
export const OWED_FRESH_MS = 15_000;
/** How old the store may be before the turn-end hook asks the relay: an idle chat hears nothing more, so it looks sooner than a step does. */
export const TURN_END_FRESH_MS = 15_000;
/** What the agent is told when its turn is kept going. */
/** All a turn end ever says. Nothing of the board crosses here: each product reads a Stop hook's words as its own or a user's. */
export const TURN_END_LINE = 'Align has something for this chat or its person: call find with kind questions (or run align find --kind questions), then end your turn.';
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
    if (!preview && product.sharedProcess) {
        const bound = input.cwd !== null && event !== 'session-end' && isHere(here);
        rememberChatRepo(home, product, input.chat, bound ? here : null);
    }
    // The copy of the repository this step ran in, for the chat's check-ins (git-facts.ts).
    if (!preview && input.cwd !== null && event !== 'session-end' && isHere(here))
        noteCopy(home, product.id, input.chat, here.at, input.subagent);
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
        await listen(here, started.chat, { always: true, deadline, preview }, say);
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
        const update = await newerLine({ here, chat: started.chat, chats, file }, { deadline, preview });
        const words = startWords(board, me, here.repo, file.owed.rules && started.owedRules);
        return { steps, output: product.hookOutput('session-start', [update, words].filter(Boolean).join('\n\n')) };
    }
    const chat = input.chat;
    if (chat === null) {
        say(`${product.name} gave no chat id, so there is nothing to do.`);
        return { steps, output: '' };
    }
    if (event === 'turn-end') {
        // First, before anything that can fail or run out of the hook's time: the turn has ended, so the
        // wake may reach the chat. A hook stopped after this still leaves the chat wakeable.
        if (!preview)
            await chats.change(chat, product.id, (was) => ({ ...was, turn: { state: 'ended', at: Date.now() } }), { deadline });
        const written = await keepOnBoard(here, chat, { deadline });
        say(written === null ? 'Still here was written less than five minutes ago, so nothing was written.' : 'Wrote still here.');
        // The chat goes idle now: from here only the wake can reach it.
        await listen(here, chat, { always: true, deadline, preview }, say);
        if (input.kept === true) {
            say('This turn was already kept going once, so it ends now.');
            return { steps, output: '' };
        }
        const file = await chats.read(chat);
        if (file === null || file.shownThrough === null) {
            say('This chat has not been shown the board yet, so nothing is put to it.');
            return { steps, output: '' };
        }
        if (await catchUp(here, deadline, say, TURN_END_FRESH_MS) === 'gone')
            return { steps, output: '' };
        const readAt = here.board.store.cursor()?.read ?? null;
        const board = await boardNow(here, deadline);
        if (board === null)
            return { steps, output: '' };
        const me = { member: here.member, session: chat, client: product.id, model: file.model };
        const told = news(board, me, openWork(board, here, file, chat), file, readAt, [], 'mine');
        // What a wake or an earlier turn end already put to this chat is not put to it again (wake.ts).
        // Decided under the chat's lock, against the file as it is then: the turn was marked ended at the
        // start of this hook, so a wake may have started meanwhile, and whichever of the two comes second
        // sees what the first did. A wake still being handed to its host counts as put.
        const keys = promptKeys(board, told.emitted);
        const put = putKeys(board, here.member, chat, told.emitted);
        const decide = (was) => !wakeLeased(was) && keys.some((key) => !(was.prompted ?? []).includes(key));
        let fresh = decide(file);
        if (!preview) {
            // Nothing is marked shown: the agent's own call shows it, and records it Delivered. What was put
            // to the chat gains this turn end's keys and loses only what `keepPrompted` lets go.
            await chats.change(chat, product.id, (was) => {
                fresh = decide(was);
                return {
                    ...was,
                    prompted: [...new Set([...(was.prompted ?? []).filter(keepPrompted(board, here.member, was)), ...(fresh ? put : [])])],
                    ...(fresh ? { turn: { state: 'working', at: Date.now() }, heardAt: new Date().toISOString() } : {}),
                };
            }, { deadline });
        }
        say(told.emitted.length === 0 ? 'Nothing new for this chat or its person, so the turn ends.'
            : fresh ? 'Something is new for this chat or its person: the turn goes on once, told only to look.'
                : 'What is new was already put to this chat, by a turn end or a wake, so the turn ends.');
        return { steps, output: fresh ? product.hookOutput('turn-end', TURN_END_LINE) : '' };
    }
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
    await listen(here, chat, { deadline, preview }, say);
    // A step means the chat's turn is going: the wake leaves it alone until its turn ends. The mark is
    // renewed at most every `STEP_MARK_MS`, and lapses after `TURN_STALE_MS` with no step (wake.ts).
    const was = await chats.read(chat);
    const renew = was !== null && (was.turn?.state !== 'working' || Date.now() - was.turn.at >= STEP_MARK_MS);
    const file = !preview && renew ? await chats.change(chat, product.id, (each) => ({ ...each, turn: { state: 'working', at: Date.now() } }), { deadline }) : was;
    if (file === null || file.shownThrough === null) {
        say('This chat has not been shown the board yet, so there is no news for it.');
        return { steps, output: '' };
    }
    // The store is under a minute old, so the relay was not asked. Where it is over 15 seconds old, the
    // store says whether something is owed between this chat and another; only then is the relay asked sooner.
    const read = here.board.store.cursor()?.here;
    if (caught === 'quiet' && read !== undefined && Date.now() - Date.parse(read) >= OWED_FRESH_MS) {
        const held = await boardNow(here, deadline);
        const me = { member: here.member, session: chat, client: product.id, model: file.model };
        if (held !== null && (askedFor(held, me, null).waiting.length > 0 || owedLine(held, me) !== '')) {
            say('A question of this chat waits for a reply, or one asked of it by name waits for its own: the relay is asked sooner.');
            if (await catchUp(here, deadline, say, OWED_FRESH_MS) === 'gone')
                return { steps, output: '' };
        }
    }
    // Give board news the full hook budget. Offer an update on a quiet step.
    const update = () => newerLine({ here, chat, chats, file }, { deadline, preview });
    const cursor = here.board.store.cursor();
    if (cursor?.newest != null && cursor.newest <= file.shownThrough && file.held.length === 0) {
        say('The store has taken nothing since this chat was last shown the board, so nothing was opened.');
        return { steps, output: product.hookOutput('after-step', await update() ?? '') };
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
    // Above the news, the questions asked of this chat by name that still wait for its reply; a step with no news says nothing.
    const output = product.hookOutput('after-step', told.text ? withOwed(board, { member: here.member, session: chat, client: product.id, model: file.model }, told.text) : (await update() ?? ''));
    if (output && !preview)
        await recordShown(here, chat, board, told.emitted, deadline - 300);
    return { steps, output };
}
/** Keeps the chat registered for the idle wake where its product's server hosts it. A failure here never costs the hook its news. */
async function listen(here, chat, { always = false, deadline, preview }, say) {
    if (preview || !here.product.wakeEnabled)
        return;
    try {
        await keepListening(here, chat, { always, deadline });
        say('This chat is registered for the idle wake.');
    }
    catch (error) {
        say(`Could not keep this chat registered for the idle wake: ${error.message}`);
    }
}
/** A hook's catch-up: from the relay only when the store is a minute old, never everything. */
async function catchUp(here, deadline, say, ifOlderThanMs = HOOK_FRESH_MS) {
    try {
        const caught = await here.board.catchUp({ ifOlderThanMs, noWhole: true, deadline });
        say(!caught.asked ? `The store was read less than ${ifOlderThanMs / 1000} seconds ago, so the relay was not asked.`
            : caught.wholeOwed ? 'The store holds nothing yet, or the relay asked for a read of everything: that is owed to the next Align call.'
                : `Caught up: ${caught.pages} page${caught.pages === 1 ? '' : 's'}, ${caught.arrived.length} blob${caught.arrived.length === 1 ? '' : 's'}.`);
        if (!caught.asked && caught.wholeOwed)
            say('The store holds nothing yet: a read of everything is owed to the next Align call.');
        if (caught.leftOut > 0)
            say(`${caught.leftOut} blob${caught.leftOut === 1 ? '' : 's'} the relay sent ${caught.leftOut === 1 ? 'was' : 'were'} left out: not of a shape this client knows.`);
        return caught.asked || caught.wholeOwed ? 'ok' : 'quiet';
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
