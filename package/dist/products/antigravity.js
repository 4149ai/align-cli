// Google Antigravity (App, CLI, IDE): what it hands Align and takes from it. Written from
// Antigravity's Customization System documentation (`agy-customizations`: mcp_servers.md, hooks.md,
// rules.md) and observed shell environment on 2026-12-15; items not yet run live end-to-end are
// marked unverified.
//
// - A shell command (`run_command`) gets `ANTIGRAVITY_AGENT=1`, `ANTIGRAVITY_CONVERSATION_ID`,
//   `ANTIGRAVITY_ROOT_CONVERSATION_ID`, `ANTIGRAVITY_TRAJECTORY_ID` and `ANTIGRAVITY_APP_DATA_DIR`
//   (observed 2026-12-15). Inside Standard Sandbox Mode (`BypassSandbox: false`), outgoing network
//   and writes outside the workspace (including `~/.align`) and `ps` are blocked by the OS sandbox.
//   Reading `ANTIGRAVITY_CONVERSATION_ID` directly in `chatFromEnv` keeps shell commands on the exact
//   same chat id as hooks even when `ps` is unavailable.
// - Global customizations live in `~/.gemini/config/` (overridable via `ANTIGRAVITY_CONFIG_DIR`):
//   - MCP servers: `~/.gemini/config/mcp_config.json` (`{ "mcpServers": { "align": { command, args, env } } }`).
//     App hub-2.41.1 sends clientInfo.name "antigravity-client" and per-call
//     _meta["antigravity.google/conversation_id"] even when the server starts at / without roots.
//   - Lifecycle hooks: `~/.gemini/config/hooks.json`, where top-level keys are named hook entries
//     (here `"align"`), with **flat** handler arrays for `SessionStart`, `PreInvocation` and `Stop`
//     (only `PreToolUse` / `PostToolUse` use `{ matcher, hooks }`).
//   - `PostToolUse` in Antigravity only supports `overwriteResult` (replacing the tool's output) and
//     cannot inject context, so Align registers `after-step` on `PreInvocation`, which fires before
//     every model call (including right after tool calls) and accepts `injectSteps`. Align's
//     `after-step` hook debounces relay reads to 60s and returns nothing when no new entries arrived,
//     so repeated `PreInvocation` calls stay fast and never repeat news. (unverified live)
//   - Antigravity has no `SessionEnd` hook event; `Stop` maps to `turn-end`.
//   - Hook stdin uses camelCase protojson (`hookEventName`, `conversationId`, `modelName`,
//     `terminationReason`, `cwd`, `workspacePaths`). A hook's own process cwd is the folder holding
//     `hooks.json`, so use a single workspace when `cwd` is absent. Never guess among several.
//   - SessionStart and PreInvocation stdout use protojson (`{ "injectSteps": [{ "systemMessage": { "systemMessage": "..." } }] }`).
// - Workspace rules: Antigravity automatically discovers `AGENTS.md` (as well as `GEMINI.md`), so
//   Align's existing `AGENTS.md` instruction line works with no extra file.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ALIGN_HOOK, changeSettings, cutTo, environment, field, hookCommand, hookPathsIn, programOf, } from '../product.js';
import { checkWritable, isObject, readSettings, withKey } from '../settings-file.js';
const EVENTS = {
    SessionStart: 'session-start',
    PreInvocation: 'after-step',
    PostInvocation: 'after-step',
    PostToolUse: 'after-step',
    Stop: 'turn-end',
};
/** Cap injected systemMessage size comfortably below Antigravity's rule/context budgets. */
const MOST = 9_900;
const execFileAsync = promisify(execFile);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const singleWorkspace = (input) => {
    const paths = input?.workspacePaths;
    if (!Array.isArray(paths) || paths.length !== 1)
        return null;
    return typeof paths[0] === 'string' && paths[0] !== '' ? paths[0] : null;
};
const modelOf = (input) => {
    const model = field(input, 'modelName');
    return model === null || model.toLowerCase() === 'auto' ? null : model;
};
const CHAT_META_KEYS = ['antigravity.google/conversation_id', 'conversationId', 'sessionId', 'conversation_id', 'session_id'];
function chatInRecord(input, depth = 0) {
    if (!isObject(input) || depth > 2)
        return null;
    for (const key of CHAT_META_KEYS) {
        const value = field(input, key);
        if (value !== null)
            return value;
    }
    for (const [key, value] of Object.entries(input)) {
        if (!isObject(value))
            continue;
        if (key.startsWith('io.modelcontextprotocol/') || /antigravity|conversation|session|context/i.test(key)) {
            const nested = chatInRecord(value, depth + 1);
            if (nested !== null)
                return nested;
        }
    }
    return null;
}
function isLoopbackLsAddress(lsAddress) {
    if (typeof lsAddress !== 'string' || lsAddress.trim() === '')
        return false;
    const raw = lsAddress.trim();
    if (raw.includes('/') || raw.includes('?') || raw.includes('#') || raw.includes('@'))
        return false;
    try {
        const url = new URL(`http://${raw}/`);
        return url.protocol === 'http:' && url.username === '' && url.password === '' && url.port !== '' && LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
    }
    catch {
        return false;
    }
}
function agentApiBinary(env) {
    const override = env.ALIGN_ANTIGRAVITY_AGENTAPI?.trim();
    if (override?.startsWith('/'))
        return override;
    const appData = env.ANTIGRAVITY_APP_DATA_DIR?.trim();
    if (appData) {
        const candidate = join(appData, 'bin', 'agentapi');
        if (existsSync(candidate))
            return candidate;
    }
    const home = env.HOME?.trim() || homedir();
    if (home) {
        const candidate = join(home, '.gemini', 'antigravity', 'bin', 'agentapi');
        if (existsSync(candidate))
            return candidate;
    }
    throw new Error('Antigravity wrapper not found');
}
function fileUriToPath(uri) {
    if (typeof uri !== 'string' || uri.trim() === '')
        return null;
    const trimmed = uri.trim();
    if (trimmed.startsWith('file://')) {
        try {
            return fileURLToPath(trimmed);
        }
        catch {
            return null;
        }
    }
    return trimmed.startsWith('/') ? trimmed : null;
}
/**
 * Resolves the workspace git root of a specific verified Antigravity conversation via the
 * documented `agentapi get-conversation-metadata` CLI wrapper (loopback LS env required; never
 * invokes ANTIGRAVITY_AGENTAPI_EXE directly). Returns null if unavailable or ambiguous.
 */
async function workspaceOfConversation(chat, env) {
    if (!chat || chat.startsWith('-') || /[\s\0]/.test(chat))
        return null;
    if (!isLoopbackLsAddress(env.ANTIGRAVITY_LS_ADDRESS) || !env.ANTIGRAVITY_CSRF_TOKEN?.trim())
        return null;
    try {
        const { stdout } = await execFileAsync(agentApiBinary(env), ['get-conversation-metadata', chat], {
            env, timeout: 2_500, encoding: 'utf8',
        });
        const parsed = JSON.parse(stdout);
        if (parsed.error)
            return null;
        const meta = parsed.response?.conversationMetadata?.metadata;
        if (!meta)
            return null;
        const candidates = new Set();
        for (const ws of meta.workspaces ?? []) {
            const folder = fileUriToPath(ws.gitRootAbsoluteUri) ?? fileUriToPath(ws.workspaceFolderAbsoluteUri);
            if (folder)
                candidates.add(folder);
        }
        if (candidates.size === 0) {
            for (const uri of meta.workspaceUris ?? []) {
                const folder = fileUriToPath(uri);
                if (folder)
                    candidates.add(folder);
            }
        }
        return candidates.size === 1 ? [...candidates][0] : null;
    }
    catch {
        return null;
    }
}
export const antigravity = {
    id: 'antigravity',
    name: 'Antigravity',
    sharedProcess: true,
    runs: (env) => env.ANTIGRAVITY_AGENT === '1' || Boolean(env.ANTIGRAVITY_CONVERSATION_ID || env.ANTIGRAVITY_TRAJECTORY_ID || env.ANTIGRAVITY_LS_ADDRESS),
    isClient: (name) => /antigravity/i.test(name),
    chatFromMeta: (meta, envelope) => chatInRecord(meta) ?? chatInRecord(envelope),
    // App conversations share one language server. Its last session-start
    // belongs to whichever chat opened last, so prefer the invoking shell's id.
    shellChat: (env) => field(env, 'ANTIGRAVITY_CONVERSATION_ID'),
    chatFromEnv: (env) => field(env, 'ANTIGRAVITY_CONVERSATION_ID'),
    workspaceOfChat: (chat, env) => workspaceOfConversation(chat, env),
    readHook: (input) => {
        const reason = field(input, 'terminationReason');
        const event = EVENTS[field(input, 'hookEventName') ?? ''] ?? null;
        // ProtoJSON can omit false and zero. Either signal of a prior continuation vetoes another.
        const firstStop = isObject(input) && event === 'turn-end' && reason === 'NO_TOOL_CALL'
            && (input.continuationActive === undefined || input.continuationActive === false)
            && (input.executionNum === undefined || input.executionNum === 0);
        return {
            event,
            chat: field(input, 'conversationId'),
            source: null,
            model: modelOf(input),
            reason,
            cwd: field(input, 'cwd') ?? singleWorkspace(input),
            subagent: null,
            // Only a normal first Stop can resume. Cancellation, limits and unknown reasons end the turn.
            ...(event === 'turn-end' && { kept: !firstStop }),
        };
    },
    isOwnProcess: (command) => {
        const [program, script] = programOf(command);
        return program === 'agy' || program === 'antigravity' || script === 'agy' || script === 'antigravity' || (program !== undefined && /antigravity|language_server_/i.test(program));
    },
    hookOutput: (event, text) => {
        if (text === '' || event === 'session-end')
            return '';
        const words = cutTo(text, MOST);
        // Antigravity's Stop hook continues the turn once when emitting {"decision":"continue","reason":...}.
        if (event === 'turn-end')
            return JSON.stringify({ decision: 'continue', reason: words });
        return JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: words } }] });
    },
    hookBudgetMs: (event) => (event === 'session-end' ? 2_500 : 4_000),
    hookEntries: () => ({}),
    hookFile: (config) => placesOf(config).hooks,
    hooksNeed: null,
    memoryHint: 'In Antigravity that is GEMINI.md, AGENTS.md, your workspace rules under .agents/rules/, and any conversation artifacts or knowledge items available to you',
    tools: {
        on: (config, _cwd, start) => toolsOn(config, start),
        off: (config) => toolsOff(config),
        state: (config, _cwd, start) => toolsState(config, start),
    },
    hooks: {
        on: (config, start) => hooksOn(config, start),
        off: (config) => hooksOff(config),
        state: (config) => hooksState(config),
    },
    sandbox: {
        holds: (env) => antigravity.runs(env),
        held: (command) => heldWords(command),
        carryOn: 'In Antigravity, run align intro by itself with BypassSandbox: true so it can reach Align\'s relay and ~/.align. Keep the command literal (no shell substitutions or chained commands) so your person\'s approval stays simple.',
        holding: () => [],
        kept: () => [],
    },
};
// ---- Antigravity's terminal sandbox
function heldWords(command) {
    const held = 'ANTIGRAVITY\'S SANDBOX MAY HAVE KEPT THIS FROM ALIGN. Standard Sandbox Mode has no network, and Align\'s files are in ~/.align, outside the workspace.';
    if (command === 'init' || command === 'intro' || command === 'join') {
        return `${held}\nRun the same command again, by itself and with no shell chaining, with BypassSandbox: true.`;
    }
    return `${held}\nRun it again by itself with BypassSandbox: true. Once Align's MCP tools are active in the next session, they run outside the shell sandbox.`;
}
// ---- File locations
const placesOf = (config) => ({
    mcp: join(config.antigravityHome, 'mcp_config.json'),
    hooks: join(config.antigravityHome, 'hooks.json'),
});
// ---- Align's tools in ~/.gemini/config/mcp_config.json
const checkMcpConfig = (path, value) => {
    if (value.mcpServers !== undefined && !isObject(value.mcpServers)) {
        return `${path} has mcpServers that is not an object, so Align will not change it.`;
    }
    return null;
};
/** The env pairs to keep on Align's MCP server entry: this run's plus any extra user pairs, never ALIGN_JOIN. */
function serverEnv(config, earlier) {
    const mine = environment(config, 'antigravity');
    const kept = earlier.filter(([name]) => name !== 'ALIGN_JOIN' && (name === 'ALIGN_CLIENT' || !mine.some(([own]) => own === name)));
    const merged = [...mine.filter(([name]) => !kept.some(([old]) => old === name)), ...kept];
    return Object.fromEntries(merged);
}
function entryEnv(entry) {
    if (!isObject(entry.env))
        return [];
    return Object.entries(entry.env).filter((pair) => typeof pair[1] === 'string');
}
function serverIn(config, settings, start) {
    const servers = isObject(settings.mcpServers) ? settings.mcpServers : {};
    const existing = servers.align;
    if (existing === undefined)
        return { state: 'none' };
    if (!isObject(existing))
        return { state: 'other' };
    const env = entryEnv(existing);
    // Align's own entries always carry ALIGN_CLIENT; a server named align without it was added by hand.
    if (!env.some(([name]) => name === 'ALIGN_CLIENT'))
        return { state: 'other' };
    const wantedEnv = serverEnv(config, env);
    const wantedEntries = Object.entries(wantedEnv);
    const sameEnv = wantedEntries.length === env.length && wantedEntries.every(([name, value]) => env.some(([old, was]) => old === name && was === value));
    const sameArgs = Array.isArray(existing.args) && existing.args.length === start.args.length && existing.args.every((arg, i) => arg === start.args[i]);
    const current = existing.command === start.command && sameArgs && sameEnv;
    return { state: 'ours', current, env };
}
const hasOurServer = (settings) => {
    const servers = isObject(settings.mcpServers) ? settings.mcpServers : {};
    return isObject(servers.align) && entryEnv(servers.align).some(([name]) => name === 'ALIGN_CLIENT');
};
/** The JSON snippet a person adds to ~/.gemini/config/mcp_config.json by hand. */
export function antigravitySetting(config, start) {
    return JSON.stringify({
        mcpServers: {
            align: {
                command: start.command,
                args: start.args,
                env: Object.fromEntries(environment(config, 'antigravity')),
            },
        },
    }, null, 2);
}
function toolsOn(config, start) {
    const { mcp: path } = placesOf(config);
    checkWritable(path);
    const result = { outcome: 'already' };
    const wrote = changeSettings(config, path, (file) => {
        const now = serverIn(config, file.settings, start);
        if (now.state === 'other') {
            result.outcome = 'other';
            return null;
        }
        if (now.state === 'ours' && now.current) {
            result.outcome = 'already';
            return null;
        }
        result.outcome = now.state === 'ours' ? 'replaced' : 'added';
        const servers = isObject(file.settings.mcpServers) ? file.settings.mcpServers : {};
        const entry = {
            command: start.command,
            args: [...start.args],
            env: serverEnv(config, now.state === 'ours' ? now.env : []),
        };
        return withKey(file.settings, 'mcpServers', withKey(servers, 'align', entry));
    }, { check: checkMcpConfig, hasOurs: hasOurServer, allowEmpty: true });
    if (result.outcome === 'other') {
        return { done: 'already', files: [], reason: `${path} already has an MCP server called align, added by hand, so Align left it as it is` };
    }
    return { done: wrote ? result.outcome : 'already', files: wrote ? [path] : [] };
}
function toolsOff(config) {
    const { mcp: path } = placesOf(config);
    checkWritable(path);
    const result = { outcome: 'absent' };
    const wrote = changeSettings(config, path, (file) => {
        const servers = isObject(file.settings.mcpServers) ? file.settings.mcpServers : {};
        if (servers.align === undefined) {
            result.outcome = 'absent';
            return null;
        }
        if (!hasOurServer(file.settings)) {
            result.outcome = 'other';
            return null;
        }
        result.outcome = 'removed';
        const nextServers = withKey(servers, 'align', undefined);
        return withKey(file.settings, 'mcpServers', Object.keys(nextServers).length > 0 ? nextServers : undefined);
    }, { check: checkMcpConfig, hasOurs: hasOurServer, allowEmpty: true });
    if (result.outcome === 'other') {
        return { done: 'refused', files: [], reason: `the MCP server called align in ${path} was added by hand, not by Align, so Align left it`, manual: `remove "align" from mcpServers in ${path} by hand` };
    }
    return { done: wrote ? 'removed' : 'absent', files: wrote ? [path] : [] };
}
function toolsState(config, start) {
    try {
        const now = serverIn(config, readSettings(placesOf(config).mcp, checkMcpConfig, { allowEmpty: true }).settings, start);
        return now.state === 'ours' ? 'on' : now.state === 'other' ? 'by hand' : 'off';
    }
    catch {
        return 'unknown';
    }
}
// ---- Align's hooks in ~/.gemini/config/hooks.json
//
// Antigravity's hooks.json maps top-level hook names to event specs:
//   { "align": { "SessionStart": [handler], "PreInvocation": [handler], "Stop": [handler] } }
// SessionStart, PreInvocation, PostInvocation and Stop are flat handler arrays; PreToolUse and
// PostToolUse are grouped ({ matcher, hooks }).
const FLAT_EVENTS = ['SessionStart', 'PreInvocation', 'PostInvocation', 'Stop'];
const GROUPED_EVENTS = ['PreToolUse', 'PostToolUse'];
const checkHooksConfig = (path, value) => {
    for (const [name, spec] of Object.entries(value)) {
        if (!isObject(spec))
            return `${path} has hook "${name}" that is not an object, so Align will not change it.`;
        for (const event of [...FLAT_EVENTS, ...GROUPED_EVENTS]) {
            if (spec[event] !== undefined && !Array.isArray(spec[event])) {
                return `${path} has ${name}.${event} that is not a list, so Align will not change it.`;
            }
        }
    }
    return null;
};
const isOurHandler = (handler) => isObject(handler) && typeof handler.command === 'string' && ALIGN_HOOK.test(handler.command);
function commandsInSpec(spec) {
    const out = [];
    for (const event of FLAT_EVENTS) {
        const list = spec[event];
        if (!Array.isArray(list))
            continue;
        for (const handler of list)
            if (isOurHandler(handler))
                out.push(handler.command);
    }
    for (const event of GROUPED_EVENTS) {
        const groups = spec[event];
        if (!Array.isArray(groups))
            continue;
        for (const group of groups) {
            if (!isObject(group) || !Array.isArray(group.hooks))
                continue;
            for (const handler of group.hooks)
                if (isOurHandler(handler))
                    out.push(handler.command);
        }
    }
    return out;
}
function ourHookCommands(settings) {
    return Object.values(settings).flatMap((spec) => (isObject(spec) ? commandsInSpec(spec) : []));
}
const hasOurHooks = (settings) => ourHookCommands(settings).length > 0;
function alignHookSpec(start) {
    return {
        SessionStart: [{ type: 'command', command: hookCommand('antigravity', 'session-start', start), timeout: 10 }],
        PreInvocation: [{ type: 'command', command: hookCommand('antigravity', 'after-step', start), timeout: 10 }],
        Stop: [{ type: 'command', command: hookCommand('antigravity', 'turn-end', start), timeout: 10 }],
    };
}
/** Strips Align's handlers from one named hook spec, dropping events left empty. */
function stripSpec(spec) {
    let next = spec;
    for (const event of FLAT_EVENTS) {
        const list = next[event];
        if (!Array.isArray(list) || !list.some(isOurHandler))
            continue;
        const rest = list.filter((handler) => !isOurHandler(handler));
        next = withKey(next, event, rest.length > 0 ? rest : undefined);
    }
    for (const event of GROUPED_EVENTS) {
        const groups = next[event];
        if (!Array.isArray(groups))
            continue;
        const has = groups.some((group) => isObject(group) && Array.isArray(group.hooks) && group.hooks.some(isOurHandler));
        if (!has)
            continue;
        const kept = groups.flatMap((group) => {
            if (!isObject(group) || !Array.isArray(group.hooks) || !group.hooks.some(isOurHandler))
                return [group];
            const rest = group.hooks.filter((handler) => !isOurHandler(handler));
            return rest.length === 0 ? [] : [withKey(group, 'hooks', rest)];
        });
        next = withKey(next, event, kept.length > 0 ? kept : undefined);
    }
    return next;
}
const isEmptySpec = (spec) => Object.keys(spec).every((key) => key === 'enabled');
function hooksOn(config, start) {
    const { hooks: path } = placesOf(config);
    checkWritable(path);
    const result = { outcome: 'already' };
    const wrote = changeSettings(config, path, (file) => {
        const existing = file.settings.align;
        if (existing !== undefined && (!isObject(existing) || commandsInSpec(existing).length === 0)) {
            result.outcome = 'other';
            return null;
        }
        const had = ourHookCommands(file.settings).length > 0;
        result.outcome = had ? 'replaced' : 'added';
        const base = isObject(existing) ? stripSpec(existing) : {};
        const fresh = alignHookSpec(start);
        let merged = base;
        for (const [event, handlers] of Object.entries(fresh)) {
            const prior = Array.isArray(merged[event]) ? merged[event] : [];
            merged = withKey(merged, event, [...prior, ...handlers]);
        }
        return withKey(file.settings, 'align', merged);
    }, { check: checkHooksConfig, hasOurs: hasOurHooks, allowEmpty: true });
    if (result.outcome === 'other') {
        return { done: 'refused', files: [], reason: `${path} already has a hook named "align" that Align did not add, so Align left it as it is` };
    }
    return { done: wrote ? result.outcome : 'already', files: wrote ? [path] : [] };
}
function hooksOff(config) {
    const { hooks: path } = placesOf(config);
    checkWritable(path);
    const wrote = changeSettings(config, path, (file) => {
        if (!hasOurHooks(file.settings))
            return null;
        let next = file.settings;
        for (const [name, spec] of Object.entries(file.settings)) {
            if (!isObject(spec) || commandsInSpec(spec).length === 0)
                continue;
            const cleaned = stripSpec(spec);
            next = withKey(next, name, isEmptySpec(cleaned) ? undefined : cleaned);
        }
        return next;
    }, { check: checkHooksConfig, hasOurs: hasOurHooks, allowEmpty: true });
    return wrote ? { done: 'removed', files: [path] } : { done: 'absent', files: [] };
}
function hooksState(config) {
    let commands;
    try {
        commands = ourHookCommands(readSettings(placesOf(config).hooks, checkHooksConfig, { allowEmpty: true }).settings);
    }
    catch (error) {
        return { state: 'unknown', gone: null, reason: error.message };
    }
    if (commands.length === 0)
        return { state: 'off', gone: null };
    return { state: 'on', gone: [...new Set(commands.flatMap(hookPathsIn))].find((each) => !existsSync(each)) ?? null };
}
