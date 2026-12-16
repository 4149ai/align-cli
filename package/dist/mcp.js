// The MCP server, over standard input and output. Nothing else may be written to standard output:
// the agent reads it as messages. Calls run one after another. The chat is found at each call
// (chat.ts, `chatOf`): the call's own `_meta`, the file the session-start hook wrote for the
// product's process, else the plain path. When its product closes it, the server marks the chat
// ended, as the session-end hook does, in the same time and with one call.
import { Server } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { answer } from './answer.js';
import { boards } from './boards.js';
import { ask } from './ask.js';
import { checkIn } from './check-in.js';
import { checkOut } from './check-out.js';
import { feedback } from './feedback.js';
import { find } from './find.js';
import { map } from './map.js';
import { resource } from './resource.js';
import { rule } from './rule.js';
import { hereFor, homeOf, isHere } from './context.js';
import { chatOf, productOf } from './chat.js';
import { clientNameIn } from './product.js';
import { keepOnBoard } from './on-board.js';
import { stillInstalled } from './version.js';
import { INSTRUCTIONS, LISTED } from './tools.js';
/** How long the server takes at most to mark its chat ended once its product closes it. */
const END_MS = 2_500;
export function serve(cwd, version) {
    /** Calls run one after another: two at once would race for the same chat. */
    let last = Promise.resolve();
    let product = productOf(process.env);
    /**
     * The product, once a call has carried the client's name: from the opening (`initialize`), else from
     * the call's envelope (the 2026-07-28 opening, which Codex 0.177.4 uses). Decided at the first such
     * call and never changed by a later one.
     */
    let named = null;
    /** The last chat a call came from, to mark ended when the product closes the server. */
    let lastChat = null;
    async function end() {
        const deadline = Date.now() + END_MS;
        setTimeout(() => process.exit(0), END_MS).unref();
        try {
            await last;
            if (!stillInstalled(version))
                process.exit(0);
            const home = homeOf();
            const here = await hereFor({ home, folder: cwd, product, deadline });
            if (isHere(here)) {
                const chat = lastChat ?? chatOf({ home, boardId: here.conn.boardId, product, handed: { meta: null } }).chat;
                await keepOnBoard(here, chat, { ended: true, membersHeld: true, deadline });
            }
        }
        catch {
            // nothing more can be done in the time left
        }
        process.exit(0);
    }
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
        process.on(signal, () => void end());
    process.stdin.on('close', () => void end());
    serveStdio(() => {
        const server = new Server({ name: 'align', version }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
        async function run(name, given, meta, envelope) {
            if (!stillInstalled(version))
                return {
                    ok: false,
                    text: 'Align changed on disk. This MCP server did not run the call. Check align --version and align status in this checkout. Use the installed CLI for this session, starting with align news, then retry the operation there. Reconnect Align MCP to refresh its tools.',
                };
            if (named === null) {
                const clientName = server.getClientVersion()?.name ?? clientNameIn(envelope);
                if (clientName)
                    named = productOf(process.env, { clientName });
            }
            product = named ?? productOf(process.env);
            const context = { product, handed: { meta }, cwd, from: 'server' };
            const home = homeOf();
            // The chat, as the tool will find it, kept for when the server is closed.
            const here = await hereFor({ home, folder: cwd, product }).catch(() => null);
            if (here !== null && isHere(here))
                lastChat = chatOf({ home, boardId: here.conn.boardId, product, handed: { meta } }).chat;
            if (name === 'check_in')
                return checkIn(given, context);
            if (name === 'check_out')
                return checkOut(given, context);
            if (name === 'ask')
                return ask(given, context);
            if (name === 'answer')
                return answer(given, context);
            if (name === 'find')
                return find(given, context);
            if (name === 'rule')
                return rule(given, context);
            if (name === 'resource')
                return resource(given, context);
            if (name === 'map')
                return map(given, context);
            if (name === 'boards')
                return boards(given, context);
            if (name === 'feedback')
                return feedback(given, context);
            return { text: `There is no tool called ${name}.`, ok: false };
        }
        server.setRequestHandler('tools/list', () => ({ tools: LISTED }));
        // On the 2026-07-28 protocol the SDK lifts the client's `io.modelcontextprotocol/*` keys out of
        // `_meta` into the envelope, which is where the client's name is.
        server.setRequestHandler('tools/call', async ({ params }, ctx) => {
            const reply = last.then(() => run(params.name, params.arguments ?? {}, params._meta, ctx.mcpReq.envelope));
            last = reply.catch(() => { });
            try {
                // A reply such as "not linked" is for the agent to act on, not a failure of the tool.
                return { content: [{ type: 'text', text: (await reply).text }] };
            }
            catch (error) {
                process.stderr.write(`align: ${error instanceof Error ? error.stack : String(error)}\n`);
                return { content: [{ type: 'text', text: 'Align failed. Carry on with your work and tell your person.' }], isError: true };
            }
        });
        return server;
    });
}
