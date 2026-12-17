// The MCP server, over standard input and output. Nothing else may be written to standard output:
// the agent reads it as messages. Calls run one after another. The chat is found at each call
// (chat.ts, `chatOf`): the call's own `_meta` or lifted `envelope`, the file the session-start hook
// wrote for a single-chat product process, else the plain path (shared-process hosts fail closed
// when no exact conversation id is supplied). The repository folder is resolved per call from
// request metadata, startup cwd, MCP roots/list, or host conversation metadata.
import { basename, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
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
import { joinLinkOf } from './home.js';
import { repoAt, whichBoard } from './paths.js';
import { chatOf, productOf, readChatRepo } from './chat.js';
import { clientNameIn } from './product.js';
import { keepOnBoard } from './on-board.js';
import { wakeListener } from './wake.js';
import { stillInstalled } from './version.js';
import { INSTRUCTIONS, LISTED } from './tools.js';
/** How long the server takes at most to mark its chat ended once its product closes it. */
const END_MS = 2_500;
/** How long `roots/list` may take before falling back. */
const ROOTS_MS = 1_500;
const WORKSPACE_STRING_KEYS = ['cwd', 'workspacePath', 'workspaceRoot', 'projectRoot', 'rootPath', 'workspaceUri', 'rootUri'];
const WORKSPACE_LIST_KEYS = ['workspacePaths', 'workspaceUris', 'roots'];
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
function pathFromUriOrString(value) {
    if (typeof value !== 'string')
        return null;
    const trimmed = value.trim();
    if (trimmed === '')
        return null;
    if (trimmed.startsWith('file://')) {
        try {
            return fileURLToPath(trimmed);
        }
        catch {
            return null;
        }
    }
    return isAbsolute(trimmed) ? trimmed : null;
}
function collectWorkspaces(input, out, depth = 0) {
    if (!isRecord(input) || depth > 2)
        return;
    for (const key of WORKSPACE_STRING_KEYS) {
        const found = pathFromUriOrString(input[key]);
        if (found !== null)
            out.push(found);
    }
    for (const key of WORKSPACE_LIST_KEYS) {
        const list = input[key];
        if (!Array.isArray(list))
            continue;
        for (const item of list) {
            const found = pathFromUriOrString(item) ?? (isRecord(item) ? pathFromUriOrString(item.uri ?? item.path) : null);
            if (found !== null)
                out.push(found);
        }
    }
    for (const [key, value] of Object.entries(input)) {
        if (!isRecord(value))
            continue;
        if (key.startsWith('io.modelcontextprotocol/') || /antigravity|workspace|context|session/i.test(key)) {
            collectWorkspaces(value, out, depth + 1);
        }
    }
}
/** Workspace paths carried in an MCP call's `_meta` or lifted `envelope`. */
export function workspaceFromMeta(meta, envelope) {
    const found = [];
    collectWorkspaces(meta, found);
    collectWorkspaces(envelope, found);
    return [...new Set(found)];
}
function disambiguateRepos(repos, given, home) {
    const paths = Array.isArray(given.paths) ? given.paths : typeof given.paths === 'string' ? [given.paths] : [];
    const byPath = new Set();
    for (const raw of paths) {
        if (typeof raw !== 'string' || !isAbsolute(raw))
            continue;
        for (const repo of repos) {
            if (raw === repo.root || raw.startsWith(`${repo.root}${sep}`))
                byPath.add(repo);
        }
    }
    if (byPath.size > 1)
        return null;
    const wantedRepo = typeof given.repo === 'string' ? given.repo.trim() : '';
    if (wantedRepo !== '') {
        const byName = repos.filter((repo) => {
            if (basename(repo.root) === wantedRepo)
                return true;
            const found = whichBoard(home, repo.root, (board) => joinLinkOf(home, board) !== null);
            return found.on && found.repo === wantedRepo;
        });
        if (byName.length !== 1 || (byPath.size && !byPath.has(byName[0])))
            return null;
        return byName[0];
    }
    return [...byPath][0] ?? null;
}
function pickRepo(candidates, home, given, source) {
    const unique = new Map();
    for (const folder of candidates) {
        const repo = repoAt(folder);
        if (repo !== null && !unique.has(repo.gitDir))
            unique.set(repo.gitDir, repo);
    }
    const repos = [...unique.values()];
    if (repos.length === 0)
        return { ok: true, cwd: null };
    if (repos.length === 1)
        return { ok: true, cwd: repos[0].root };
    // Membership alone cannot identify the intended workspace.
    const matched = disambiguateRepos(repos, given, home);
    if (matched !== null)
        return { ok: true, cwd: matched.root };
    const names = repos.map((repo) => basename(repo.root)).join(', ');
    return {
        ok: false,
        error: `Multiple repositories are open in ${source} (${names}), so Align could not tell which repository this call targets. Pass a repository-scoped path or open a single Align repository.`,
    };
}
/**
 * Resolves the git repository folder for one MCP tool call:
 * 1. Per-call workspace metadata (`_meta` or `envelope`), when present.
 * 2. Conversation metadata for the exact chat, when available.
 * 3. Startup `cwd`, when it is already inside a git repository.
 * 4. MCP `roots/list` workspace URIs, when the client advertises roots.
 * 5. Recent exact-chat binding for a shared host without a workspace.
 * 6. Startup `cwd` as fallback (so `notHereReply` says `no-repository`, and `boards` still lists boards).
 */
export async function resolveMcpCwd({ startupCwd, meta, envelope, getRoots, product, env = process.env, home, given = {} }) {
    const fromMeta = workspaceFromMeta(meta, envelope);
    if (fromMeta.length > 0) {
        const picked = pickRepo(fromMeta, home, given, 'MCP request metadata');
        if (!picked.ok)
            return picked;
        if (picked.cwd !== null)
            return { ok: true, cwd: picked.cwd };
        return { ok: false, error: 'The workspace supplied for this call is outside a Git repository.' };
    }
    const exactChat = product.chatFromMeta(meta, envelope);
    if (exactChat && product.workspaceOfChat !== undefined) {
        const folder = await product.workspaceOfChat(exactChat, env).catch(() => null);
        if (folder !== null && repoAt(folder) !== null)
            return { ok: true, cwd: folder };
    }
    if (repoAt(startupCwd) !== null)
        return { ok: true, cwd: startupCwd };
    if (getRoots !== undefined) {
        const rootUris = await getRoots().catch(() => []);
        const rootPaths = rootUris.map(pathFromUriOrString).filter((each) => each !== null);
        if (rootPaths.length > 0) {
            const picked = pickRepo(rootPaths, home, given, 'MCP roots');
            if (!picked.ok)
                return picked;
            if (picked.cwd !== null)
                return { ok: true, cwd: picked.cwd };
        }
        // An open non-Git workspace must not inherit the chat's previous repository.
        if (rootUris.length > 0)
            return { ok: true, cwd: startupCwd };
    }
    if (exactChat) {
        const route = readChatRepo(home, product, exactChat);
        if (route) {
            // A deleted nested repo can resolve to its parent. A checkout can also change boards.
            const found = whichBoard(home, route.root, (board) => joinLinkOf(home, board) !== null);
            if (!found.on || found.at.root !== route.root || found.board !== route.board || found.repo !== route.repo || found.note === 'board-not-held') {
                return { ok: false, error: 'This chat’s repository has changed. Run an Align command in the current repository to reconnect.' };
            }
            return { ok: true, cwd: route.root };
        }
    }
    return { ok: true, cwd: startupCwd };
}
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
    /** The last chat a call came from, to mark ended when a single-chat product closes the server. */
    let lastChat = null;
    let lastCwd = cwd;
    const listener = wakeListener(cwd, version);
    async function end() {
        listener.close();
        const deadline = Date.now() + END_MS;
        setTimeout(() => process.exit(0), END_MS).unref();
        try {
            await last;
            if (!stillInstalled(version) || product.sharedProcess)
                process.exit(0);
            const home = homeOf();
            const here = await hereFor({ home, folder: lastCwd, product, deadline });
            if (isHere(here)) {
                const chat = lastChat ?? chatOf({ home, boardId: here.conn.boardId, product, handed: { meta: null } }).chat;
                if (chat !== '')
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
            const home = homeOf();
            const resolved = await resolveMcpCwd({ startupCwd: cwd, meta, envelope, getRoots, product, env: process.env, home, given });
            if (!resolved.ok)
                return { text: resolved.error, ok: false };
            const callCwd = resolved.cwd;
            const handed = { meta, envelope };
            const context = { product, handed, cwd: callCwd, from: 'server' };
            // The chat, as the tool will find it, kept for when the server is closed.
            const here = await hereFor({ home, folder: callCwd, product }).catch(() => null);
            if (here && isHere(here)) {
                const identity = chatOf({ home, boardId: here.conn.boardId, product, handed });
                if (identity.from !== 'missing') {
                    lastChat = identity.chat;
                    lastCwd = here.at.root;
                    if (identity.from === 'call' && product.wakeEnabled?.(process.env))
                        listener.register(here, identity.chat);
                }
            }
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
