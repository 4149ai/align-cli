// `align news` and `align wait` on the core (the coordinating session's reading 4, 2026-12-14): what is
// new on the board for this chat since its last call. `news` says it now; `wait`, run by an agent that
// has finished while its chat stays open, reads the board every so often until something is there for
// this chat or its person, says it and ends: a question or a notice put to it, a question for its
// person, an answer to a question it asked or joined, a recipient that checked out without answering.
// Other agents' work is not that: it does not end the wait, and stays new for the chat's next call
// (2026-12-16; until then any news ended it, and the agent had to start it again). What either shows
// moves the chat's `shownThrough`, as every call's news does.
import { POLL_MS } from './wake.js';
import { liveClient } from './live.js';
import { ownVersion, stillInstalled } from './version.js';
import { isReply, openCall } from './call.js';
import { newsFor } from './news-read.js';
import { keptSettings } from './client-settings.js';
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
export async function newsNow({ product, cwd }) {
    const call = await openCall({ tool: 'news', product, cwd, from: 'shell' });
    if (isReply(call))
        return call;
    const found = await newsFor('news', call);
    if (isReply(found))
        return found;
    return { text: [...call.once, found.text === '' ? 'Nothing new on the board for you since your last call.' : found.text].filter(Boolean).join('\n\n'), ok: true };
}
/** Reads until something is new, the time is up, or what started it has ended. */
export async function waitFor({ product, cwd }, { minutes, gone = () => false, sleep = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
    const version = ownVersion();
    const started = Date.now();
    const call = await openCall({ tool: 'wait', product, cwd, from: 'shell' });
    if (isReply(call))
        return call;
    // As the relay last set them, within the client's bounds (client-settings.ts).
    const settings = keptSettings(call.here.home).wait;
    const longest = minutes ?? settings.longestMinutes;
    const every = settings.everySeconds * 1000;
    const client = liveClient(version);
    const binding = { chat: call.chat, cwd, board: call.here.conn.boardId, member: call.here.member };
    try {
        for (;;) {
            if (gone())
                return { text: WAIT_GONE, ok: true };
            const found = stillInstalled(version)
                ? await newsFor('wait', call)
                : (await client.run({ kind: 'wait', product: product.id, binding })).found;
            if (isReply(found))
                return found;
            if (found.text !== '')
                return { text: `${WAIT_TITLE}\n\n${found.text}\n\n${WAIT_THEN}`, ok: true };
            // Sooner while this chat's own question waits for a reply.
            const next = found.asked ? Math.min(every, ASKED_EVERY_MS) : every;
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
