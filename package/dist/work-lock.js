import { join } from 'node:path';
import { handoffTarget, holdChat } from './chat.js';
import { takeLock } from './home.js';
/**
 * A single local board lock covers every repository a work can claim, including
 * siblings named only by on and separate clones. Refresh the board while held.
 * Take chat locks first, in stable order, so checkout and handoff cannot race
 * even when the chat is switching boards. Other boards can proceed independently.
 */
export async function withWorkLock(here, sessions, run, deadline) {
    const until = deadline === undefined ? Date.now() + 30_000 : deadline - 1000;
    const wait = () => Math.max(0, until - Date.now());
    const releases = [];
    try {
        for (const session of [...new Set(sessions)].sort()) {
            releases.push(await holdChat(here.home, here.product, session, wait()));
        }
        releases.push(await takeLock(join(here.home.root, 'claims', here.conn.boardId), { waitMs: wait() }));
        return await run();
    }
    finally {
        for (const release of releases.reverse())
            release();
    }
}
/** A process can acquire its name while a call waits, even before the first chat file exists. */
export function withActiveWork(call, tool, run) {
    const { here, chat } = call;
    return withWorkLock(here, [chat], async () => {
        const file = await call.chats.read(chat);
        if (file?.handedTo !== undefined || (call.source === 'plain' && handoffTarget(here.home, here.product, chat) !== null)) {
            return { ok: false, text: `NOT SAVED\nThis process has handed its work to a named chat. Retry ${tool} from that chat.` };
        }
        // A check-in replaces the whole scope. Never let an attempted continuation
        // overwrite the named work while a second scope is waiting for checkout.
        if (tool === 'check_in' && file?.pendingSources?.length) {
            return { ok: false, text: ['NOT SAVED', ...call.once, 'Finish the current work with check_out before checking in again.'].join('\n') };
        }
        return run({ ...call, file });
    });
}
