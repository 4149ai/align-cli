// What an agent product hands Align and takes from it, as one shape,
// and the settings Align's two optional adapters, its tools and its hooks, add to it.
// Each product's knowledge is in its own file under products/, and nowhere else; which product runs a
// process is chat.ts's `productOf`. An agent Align cannot tell gets the plain path. Here: the shape,
// and what every product's settings share (what ~/.align/adapters keeps, and changing a JSON
// settings file in one step). adapters.ts decides what to turn on and says what was done.
//
// Both products' settings are at the person's level, for every folder they work in (the owner,
// 2026-12-12: "Yes, all projects and pre-approve the five tools"): many people work in a new worktree
// for each session, and settings kept per worktree would leave each new session without Align's tools
// or hooks, with nothing to say so. Codex reads the settings kept in a folder only in folders the
// person has trusted, so its are at that level anyway.
import { realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BROKEN, DEFAULT_RELAY, MISSING, Problem, readJson, withLock, writeJson } from './home.js';
import { isObject, readSettings, writeSettings } from './settings-file.js';
/** The products Align can tell and set up. */
export const KNOWN = ['claude-code', 'codex', 'antigravity'];
export const isKnown = (value) => KNOWN.includes(value);
export const isProductId = (value) => value === 'agent' || isKnown(value);
/** The program a command runs, by its file's name; and, for one run by node or bun, the script's. */
export function programOf({ comm, args }) {
    const name = basename(comm);
    if (!/^(node|bun)$/.test(name))
        return [name];
    const script = args.split(/\s+/)[1] ?? '';
    return [name, basename(script).replace(/\.(c|m)?js$/, ''), script];
}
/** The mark kept in ~/.align/adapters for one approval taken back in one settings file. */
export const backMark = (name, path) => `${name} in ${path}`;
/** The once-approved tools not yet taken back in this settings file. */
export const notTakenBack = (config, path, once) => {
    const done = adapterState(config).tookBack ?? [];
    return once.filter((name) => !done.includes(backMark(name, path)));
};
export const markTakenBack = (config, path, names) => {
    if (names.length > 0)
        changeState(config, (state) => ({ ...state, tookBack: [...new Set([...(state.tookBack ?? []), ...names.map((name) => backMark(name, path))])] }));
};
/** This copy of align's server. */
export const thisProgram = () => ({
    command: process.execPath,
    args: [realpathSync(fileURLToPath(new URL('./cli.js', import.meta.url))), 'mcp'],
});
/** What Align's server is started with: its product's name, so that setup knows the entry as Align's, and the relay where it is not Align's own. */
export function environment({ relay }, client) {
    return [['ALIGN_CLIENT', client], ...(relay === DEFAULT_RELAY ? [] : [['ALIGN_RELAY', relay]])];
}
/** A word as a shell reads it, quoted only where it must be. */
export const shellWord = (text) => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`);
/** Cuts words to fit `most` characters, at a line where it can, and says that it cut. */
/**
 * The hook input and output that Claude Code and Codex share: `hook_event_name`, `session_id`,
 * `stop_hook_active`; at a turn end `{"decision":"block","reason"}`, else `additionalContext` (plain
 * words at session start). `most`: how many characters of it reach the chat whole.
 */
export function claudeShapedHooks(most) {
    const events = { SessionStart: 'session-start', PostToolUse: 'after-step', SessionEnd: 'session-end', Stop: 'turn-end' };
    const names = { 'session-start': 'SessionStart', 'after-step': 'PostToolUse', 'session-end': 'SessionEnd', 'turn-end': 'Stop' };
    return {
        hookChars: most,
        readHook: (input) => ({
            event: events[field(input, 'hook_event_name') ?? ''] ?? null,
            chat: field(input, 'session_id'),
            source: field(input, 'source'),
            model: field(input, 'model'),
            reason: field(input, 'reason'),
            cwd: field(input, 'cwd'),
            subagent: field(input, 'agent_id'),
            kept: input?.stop_hook_active === true,
        }),
        hookOutput: (event, text) => {
            if (text === '' || event === 'session-end')
                return '';
            const words = cutTo(text, most);
            // At a turn's end the only words that reach the agent are a reason to go on: the turn continues with them.
            if (event === 'turn-end')
                return JSON.stringify({ decision: 'block', reason: words });
            return event === 'session-start' ? words : JSON.stringify({ hookSpecificOutput: { hookEventName: names[event], additionalContext: words } });
        },
    };
}
export function cutTo(text, most) {
    if (text.length <= most)
        return text;
    const note = (left) => `\n(${left.toLocaleString('en')} more characters were cut here. Call check_in for the rest.)`;
    const room = most - note(text.length).length;
    const line = text.lastIndexOf('\n', room);
    const at = line > room / 2 ? line : room;
    return text.slice(0, at) + note(text.length - at);
}
/** Text from a hook's input, or null. */
export const field = (input, name) => {
    const value = input?.[name];
    return typeof value === 'string' && value !== '' ? value : null;
};
/**
 * The name an MCP client gives for itself in a request's envelope, the `io.modelcontextprotocol/*` keys
 * of its `_meta`, as the 2026-07-28 protocol carries it on every request in place of an `initialize`
 * (`io.modelcontextprotocol/clientInfo`). Codex 0.177.4 opens so (seen 2026-12-14). It is only matched
 * against the products' fixed names (`isClient`), and never written anywhere: it is what a client says
 * of itself.
 */
export const clientNameIn = (envelope) => field(envelope?.['io.modelcontextprotocol/clientInfo'], 'name');
/** Refused if the file is there but cannot be read: a remembered "off" must not be forgotten. Holds nothing of the person's own files. */
/**
 * Whether a chat of this product on this computer may be woken: not after align wake off, nor with the
 * product's hook or tools off. Rechecked before each dispatch, so an opt-out reaches running listeners.
 */
export function wakeAllowed(home, product) {
    try {
        const { wakeOff, off } = adapterState({ home });
        if (wakeOff || !isKnown(product.id))
            return false;
        const disabled = off[product.id];
        return !disabled?.tools && !disabled?.hook;
    }
    catch {
        return false;
    }
}
export function adapterState(config) {
    const path = join(config.home, 'adapters');
    const kept = readJson(path);
    if (kept === BROKEN || (kept !== MISSING && (typeof kept !== 'object' || kept === null))) {
        throw new Problem(`${path} cannot be read, so Align changed nothing. It says what your person turned off; fix it or remove it.`);
    }
    const { off, made, empty, codexEnd, wakeOff, tookBack, antigravityGrants } = (kept === MISSING ? {} : kept);
    const taken = Array.isArray(tookBack) ? tookBack.filter((each) => typeof each === 'string') : [];
    const emptyList = Array.isArray(empty) ? empty.filter((each) => typeof each === 'string') : [];
    return {
        ...(wakeOff === undefined ? {} : { wakeOff: wakeOff !== false }),
        off: isObject(off) ? off : {},
        made: Array.isArray(made) ? made.filter((each) => typeof each === 'string') : [],
        ...(emptyList.length > 0 ? { empty: emptyList } : {}),
        ...(codexEnd === 'missing' || codexEnd === 'empty' || codexEnd === 'newline' || codexEnd === 'no-newline' ? { codexEnd } : {}),
        ...(Array.isArray(antigravityGrants) ? { antigravityGrants: antigravityGrants.filter((v) => typeof v === 'string') } : {}),
        ...(taken.length > 0 ? { tookBack: taken } : {}),
    };
}
/** Read, change and write ~/.align/adapters under its lock, so that two setups at once lose neither's change. */
export function changeState(config, change) {
    const path = join(config.home, 'adapters');
    withLock(path, (held) => {
        const next = change(adapterState(config));
        held.guard();
        writeJson(path, next);
    });
}
export const turnedOff = (config, product, part) => adapterState(config).off[product]?.[part] === true;
/** What marks an entry in an agent's JSON settings as Align's: a tool allowed by name, or the hook's command, whichever copy of align wrote it. */
export const ALIGN_TOOL = /^mcp__align__/;
export const ALIGN_HOOK = / (hook listen --product claude-code|(news --hook (session-start|after-step)|hook (session-start|after-step|session-end|turn-end|busy) --product [a-z-]+) 2>\/dev\/null; exit 0)$/;
/**
 * The command a hook entry runs. Full paths, since an agent's hooks may not have this shell's PATH.
 * If that node or that copy of align is gone, after an update that moved it or an uninstall, the
 * shell cannot start it, and says so on stderr, which goes nowhere; the entry still exits 0.
 */
export function hookCommand(agent, event, { command, args } = thisProgram()) {
    const program = args.slice(0, -1); // without "mcp"
    const run = [command, ...program].map(shellWord).join(' ') + ` hook ${event} --product ${agent}`;
    // Only Claude's async Stop listener uses stderr and exit 2 to request a turn.
    return event === 'listen' ? run : run + ' 2>/dev/null; exit 0';
}
/** The full paths a hook entry runs, so that status can tell when they are gone. */
export function hookPathsIn(command) {
    const start = command.replace(ALIGN_HOOK, '');
    const words = [...start.matchAll(/'((?:[^']|'\\'')*)'|(\S+)/g)].map((match) => match[1]?.replaceAll(`'\\''`, "'") ?? match[2]);
    return words.filter((word) => !/^\w+=/.test(word) && word.startsWith('/'));
}
/** Whether these settings hold anything of Align's. */
export function hasAlign(settings) {
    const permissions = settings.permissions;
    const allow = isObject(permissions) && Array.isArray(permissions.allow) ? permissions.allow : [];
    const hooks = isObject(settings.hooks) ? Object.values(settings.hooks) : [];
    const commands = hooks.flatMap((groups) => (Array.isArray(groups) ? groups : []))
        .flatMap((group) => (isObject(group) && Array.isArray(group.hooks) ? group.hooks : []))
        .map((handler) => (isObject(handler) ? handler.command : undefined));
    return allow.some((name) => typeof name === 'string' && ALIGN_TOOL.test(name)) || commands.some((command) => typeof command === 'string' && ALIGN_HOOK.test(command));
}
/**
 * Reads a JSON settings file, changes it and writes it, in one step with nothing slow in between, so
 * that a change someone else saves meanwhile is not lost. change returns null to leave the file as it
 * is. Remembers a file Align made, which it removes again once nothing of Align's is left in it.
 */
export function changeSettings(config, path, change, options = {}) {
    const state = adapterState(config);
    const file = readSettings(path, options.check, options.allowEmpty === true ? { allowEmpty: true } : undefined);
    const settings = change(file);
    if (settings === null || JSON.stringify(settings) === JSON.stringify(file.settings))
        return false;
    if (!file.existed)
        changeState(config, (now) => ({ ...now, made: [...new Set([...now.made, path])] }));
    else if (file.wasEmpty)
        changeState(config, (now) => ({ ...now, empty: [...new Set([...(now.empty ?? []), path])] }));
    writeSettings(file, settings, state.made.includes(path) || !file.existed, state.empty?.includes(path) === true);
    const stillOurs = options.hasOurs ?? hasAlign;
    if (!stillOurs(settings)) {
        changeState(config, ({ made, empty, ...now }) => {
            const nextEmpty = (empty ?? []).filter((each) => each !== path);
            return { ...now, made: made.filter((each) => each !== path), ...(nextEmpty.length > 0 ? { empty: nextEmpty } : {}) };
        });
    }
    return true;
}
