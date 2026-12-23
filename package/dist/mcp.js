// The harness connects once. Keep protocol state here and pass each call's
// metadata to the current client, including Codex's lifted envelope fields.
import { Server } from '@modelcontextprotocol/server';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import {} from './mcp-tools.js';
import { clientNameIn } from './product.js';
import { instructionsFor } from './tools.js';
import { productOf } from './products/index.js';
import { homeOf } from './context.js';
import { scheduleUpdate } from './automatic.js';
import { liveClient, UpdateUnavailable, WorkerFailure } from './live.js';
import { POLL_MS } from './wake.js';
export { resolveMcpCwd, workspaceFromMeta } from './mcp-tools.js';
const ROOTS_MS = 1_500;
const END_MS = 2_500;
export function serve(cwd, version) {
    let last = Promise.resolve();
    let binding = null;
    let clientName = null;
    let ending = false;
    const closed = new Int32Array(new SharedArrayBuffer(4));
    let ticking = false;
    const watches = new Map();
    let notify = () => { };
    const client = liveClient(version, () => notify());
    // Keep exact local registrations across a swap, including the original
    // expiry and backoff. A concurrent call may renew one during a sweep.
    const timer = setInterval(async () => {
        scheduleUpdate(homeOf());
        if (ticking)
            return;
        ticking = true;
        const sessions = [...watches.values()];
        try {
            // The sweep also takes up chats that hooks or shell commands registered (wake.ts), so it runs with none here.
            const result = await client.run({ kind: 'poll', sweep: { sessions, closed } });
            const keep = new Map(result.sessions.map(item => [item.chat, item]));
            for (const item of result.sessions)
                if (!watches.has(item.chat))
                    watches.set(item.chat, item);
            for (const item of sessions) {
                if (watches.get(item.chat) !== item)
                    continue;
                const next = keep.get(item.chat);
                if (next)
                    watches.set(item.chat, next);
                else
                    watches.delete(item.chat);
            }
        }
        catch { /* Retry with the same registrations on the next sweep. */ }
        finally {
            ticking = false;
        }
    }, POLL_MS).unref();
    async function end() {
        if (ending)
            return;
        ending = true;
        Atomics.store(closed, 0, 1); // stop an in-flight wake in either generation
        clearInterval(timer);
        const deadline = Date.now() + END_MS;
        setTimeout(() => process.exit(0), END_MS).unref();
        try {
            await last;
            await client.run({ kind: 'end', cwd, clientName, last: binding, deadline });
        }
        catch { /* best effort during shutdown */ }
        client.close();
        process.exit(0);
    }
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
        process.on(signal, () => void end());
    process.stdin.on('close', () => void end());
    const product = productOf(process.env, { named: process.env.ALIGN_CLIENT ?? null });
    function createServer() {
        const server = new Server({ name: 'align', version }, { capabilities: { tools: { listChanged: true } }, instructions: instructionsFor(product) });
        notify = () => { void server.sendToolListChanged().catch(() => { }); };
        let cachedRoots = null;
        server.setNotificationHandler('notifications/roots/list_changed', () => {
            cachedRoots = null;
        });
        async function getRoots() {
            if (!server.getClientCapabilities()?.roots)
                return [];
            if (cachedRoots !== null)
                return cachedRoots;
            try {
                const got = await Promise.race([
                    server.listRoots(),
                    new Promise((resolve) => setTimeout(() => resolve(null), ROOTS_MS).unref()),
                ]);
                if (got === null)
                    return [];
                cachedRoots = got.roots.map((root) => root.uri);
                return cachedRoots;
            }
            catch {
                return [];
            }
        }
        server.setRequestHandler('tools/list', async () => ({ tools: await client.list() }));
        server.setRequestHandler('tools/call', async ({ params }, ctx) => {
            const reply = last.then(async () => {
                const envelope = ctx.mcpReq.envelope;
                clientName ??= server.getClientVersion()?.name ?? clientNameIn(envelope);
                const result = await client.run({ kind: 'tool', call: {
                        name: params.name, given: params.arguments ?? {}, meta: params._meta, envelope, clientName, cwd,
                    } }, getRoots);
                if (result.binding)
                    binding = result.binding;
                if (result.watch)
                    watches.set(result.watch.chat, result.watch);
                scheduleUpdate(homeOf());
                return result.reply;
            });
            last = reply.catch(() => { });
            try {
                const { text, ok } = await reply;
                // A reply that did nothing or was not saved is an error to the harness too, as the shell's exit code says it.
                return { content: [{ type: 'text', text }], ...(ok ? {} : { isError: true }) };
            }
            catch (error) {
                if (!(error instanceof WorkerFailure))
                    process.stderr.write(`align: ${error instanceof Error ? error.stack : String(error)}\n`);
                return { content: [{ type: 'text', text: error instanceof UpdateUnavailable ? error.message : 'Align could not complete this call. Check align news before retrying.' }], isError: true };
            }
        });
        return server;
    }
    if (product.initializeStdio) {
        void createServer().connect(new StdioServerTransport());
    }
    else {
        serveStdio(createServer);
    }
}
