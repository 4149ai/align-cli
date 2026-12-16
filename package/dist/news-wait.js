// `align news` and `align wait` on the core (the coordinating session's reading 4, 2026-12-14): what is
// new on the board for this chat since its last call. `news` says it now; `wait`, run by an agent that
// has finished while its chat stays open, reads the board every so often until something is new, says
// it and ends. What either shows moves the chat's `shownThrough`, as every call's news does: questions
// put to this chat or its person, and answers to its own, among it (push U6).
import { recordShown } from './delivery.js';
import { NOTHING_SEEN, news, seenAfter } from './briefing.js';
import { isReply, openCall, readBoard } from './call.js';
import { DEFAULT_CLIENT_SETTINGS } from './shared/index.js';
/** What align wait prints when something arrives, before it and after it. */
export const WAIT_TITLE = 'ALIGN: NEW FOR YOU OR YOUR PERSON, brought by align wait.';
export const WAIT_THEN = 'Deal with it now: answer what you can from what you know, or put it to your person. Then, if your chat stays open, run align wait again in the background.';
export const waitedFor = (minutes) => {
    const time = minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : `${minutes} minute${minutes === 1 ? '' : 's'}`;
    return `Nothing new on the board for you or your person in ${time}. Run align wait again only if your person is still working with you in this chat; otherwise leave it.`;
};
export const WAIT_GONE = 'What started align wait has ended, so align wait has stopped.';
/** How often align wait looks whether what started it has ended. */
const GONE_EVERY_MS = 5_000;
/** What is new for this chat, and moves its `shownThrough` when there is something. Empty when nothing is. */
async function newsFor(tool, call) {
    const got = await readBoard(tool, call);
    if (isReply(got))
        return got;
    const { here, chat, chats } = call;
    const file = await chats.read(chat);
    const mine = got.board.agents.find((agent) => agent.member === here.member && agent.session === chat);
    const held = new Set(Object.values(file?.work ?? {}));
    const work = mine?.open.find((each) => held.has(each.id)) ?? mine?.open[0] ?? null;
    const told = news(got.board, { member: here.member, session: chat, client: here.product.id, model: file?.model ?? null }, work, file ?? NOTHING_SEEN, got.readAt);
    if (told.emitted.length || file?.shownThrough)
        await chats.change(chat, here.product.id, (was) => ({ ...was, ...seenAfter(was, told.seen.shownThrough, told.seen.shown, told.seen.held) }));
    if (got.asOf === null)
        await recordShown(here, chat, got.board, told.emitted);
    return told.text;
}
export async function newsNow({ product, cwd }) {
    const call = await openCall({ tool: 'news', product, cwd, from: 'shell' });
    if (isReply(call))
        return call;
    const found = await newsFor('news', call);
    if (isReply(found))
        return found;
    return { text: found === '' ? 'Nothing new on the board for you since your last call.' : found, ok: true };
}
/** Reads until something is new, the time is up, or what started it has ended. */
export async function waitFor({ product, cwd }, { minutes, gone = () => false, sleep = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
    const started = Date.now();
    const call = await openCall({ tool: 'wait', product, cwd, from: 'shell' });
    if (isReply(call))
        return call;
    const settings = DEFAULT_CLIENT_SETTINGS.wait;
    const longest = minutes ?? settings.longestMinutes;
    const every = settings.everySeconds * 1000;
    for (;;) {
        if (gone())
            return { text: WAIT_GONE, ok: true };
        const found = await newsFor('wait', call);
        if (isReply(found))
            return found;
        if (found !== '')
            return { text: `${WAIT_TITLE}\n\n${found}\n\n${WAIT_THEN}`, ok: true };
        if (Date.now() + every > started + longest * 60_000)
            return { text: waitedFor(longest), ok: true };
        // In short steps, so that it stops within seconds of what started it ending.
        for (let left = every; left > 0 && !gone(); left -= GONE_EVERY_MS)
            await sleep(Math.min(left, GONE_EVERY_MS));
    }
}
