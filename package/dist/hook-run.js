// The three hooks: `align hook <event> --product <id>`. Each reads
// what its product hands it on standard input, works from the store, reaches the relay only when the
// place to ask from is a minute old or "still here" is due, never reads everything (a read of
// everything is owed to the next call with time), and stops at its product's time whatever it was
// doing. In a repository on no board it does nothing and reaches nothing.
//
// - session-start: the file for the product's process, the chat's file, the chat's `agent` entry;
//   prints the board and who is working, and to check in. After its product compacted the chat, it
//   prints instead what is still live for it (`afterCompaction`), and marks what that showed as shown.
// - after-step: "still here" at most every five minutes; prints only what is new and may interrupt the
//   agent (`betweenSteps`): what is for it or its person, a collision just made real on its paths, a
//   person's new word. The rest stays new for its next call, and the step notes the time it judged up
//   to (`judgedThrough`), so that a later step opens nothing until the store takes something newer.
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
import { notHereReply } from './replies.js';
import { plainOf } from './say.js';
import { newerLine } from './notices.js';
import { recordShown } from './delivery.js';
import { RELAY_KINDS, boardOf } from './shared/index.js';
import { afterCompaction, askedFor, betweenSteps, metOf, news, openOf, owedLine, pendingIds, seenAfter, seenWhole, shownOf, startWords, withOwed } from './briefing.js';
import { afterRefusal, hereFor, homeOf, isHere } from './context.js';
import { chatsOf, noteProcessChat, pruneBoard, rememberChatRepo, startChat } from './chat.js';
import { copyFor, copyKey, gitFacts, noteCopy, seenByGit } from './git-facts.js';
import { joinLinkOf } from './home.js';
import { newCall, oneBoardOf } from './paths.js';
import { keepOnBoard, takeOverPlain } from './on-board.js';
import { damagedSaid } from './check-in.js';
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
export const TURN_END_LINE = 'Align has something for this chat or its person: call find with kind questions (or run align find --kind questions), answer what you know there with the call it gives, then end your turn.';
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
/** Overlaps a hook sees that neither the work's `met` nor the chat's file holds yet. */
function metSince(work, file, meeting, at) {
    const held = new Set(metOf(work, file));
    return [...new Set(meeting)].filter((id) => !held.has(id)).map((id) => ({ work: id, at }));
}
function openWork(board, here, file, chat) {
    const mine = board.agents.find((agent) => agent.member === here.member && agent.session === chat);
    return mine?.open.find((work) => work.id === file?.work) ?? mine?.open[0] ?? null;
}
export async function runHook(event, product, input, { cwd = process.cwd(), deadline, preview = false }) {
    const steps = [];
    const say = (step) => steps.push(step);
    newCall();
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
    // Every folder open in the chat is judged, its own folder among them (paths.ts, oneBoardOf): a chat works on one board.
    // Preserve nearby-board suggestions for session start and explicit hook diagnostics.
    const discoverNearby = preview || event === 'session-start';
    const among = input.folders !== undefined ? oneBoardOf(home, [...(input.cwd === null ? [] : [input.cwd]), ...input.folders], (board) => joinLinkOf(home, board) !== null, input.cwd, discoverNearby) : null;
    if (among !== null && 'boards' in among) {
        // Its repository remembered from before is no longer the chat's: a later call must not go there.
        if (!preview && product.sharedProcess)
            rememberChatRepo(home, product, input.chat, null);
        return { steps: [`Nothing to do: the chat's folders are on more than one board, ${among.boards}.`], output: '' };
    }
    if (among !== null && among.note !== undefined)
        say(among.note);
    if (among?.cwd != null && (input.cwd === null || among.note))
        input = { ...input, cwd: among.cwd };
    const folder = input.cwd ?? cwd;
    const here = await hereFor({ home, folder, product, deadline, chat: input.chat, discoverNearby });
    if (!preview && product.sharedProcess) {
        const bound = input.cwd !== null && event !== 'session-end' && isHere(here);
        rememberChatRepo(home, product, input.chat, bound ? here : null);
    }
    // The copy of the repository this step ran in, for the chat's check-ins (git-facts.ts).
    if (!preview && input.cwd !== null && event !== 'session-end' && isHere(here) && here.at !== null)
        noteCopy(home, product.id, input.chat, here.at, input.subagent);
    if (!isHere(here)) {
        // Off every board too, the chat is noted by its product's process, for the calls after it: which chat
        // a process is never waits on a board (chat.ts, chatOf).
        if (!preview && event === 'session-start')
            noteProcessChat(home, product, input.chat ?? '');
        say(`Nothing to do in ${folder}: ${here.why === 'board-not-held' ? 'its .align-board names a board this computer has not joined' : here.why === 'no-board' ? 'its repository is on no board on this computer' : here.why === 'no-repository' ? 'it is in no git repository' : here.why === 'not-linked' ? 'this computer is not linked' : here.why}.`);
        // Where something of Align is here (a damaged or unjoined file, a board beside it, a board it left),
        // the chat is told at its start what a tool call there would say; elsewhere a hook stays silent.
        const sign = here.why === 'malformed' || here.why === 'board-not-held' || (here.why === 'no-board' && (here.near !== undefined || here.left !== undefined));
        return { steps, output: sign && event === 'session-start' ? product.hookOutput('session-start', `ALIGN: ${notHereReply(null, here).text}`) : '' };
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
        // What calls before this hook left under the process's plain id is this chat's (on-board.ts). A hook
        // that cannot finish it leaves it for the chat's next call.
        const handedOver = preview ? null : (await takeOverPlain(here, started.chat, { deadline }).catch(() => [])).join('\n') || null;
        if (handedOver !== null)
            say('Checked for earlier work from this process.');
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
        const me = { member: here.member, session: started.chat, client: product.id, model: started.model, ...plainOf(here) };
        // Startup summarizes work only. Keep pending posts for the first call or hook.
        await chats.change(started.chat, product.id, (was) => (was.shownThrough === null ? { ...was, ...seenWhole(board, me, was, readAt, pendingIds(board, me)) } : was), { deadline });
        const update = await newerLine({ here, chat: started.chat, chats, file }, { deadline, preview });
        // Folders of the chat left out as on no board are said once, at its start.
        const leftOut = among !== null && 'cwd' in among ? among.note ?? null : null;
        if (!(file.owed.rules && started.owedRules))
            return { steps, output: product.hookOutput('session-start', [handedOver, update, leftOut, damagedOf(here, board) ?? startWords(board, me, here.repo)].filter(Boolean).join('\n\n')) };
        // Compacted: what is still live for the chat, restated unasked. What it shows is marked shown.
        const work = openWork(board, here, file, started.chat);
        const copy = work === null || here.at === null || here.repo === null ? null : copyOf({ ...here, at: here.at }, product, started.chat, copyKey(work.id, here.repo));
        const restated = afterCompaction({
            board, me, work, repo: here.repo, git: here.at === null ? {} : gitFacts(copy ?? here.at.root), moved: [], leftOpen: [], leftOut: [], team: false,
            seen: file, whole: false, rulesShown: file.rulesShown, asOf: null,
        }, copy);
        say(`The chat was compacted: what is still live for it is restated, ${restated.text.length} characters.`);
        if (!preview && restated.emitted.length > 0) {
            await chats.change(started.chat, product.id, (was) => ({ ...was, ...seenAfter(was, null, shownOf(board, me, restated.emitted), was.held.filter((id) => !restated.emitted.includes(id))) }), { deadline });
            await recordShown(here, started.chat, board, restated.emitted, deadline - 300);
        }
        return { steps, output: product.hookOutput('session-start', [handedOver, update, leftOut, damagedOf(here, board), restated.text].filter(Boolean).join('\n\n')) };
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
        const me = { member: here.member, session: chat, client: product.id, model: file.model, ...plainOf(here) };
        const told = news(board, me, openOf(openWork(board, here, file, chat), file, seenByGit(here, chat, 'server', openWork(board, here, file, chat)?.id)), file, readAt, [], 'mine');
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
        const me = { member: here.member, session: chat, client: product.id, model: file.model, ...plainOf(here) };
        if (held !== null && (askedFor(held, me, null).waiting.length > 0 || owedLine(held, me) !== '')) {
            say('A question of this chat waits for a reply, or one asked of it by name waits for its own: the relay is asked sooner.');
            if (await catchUp(here, deadline, say, OWED_FRESH_MS) === 'gone')
                return { steps, output: '' };
        }
    }
    // Give board news the full hook budget. Offer an update on a quiet step.
    const update = () => newerLine({ here, chat, chats, file }, { deadline, preview });
    const cursor = here.board.store.cursor();
    // Whether this step can say nothing without opening the board. Four marks decide it, and none can go:
    // - `shownThrough`, by every call: what the store took up to then was shown, but for `held`, what was
    //   owed and not shown. The hook never moves it, because what it holds back must stay new.
    // - `judgedThrough` and `quietHeld`, by the hook: what the store took up to `judgedThrough` was judged,
    //   and of `held` then, `quietHeld` cannot interrupt.
    // The invariant: nothing that may interrupt is unjudged when (1) the store took nothing after both
    // marks, and (2) every held id is in `quietHeld`, and (3) no call has moved `shownThrough` past
    // `judgedThrough`. A call that did may have held again an item that changed since it was judged
    // quiet (`align wait` holding a merge onto this chat's paths): then `quietHeld` says nothing.
    const judgedLast = file.judgedThrough != null && file.judgedThrough >= file.shownThrough;
    const judged = judgedLast ? file.judgedThrough : file.shownThrough;
    const quiet = file.held.every((id) => judgedLast && file.quietHeld.includes(id));
    if (cursor?.newest != null && cursor.newest <= judged && quiet) {
        say('The store has taken nothing since this chat was last shown the board, or since a step held it back, so nothing was opened.');
        return { steps, output: product.hookOutput('after-step', await update() ?? '') };
    }
    const readAt = cursor?.read ?? null;
    const board = await boardNow(here, deadline);
    if (board === null) {
        say('The store holds nothing yet, so there is no news for this chat.');
        return { steps, output: '' };
    }
    const me = { member: here.member, session: chat, client: product.id, model: file.model, ...plainOf(here) };
    const open = openWork(board, here, file, chat);
    // Whether a merged commit is in the main branch here is asked of git only for a merge onto this work, in the copy it was checked in from.
    const work = openOf(open, file, seenByGit(here, chat, 'server', open?.id));
    const told = betweenSteps(board, me, work, file, readAt, product.hookChars);
    say(told.text === '' ? 'Nothing new that may interrupt this chat: what is new waits for its next check-in.' : 'Something new may interrupt this chat: for it or its person, a collision on its work, or a person\'s word.');
    // Work met here before any check-in has: kept in the chat's own file for the next call to write (no hook writes the board).
    const met = open === null ? [] : metSince(open, file, told.met, board.now);
    const quietChanged = told.quiet.length !== file.quietHeld.length || told.quiet.some((id) => !file.quietHeld.includes(id));
    if (!preview && (told.text !== '' || told.rulesShown !== null || quietChanged || met.length > 0 || (readAt !== null && readAt !== file.judgedThrough))) {
        await chats.change(chat, product.id, (was) => ({
            // Held as the file is now, not as this step read it: what a call held meanwhile stays held, what a
            // call showed meanwhile is not held again, and what this step showed leaves the list.
            ...was, ...seenAfter(was, null, told.seen.shown, [...new Set([
                    ...was.held.filter((id) => !told.emitted.includes(id)),
                    ...told.seen.held.filter((id) => was.held.includes(id) || !file.held.includes(id)),
                ])]), judgedThrough: readAt ?? was.judgedThrough ?? null, quietHeld: told.quiet,
            met: [...was.met, ...met.filter((each) => !was.met.some((held) => held.work === each.work))],
            ...(told.rulesShown === null ? {} : { rulesShown: told.rulesShown }), ...(told.text === '' ? {} : { heardAt: new Date().toISOString() }),
        }), { deadline });
    }
    // Above it, the questions asked of this chat by name that still wait for its reply; a step with nothing says nothing.
    const output = product.hookOutput('after-step', told.text ? withOwed(board, me, told.text) : (await update() ?? ''));
    if (output && told.emitted.length > 0 && !preview)
        await recordShown(here, chat, board, told.emitted, deadline - 300);
    return { steps, output };
}
/** The copy of the repository a piece of the chat's work was checked in from (git-facts.ts). */
function copyOf(here, product, chat, work) {
    const copy = copyFor({ home: here.home, product: product.id, chat, from: 'server', at: here.at, paths: [], work });
    return 'root' in copy ? copy.root : here.at.root;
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
/** A damaged .align-board, said at the chat's start in place of the greeting, with the step that mends it (check-in.ts). */
function damagedOf(here, board) {
    const damaged = damagedSaid(here, board, 'server');
    return damaged === null ? null : `ALIGN: ${damaged}`;
}
