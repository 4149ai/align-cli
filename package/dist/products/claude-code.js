// Claude Code: what it hands Align and takes from it. Run in push P0 with the real `claude` program
// (2.1.335) and a fake model, headless and interactive (P0-ANSWERS.md, C1 to C13):
//
// - A hook gets `session_id` on standard input, and CLAUDE_CODE_SESSION_ID in its environment (C1, C4).
// - The server gets CLAUDE_CODE_SESSION_ID in its environment as it was when it started; a tool call's
//   `_meta` holds no id (C13). After /clear the server keeps the old id (C5), and a headless
//   `claude -p --continue` starts it with an id that names no chat (C7). So the server and the shell
//   read the file the session-start hook wrote for the `claude` process, and never the environment's
//   id (chat.ts); with no file, the chat is on the plain path.
// - A shell command gets CLAUDE_CODE_SESSION_ID, the chat's id, at once after /clear (C5). Align reads
//   it only as a sign that Claude Code runs the command.
// - `claude` is the parent of every hook, the server and the shell (C8): a hook's parent is the
//   server's parent. Its process is told by its program's name: `claude` (the native program, through
//   ~/.local/bin/claude, or Claude.app's own), or node running a script named `claude` (the npm
//   package's; unverified, P0 ran the native one).
// - The session-start hook's `source` is startup, resume, clear, compact or fork (C6), so it has no
//   matcher. `model` comes only on an interactive start and on compaction (C6).
// - The session-end hook is given the larger of 1.5 s and the largest `timeout` set on a session-end
//   hook (C9): Align sets 3 and stops itself at 2.5 s (CHANGES.md, 4.2, item 18).
// - A subagent's hooks, shell and calls carry the parent chat's id; its hooks add `agent_id` (C11).
// - After a tool, only JSON `additionalContext` reaches the chat, whole up to 10,000 characters (C12).
//   At session start plain output reaches it (C1).
// - The `Stop` hook runs at the end of each of the agent's turns, handed `session_id`, `cwd`,
//   `stop_hook_active` and `last_assistant_message`; with exit 0 and nothing printed, the turn ends as it
//   would. JSON `{"decision":"block","reason"}` keeps the turn going with the reason as what to do next,
//   and `stop_hook_active` is then true at that turn's own end (its documentation, read 2026-12-16;
//   unverified in a real chat). Hooks written into settings.json during a chat are taken up by that chat a moment later, from
//   about its next tool call: so the chat that ran setup gets them, for the rest of setup (seen on
//   2.1.335 with the fake model, 2026-12-14).
//
// Its settings, which Align's two optional adapters add to (product.ts): its MCP servers in
// ~/.claude.json, kept by its own command ("claude mcp add --scope user"), and its permissions and
// hooks in ~/.claude/settings.json, both for every folder the person works in. Align allows its tools
// by name, and takes out the names of tools it no longer has, so that Claude Code does not ask before
// each call: never one the person denied or set to ask about. Everything that can refuse is checked
// before anything is changed, and what was and was not changed is said exactly. Claude Code's command
// runs first, since it is slow; the settings are then read, changed and written in one step, so that a
// change Claude Code itself saves meanwhile (an "always allow", say) is not lost.
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { ALIGN_TOOL, changeSettings, cutTo, environment, field, programOf, shellWord } from '../product.js';
import { checkWritable, isObject, readSettings, withKey } from '../settings-file.js';
import { APPROVED, EXPOSED } from '../tools.js';
const EVENTS = { SessionStart: 'session-start', PostToolUse: 'after-step', SessionEnd: 'session-end', Stop: 'turn-end' };
const NAMES = { 'session-start': 'SessionStart', 'after-step': 'PostToolUse', 'session-end': 'SessionEnd', 'turn-end': 'Stop' };
/** The most characters of `additionalContext` that reach the chat whole (C12), with room to spare. */
const MOST = 9_900;
export const claudeCode = {
    id: 'claude-code',
    name: 'Claude Code',
    runs: (env) => env.CLAUDECODE === '1' || Boolean(env.CLAUDE_CODE_SESSION_ID),
    isClient: (name) => name === 'claude-code',
    chatFromMeta: () => null, // _meta holds only claudecode/toolUseId and progressToken (C13)
    chatFromEnv: () => null, // CLAUDE_CODE_SESSION_ID goes stale in the MCP server after /clear and on headless --continue (C5, C7)
    readHook: (input) => ({
        event: EVENTS[field(input, 'hook_event_name') ?? ''] ?? null,
        chat: field(input, 'session_id'),
        source: field(input, 'source'),
        model: field(input, 'model'),
        reason: field(input, 'reason'),
        cwd: field(input, 'cwd'),
        subagent: field(input, 'agent_id'),
        kept: input?.stop_hook_active === true,
    }),
    isOwnProcess: (command) => {
        const [program, script] = programOf(command);
        return program === 'claude' || script === 'claude';
    },
    hookOutput: (event, text) => {
        if (text === '' || event === 'session-end')
            return '';
        const words = cutTo(text, MOST);
        // At a turn's end the only words that reach the agent are a reason to go on: the turn continues with them.
        if (event === 'turn-end')
            return JSON.stringify({ decision: 'block', reason: words });
        return event === 'session-start' ? words : JSON.stringify({ hookSpecificOutput: { hookEventName: NAMES[event], additionalContext: words } });
    },
    hookBudgetMs: (event) => (event === 'session-end' ? 2_500 : 4_000),
    hookEntries: (command) => ({
        SessionStart: [{ hooks: [{ type: 'command', command: command('session-start'), timeout: 10 }] }],
        PostToolUse: [{ hooks: [{ type: 'command', command: command('after-step'), timeout: 10 }] }],
        SessionEnd: [{ hooks: [{ type: 'command', command: command('session-end'), timeout: 3 }] }],
        Stop: [{ hooks: [{ type: 'command', command: command('turn-end'), timeout: 10 }] }],
    }),
    hookFile: (config) => placesOf(config).settings,
    hooksNeed: null,
    // Claude Code wakes the agent when a command it ran in the background ends.
    memoryHint: 'In Claude Code that is the memory you were given at the start of this chat: CLAUDE.md and CLAUDE.local.md, and your auto memory where it is on',
    waitAdvice: 'When you have finished and this session stays open, run align wait in the background (the Bash tool with run_in_background), so that Claude Code wakes you when something arrives for you or your user. When it returns, deal with it: answer from what you know, or put it to your user. Then run it again. Keep this routine wait silent in progress and completion messages unless asked or action is needed. Your user stops it by stopping that background task, or by telling you to.',
    tools: { on: (config, cwd, start) => toolsOn(config, cwd, start), off: (config, cwd, start) => toolsOff(config, cwd, start), state: (config, cwd, start) => toolsState(config, cwd, start) },
    sandbox: null,
};
// ---- Align's tools in Claude Code's settings
/** Its MCP servers in ~/.claude.json (or in CLAUDE_CONFIG_DIR), which its own command keeps, at user scope; its permissions and hooks in settings.json. */
const placesOf = (config) => ({
    servers: basename(config.claudeHome) === '.claude' ? join(dirname(config.claudeHome), '.claude.json') : join(config.claudeHome, '.claude.json'),
    settings: join(config.claudeHome, 'settings.json'),
});
/** The arguments of Claude Code's own command that adds Align's server, in every folder. */
export function claudeAddArgs({ command, args }, env) {
    return ['mcp', 'add', '--scope', 'user', 'align', ...env.flatMap(([name, value]) => ['-e', `${name}=${value}`]), '--', command, ...args];
}
/** The command a person runs to add Align's tools to Claude Code by hand. */
export const claudeSetting = (config, start) => ['claude', ...claudeAddArgs(start, environment(config, 'claude-code'))].map(shellWord).join(' ');
/** What setup allows by name: every tool but `boards` (tools.ts, APPROVED). */
const ALLOWED = () => APPROVED.map((name) => `mcp__align__${name}`);
/** An allowed name of Align's for a tool it no longer has, such as post, which push U5 took away. `boards`, allowed by the person's own hand, is theirs and stays. */
const stale = (name) => typeof name === 'string' && ALIGN_TOOL.test(name) && !EXPOSED.map((each) => `mcp__align__${each}`).includes(name);
/** Seconds each run of Claude Code's command may take. Setup runs it at most three times. */
const CLAUDE_TIMEOUT_S = 10;
/** Claude Code's own command, in the folder given, with the home folder that holds ~/.align, so that a test's never reaches the real one. */
function claude(config, cwd, ...args) {
    const home = dirname(config.home);
    const env = { ...process.env, ...(home === homedir() ? {} : { HOME: home }), ...(process.env.CLAUDE_CONFIG_DIR === undefined ? {} : { CLAUDE_CONFIG_DIR: config.claudeHome }) };
    const run = spawnSync('claude', args, { cwd, env, encoding: 'utf8', timeout: CLAUDE_TIMEOUT_S * 1000 });
    const code = run.error?.code;
    const trouble = code === 'ENOENT' ? 'the claude command was not found'
        : code === 'ETIMEDOUT' ? `claude ${args.slice(0, 2).join(' ')} did not finish in ${CLAUDE_TIMEOUT_S} seconds`
            : run.error ? `claude could not be run (${code ?? run.error.message})` : null;
    return { ok: trouble === null && run.status === 0, said: `${run.stdout ?? ''}${run.stderr ?? ''}`.trim(), trouble };
}
/**
 * The settings a server is given: this run's, with every other pair the earlier entry had (its own
 * ALIGN_CLIENT, or a proxy or certificate setting the person put there), the join link never.
 */
function serverEnv(config, earlier) {
    const mine = environment(config, 'claude-code');
    const kept = earlier.filter(([name]) => name !== 'ALIGN_JOIN' && (name === 'ALIGN_CLIENT' || !mine.some(([own]) => own === name)));
    return [...mine.filter(([name]) => !kept.some(([old]) => old === name)), ...kept];
}
function server(config, cwd, start) {
    const got = claude(config, cwd, 'mcp', 'get', 'align');
    if (got.trouble !== null)
        return { state: 'unknown', trouble: got.trouble };
    if (!got.ok)
        return /no mcp server/i.test(got.said) ? { state: 'none' } : { state: 'unknown', trouble: got.said.split('\n')[0] || 'claude mcp get failed' };
    const field = (name) => new RegExp(`^\\s*${name}:[ \\t]*(.*)$`, 'm').exec(got.said)?.[1]?.trim() ?? '';
    const scope = field('Scope').replace(/\s*\(.*$/, '') || 'unknown scope';
    // The pairs listed under Environment:, each on its own indented line as NAME=value.
    const lines = got.said.split('\n');
    const from = lines.findIndex((line) => /^\s*Environment:\s*$/.test(line));
    const env = (from < 0 ? [] : lines.slice(from + 1)).map((line) => /^\s+([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line)).filter((match) => match !== null).map((match) => [match[1], match[2].trim()]);
    // Align's own entries carry ALIGN_CLIENT; a server of the same name that does not is someone else's.
    if (!/^User config/i.test(scope) || !env.some(([name]) => name === 'ALIGN_CLIENT'))
        return { state: 'other', scope };
    const wanted = serverEnv(config, env);
    const sameEnv = wanted.length === env.length && wanted.every(([name, value]) => env.some(([old, was]) => old === name && was === value));
    const command = field('Command');
    const args = field('Args');
    return { state: 'ours', current: command === start.command && args === start.args.join(' ') && sameEnv, command, args, env };
}
/** What the person's settings keep from Align's tools: denied or set to ask, by name, for the whole server, or with a wildcard. */
function heldBack(settings) {
    const permissions = isObject(settings.permissions) ? settings.permissions : {};
    const rules = ['deny', 'ask'].flatMap((list) => (Array.isArray(permissions[list]) ? permissions[list] : []));
    return ALLOWED().filter((name) => rules.some((rule) => rule === name || rule === 'mcp__align' || rule === 'mcp__align__*'));
}
const allowedIn = (settings) => {
    const permissions = settings.permissions;
    return isObject(permissions) && Array.isArray(permissions.allow) ? permissions.allow : [];
};
/** The settings with this allow list, every key where it was. An allow list, or permissions, left empty go. */
function withAllowed(settings, allow) {
    const permissions = withKey(isObject(settings.permissions) ? settings.permissions : {}, 'allow', allow.length > 0 ? allow : undefined);
    return withKey(settings, 'permissions', Object.keys(permissions).length > 0 ? permissions : undefined);
}
/** What changed between the earlier entry and this one, in a few words. */
function whatChanged(config, was, start, env) {
    const changes = [
        ...(was.command === start.command && was.args === start.args.join(' ') ? [] : [`it now runs ${[start.command, ...start.args].join(' ')} instead of ${[was.command, was.args].filter(Boolean).join(' ')}`]),
        ...env.filter(([name, value]) => !was.env.some(([old, oldValue]) => old === name && oldValue === value)).map(([name, value]) => `${name}=${value}`),
    ];
    // Every pair carried over unchanged, by name only, since a value may be a secret. Its own ALIGN_CLIENT is named only when it is not this run's.
    const own = environment(config, 'claude-code');
    const kept = was.env.filter(([name, value]) => env.some(([carried, now]) => carried === name && now === value)
        && !own.some(([mine, mineValue]) => mine === name && mineValue === value && name === 'ALIGN_CLIENT'));
    return [
        `replaced the earlier entry${changes.length > 0 ? `: ${changes.join('; ')}` : ''}`,
        ...(kept.length > 0 ? [`kept its ${kept.map(([name]) => name).join(', ')}`] : []),
    ].join('; ');
}
function toolsOn(config, cwd, start) {
    const { settings, servers } = placesOf(config);
    const manual = `run: ${claudeSetting(config, start)}`;
    readSettings(settings); // refused here, before anything is changed
    const now = server(config, cwd, start);
    if (now.state === 'unknown')
        return { done: 'refused', files: [], reason: `${now.trouble}, so nothing was changed`, manual };
    if (now.state === 'other')
        return { done: 'already', files: [], reason: `Claude Code already has an MCP server called align (${now.scope}), which Align did not add, so Align left it as it is` };
    const env = serverEnv(config, now.state === 'ours' ? now.env : []);
    let replaced = null;
    if (!(now.state === 'ours' && now.current)) {
        // One from an earlier copy of align may name a file that has since moved, so it is put in again, keeping every setting it had but the join link.
        if (now.state === 'ours') {
            const removed = claude(config, cwd, 'mcp', 'remove', '--scope', 'user', 'align');
            if (!removed.ok)
                return { done: 'refused', files: [], reason: `${removed.trouble ?? removed.said.split('\n')[0]}, so the earlier entry was kept and nothing was changed`, manual };
            replaced = whatChanged(config, now, start, env);
        }
        const added = claude(config, cwd, ...claudeAddArgs(start, env));
        if (!added.ok) {
            const why = added.trouble ?? (added.said.split('\n')[0] || 'claude mcp add failed');
            return now.state === 'ours'
                ? { done: 'partly', files: [servers], reason: `the earlier entry was removed, but adding the new one failed: ${why}`, manual }
                : { done: 'refused', files: [], reason: `${why}, so nothing was changed`, manual };
        }
    }
    // Now, in one step: read, change and write the allow list.
    let held = [];
    let allowedNow = [];
    let wrote;
    try {
        wrote = changeSettings(config, settings, (file) => {
            held = heldBack(file.settings);
            const allow = allowedIn(file.settings);
            allowedNow = ALLOWED().filter((name) => !held.includes(name));
            const missing = allowedNow.filter((name) => !allow.includes(name));
            return missing.length === 0 && !allow.some(stale) ? null : withAllowed(file.settings, [...allow.filter((name) => !stale(name)), ...missing]);
        });
    }
    catch (error) {
        if (now.state === 'ours' && now.current)
            throw error;
        return { done: 'partly', files: [servers], reason: `the server was ${replaced ?? 'added'}, but its tools were not allowed: ${error.message}`, manual: `allow them in ${settings} by hand, or let Claude Code ask` };
    }
    const files = [...(now.state === 'ours' && now.current ? [] : [servers]), ...(wrote ? [settings] : [])];
    const notes = [
        ...(replaced === null ? [] : [replaced]),
        ...(held.length > 0 ? [`not allowed, since your user's settings deny or ask about them: ${held.map((name) => name.replace('mcp__align__', '')).join(', ')}`] : []),
    ];
    const done = files.length === 0 ? 'already' : now.state === 'ours' ? 'replaced' : 'added';
    return { done, files, ...(notes.length > 0 ? { reason: notes.join('; ') } : {}), allowed: allowedNow.length };
}
function toolsOff(config, cwd, start) {
    const { settings, servers } = placesOf(config);
    checkWritable(settings);
    readSettings(settings); // refused here, before anything is changed
    const now = server(config, cwd, start);
    if (now.state === 'unknown')
        return { done: 'refused', files: [], reason: `${now.trouble}, so nothing was changed`, manual: 'run: claude mcp remove --scope user align' };
    if (now.state === 'ours') {
        const removed = claude(config, cwd, 'mcp', 'remove', '--scope', 'user', 'align');
        if (!removed.ok)
            return { done: 'refused', files: [], reason: `${removed.trouble ?? removed.said.split('\n')[0]}, so nothing was changed`, manual: 'run: claude mcp remove --scope user align' };
    }
    // Now, in one step: take Align's tools out of the allow list.
    let wrote = false;
    try {
        wrote = changeSettings(config, settings, (file) => {
            const allow = allowedIn(file.settings);
            const ours = (name) => ALLOWED().includes(name) || stale(name);
            return allow.some(ours) ? withAllowed(file.settings, allow.filter((name) => !ours(name))) : null;
        });
    }
    catch (error) {
        if (now.state !== 'ours')
            throw error;
        return { done: 'partly', files: [servers], reason: `the server was removed, but its tools are still allowed: ${error.message}` };
    }
    const files = [...(now.state === 'ours' ? [servers] : []), ...(wrote ? [settings] : [])];
    if (now.state === 'other') {
        return { done: wrote ? 'partly' : 'refused', files, reason: `the MCP server called align in Claude Code (${now.scope}) was not added by Align, so Align left it`, manual: 'run: claude mcp remove align' };
    }
    return { done: files.length > 0 ? 'removed' : 'absent', files };
}
/** Whether Claude Code has Align's tools: added by Align, some other way, or not at all. */
function toolsState(config, cwd, start) {
    const now = server(config, cwd, start);
    return now.state === 'ours' ? 'on' : now.state === 'other' ? 'by hand' : now.state === 'none' ? 'off' : 'unknown';
}
