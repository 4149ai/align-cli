// These handlers are reloaded with the installed client. The harness keeps
// its original stdio connection, including its roots and exact call metadata.
import { basename, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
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
import { readConfig } from './config.js';
import { hereFor, homeOf, isHere } from './context.js';
import { joinLinkOf } from './home.js';
import { repoAt, whichBoard } from './paths.js';
import { chatOf, readChatRepo } from './chat.js';
import { PRODUCTS, productOf } from './products/index.js';
import {} from './product.js';
import { keepOnBoard } from './on-board.js';
import { keepListening } from './wake.js';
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
        if (key.startsWith('io.modelcontextprotocol/') || /workspace|context|session/i.test(key) || PRODUCTS.some((product) => product.metaKey?.test(key))) {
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
/** The products whose earlier approvals this process has looked at. */
const looked = new Set();
/**
 * What an earlier client approved in this product and this one does not is taken back at the first
 * call (product.ts, `takeBack`), since a client that updates itself runs no setup. What was taken is
 * said once, for the agent to tell its person. It only ever makes the product ask more; a failure
 * changes nothing and is not said, and the call goes on.
 */
function takenBack(product) {
    if (looked.has(product.id))
        return null;
    looked.add(product.id);
    try {
        return product.tools?.takeBack?.(readConfig(process.env, false)) ?? null;
    }
    catch {
        return null;
    }
}
export async function runTool(call, getRoots, remember, register) {
    const product = productOf(process.env, { clientName: call.clientName });
    const back = takenBack(product);
    const reply = await run(call, product, getRoots, remember, register);
    return back === null ? reply : { ...reply, text: `${reply.text}\n\nTell your person this once, as written: ${back}` };
}
async function run({ cwd, name, given, meta, envelope }, product, getRoots, remember, register) {
    const home = homeOf();
    const resolved = await resolveMcpCwd({ startupCwd: cwd, meta, envelope, getRoots, product, env: process.env, home, given });
    if (!resolved.ok)
        return { text: resolved.error, ok: false };
    const callCwd = resolved.cwd;
    const handed = { meta, envelope };
    // The chat, as the tool will find it, kept for when the server is closed; and handed to the tool.
    const here = await hereFor({ home, folder: callCwd, product }).catch(() => null);
    let identity = null;
    if (here && isHere(here)) {
        identity = chatOf({ home, boardId: here.conn.boardId, product, handed });
        if (identity.from !== 'missing') {
            remember({ chat: identity.chat, cwd: here.at.root, board: here.conn.boardId, member: here.member });
            if (identity.from === 'call' && product.wakeEnabled?.(process.env))
                register(here, identity.chat);
            // Where the wake runs apart from this server (Antigravity's sidecar), the chat file is how it finds the chat.
            else if (identity.from === 'call' && product.wakeHost)
                await keepListening(here, identity.chat).catch(() => { });
        }
    }
    const context = { product, handed, cwd: callCwd, from: 'server', ...(here === null ? {} : { ready: { folder: callCwd, here, chat: identity } }) };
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
export async function endChat(cwd, clientName, last, deadline) {
    const product = productOf(process.env, { clientName });
    if (product.sharedProcess)
        return;
    const home = homeOf();
    const here = await hereFor({ home, folder: last?.cwd ?? cwd, product, deadline });
    if (!isHere(here) || (last && (here.conn.boardId !== last.board || here.member !== last.member)))
        return;
    const chat = last?.chat ?? chatOf({ home, boardId: here.conn.boardId, product, handed: { meta: null } }).chat;
    if (chat !== '')
        await keepOnBoard(here, chat, { ended: true, membersHeld: true, deadline });
}
