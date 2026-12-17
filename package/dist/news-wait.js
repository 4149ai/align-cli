// `align news` and `align wait` on the core (the coordinating session's reading 4, 2026-12-14): what is
// new on the board for this chat since its last call. `news` says it now; `wait`, run by an agent that
// has finished while its chat stays open, reads the board every so often until something is there for
// this chat or its person, says it and ends: a question or a notice put to it, a question for its
// person, an answer to a question it asked or joined, a recipient that checked out without answering.
// Other agents' work is not that: it does not end the wait, and stays new for the chat's next call
// (2026-12-16; until then any news ended it, and the agent had to start it again). What either shows
// moves the chat's `shownThrough`, as every call's news does (push U6).
import { listening, pendingWake, WAKE_SIGNAL, POLL_MS } from './wake.js';
import { newerLine } from './notices.js';
import { liveClient } from './live.js';
import { ownVersion, stillInstalled } from './version.js';
import { recordShown } from './delivery.js';
import { NOTHING_SEEN, askedFor, news, owedLine, seenAfter } from './briefing.js';
import { isReply, openCall, readBoard } from './call.js';
import { DEFAULT_CLIENT_SETTINGS, forAgent, lineOfChat } from './shared/index.js';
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
/** How often align wait reads the board while a question this chat asked or joined still waits for a reply: an answer is what it waits for. */
export const ASKED_EVERY_MS = POLL_MS;
/** Only manual news adds pointers. A pending reply must never wake a waiting chat again. */
export async function newsFor(tool, call) {
    const got = tool === 'signal' ? await readBoard('wait', call, { observeOnly: true }) : await readBoard(tool, call);
    if (isReply(got))
        return got;
    const { here, chat, chats } = call;
    const file = await chats.read(chat);
    if (tool === 'signal') {
        if (call.source === 'plain' || !listening(file, chat, here.product)) {
            return { text: 'No matching open Align session to listen for.', ok: false };
        }
        const ready = got.asOf === null && pendingWake(got.board, here.member, chat, here.product).length > 0;
        return { text: ready ? WAKE_SIGNAL : '', asked: false };
    }
    const mine = got.board.agents.find((agent) => agent.member === here.member && agent.session === chat);
    const held = new Set(Object.values(file?.work ?? {}));
    const work = mine?.open.find((each) => held.has(each.id)) ?? mine?.open[0] ?? null;
    const me = { member: here.member, session: chat, client: here.product.id, model: file?.model ?? null };
    const told = news(got.board, me, work, file ?? NOTHING_SEEN, got.readAt, [], tool === 'news' ? undefined : 'mine');
    const asked = askedFor(got.board, me, null).waiting.length > 0;
    if (told.emitted.length || (tool === 'news' && file?.shownThrough))
        await chats.change(chat, here.product.id, (was) => ({ ...was, ...seenAfter(was, told.seen.shownThrough, told.seen.shown, told.seen.held) }));
    if (got.asOf === null)
        await recordShown(here, chat, got.board, told.emitted);
    const text = [told.text, await newerLine({ ...call, file }, { waiting: tool === 'wait' })].filter(Boolean).join('\n\n');
    // What ends a wait says first which questions asked of this chat by name still wait for its reply.
    if (tool === 'wait')
        return { text: text && [owedLine(got.board, me), text].filter(Boolean).join('\n\n'), asked };
    // A hook may have delivered the current revision before the agent saw it.
    // Acknowledging it is not an answer. Never repeat a post printed above.
    const line = lineOfChat(got.board, here.member, chat);
    const pending = forAgent(got.board, me).forYou.filter(({ question }) => question.asked.to === 'selected' && !told.emitted.includes(question.id) &&
        got.board.deliveries.get(question.id)?.some(r => r.line === line && (r.stage === 'Delivered' || r.stage === 'Acknowledged')));
    if (!pending.length)
        return { text, asked };
    const pointers = pending.slice(0, 3).map(({ question }) => '  align find --id ' + question.id);
    if (pending.length > pointers.length)
        pointers.push(`  ${pending.length - pointers.length} more. Run align check-out --preview to review pending requests.`);
    return { text: [text, (got.asOf ? 'Last known requests for your reply' : 'Still waiting for your reply') + '\n' + pointers.join('\n')].filter(Boolean).join('\n\n'), asked };
}
export async function newsNow({ product, cwd }) {
    const call = await openCall({ tool: 'news', product, cwd, from: 'shell' });
    if (isReply(call))
        return call;
    const found = await newsFor('news', call);
    if (isReply(found))
        return found;
    return { text: found.text === '' ? 'Nothing new on the board for you since your last call.' : found.text, ok: true };
}
/** Reads until something is new, the time is up, or what started it has ended. */
export async function waitFor({ product, cwd }, { signal = false, minutes, gone = () => false, sleep = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
    const version = ownVersion();
    const started = Date.now();
    const call = await openCall({ tool: 'wait', product, cwd, from: 'shell' });
    if (isReply(call))
        return call;
    const settings = DEFAULT_CLIENT_SETTINGS.wait;
    const longest = minutes ?? settings.longestMinutes;
    const every = settings.everySeconds * 1000;
    const client = liveClient(version);
    const binding = { chat: call.chat, cwd, board: call.here.conn.boardId, member: call.here.member };
    try {
        for (;;) {
            if (gone())
                return { text: WAIT_GONE, ok: true };
            const found = stillInstalled(version)
                ? await newsFor(signal ? 'signal' : 'wait', call)
                : (await client.run({ kind: 'wait', product: product.id, binding, signal })).found;
            if (isReply(found))
                return found;
            if (signal && gone())
                return { text: WAIT_GONE, ok: true };
            if (signal && found.text)
                return { text: WAKE_SIGNAL, ok: true };
            if (found.text !== '')
                return { text: `${WAIT_TITLE}\n\n${found.text}\n\n${WAIT_THEN}`, ok: true };
            // Sooner while this chat's own question waits for a reply.
            const next = signal || found.asked ? Math.min(every, ASKED_EVERY_MS) : every;
            if (Date.now() + next > started + longest * 60_000)
                return { text: waitedFor(longest), ok: true };
            // In short steps, so that it stops within seconds of what started it ending.
            for (let left = next; left > 0 && !gone(); left -= GONE_EVERY_MS)
                await sleep(Math.min(left, GONE_EVERY_MS));
        }
    }
    finally {
        client.close();
    }
}
