// A product that runs a hook in the background at each turn end, and starts a turn in the same chat
// when that hook ends a set way (Claude Code's asyncRewake: exit 2, its words on stderr), is woken
// here: `align hook listen|busy --product <id>`, for any product with a `listener`. The foreground
// turn-end hook stays apart from it. The product gives only its fixed words and how it is told.
import { setTimeout as delay } from 'node:timers/promises';
import { liveClient } from './live.js';
import { randomUUID } from 'node:crypto';
import { chatsOf } from './chat.js';
import { hereFor, homeOf, isHere } from './context.js';
import { wakeAllowed } from './product.js';
import { ownVersion } from './version.js';
import { listening, registration, POLL_MS } from './wake.js';
export async function idleListenerHook(product, mode) {
    const listener = product.listener;
    if (!listener)
        return 0;
    try {
        if (process.stdin.isTTY)
            return 0;
        let stdin = '';
        for await (const chunk of process.stdin)
            stdin += chunk;
        const raw = JSON.parse(stdin);
        const { chat, cwd, subagent, event } = product.readHook(raw);
        if (!chat || !cwd || subagent || !/^[\w-]{1,128}$/.test(chat))
            return 0;
        if (mode === 'listen' ? event !== 'turn-end' : !listener.isPrompt(raw))
            return 0;
        const home = homeOf();
        if (!wakeAllowed(home.root, product))
            return 0;
        const here = await hereFor({ home, folder: cwd, product, chat, discoverNearby: false });
        if (!isHere(here))
            return 0;
        const chats = chatsOf(home, here.sealer);
        if (!listening(await chats.read(chat), chat, product))
            return 0;
        // Only the most recent turn end may wake this chat. The person's next prompt
        // cancels a pending listener, even when the new turn takes a long time.
        const token = mode === 'listen' ? randomUUID() : null;
        await chats.change(chat, product.id, file => ({ ...file, idleListener: token, ...(token ? {} : { turn: { state: 'working', at: Date.now() } }) }));
        if (!token)
            return 0;
        const client = liveClient(ownVersion());
        const initial = registration(here, chat);
        let sessions = [initial];
        try {
            while (sessions.length && Date.now() < initial.until) {
                await delay(POLL_MS);
                try {
                    const result = await client.run({ kind: 'poll', sweep: { sessions, token } });
                    if (result.signal) {
                        process.stderr.write(`${listener.notice}\n`);
                        return listener.wakeCode;
                    }
                    sessions = result.sessions;
                }
                catch { /* installation in progress, keep the same turn-end token */ }
            }
        }
        finally {
            client.close();
        }
    }
    catch {
        // A missing or malformed hook input, settings file or board never wakes the chat.
    }
    return 0;
}
