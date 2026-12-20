// Align's hooks: an optional adapter, not part of the base product. An agent with them turned on runs
// "align hook <event> --product <id>" when a chat starts, after each step, when its turn ends and
// when the chat ends (hook-run.ts): the chat is on the board from its start, says it is still here,
// is told what is new for its work between its own Align calls, and, ending a turn of setup with its
// introduction not whole, shows the board it waits on its person (2026-12-14). On by default since 2026-12-12: setup turns them
// on for the agent product that runs it (adapters.ts). They go in each product's settings for every
// folder the person works in (product.ts); in a folder with no Align board they print nothing
// and reach nothing. Each hook is told its product, so it never guesses.
//
// Claude Code and Codex both read hooks from a JSON file with the same shape (checked against their
// documentation on 2026-12-11; links in PLAN.md): { "hooks": { "<Event>": [ { "matcher"?, "hooks":
// [ { "type": "command", "command", "timeout" } ] } ] } }. What each product's entries are, and what
// each takes back, is in products/.
import { existsSync } from 'node:fs';
import { productNamed } from './products/index.js';
import { ALIGN_HOOK, KNOWN, changeSettings, hookCommand, hookPathsIn, isKnown, thisProgram } from './product.js';
export { hookCommand };
import { isObject, readSettings, withKey } from './settings-file.js';
export const HOOK_AGENTS = KNOWN;
export const isHookAgent = isKnown;
/** The file a product reads its hooks from. */
const hookPlace = (config, agent) => productNamed(agent).hookFile(config);
export const HOOK_EVENTS = ['session-start', 'after-step', 'session-end', 'turn-end'];
export const isHookEvent = (value) => HOOK_EVENTS.includes(value);
/** What marks an entry as Align's own, whichever copy of align wrote it. */
const OURS = ALIGN_HOOK;
/** An entry an earlier client wrote (`align news --hook …`): it runs a command this client does not have, so it does nothing. */
const EARLIER = / news --hook (session-start|after-step) 2>\/dev\/null; exit 0$/;
/** What turning them on adds: the product's own entries for its events (products/). */
export function hookEntries(agent, start = thisProgram()) {
    return productNamed(agent).hookEntries((event) => hookCommand(agent, event, start));
}
const isOurs = (handler) => isObject(handler) && typeof handler.command === 'string' && OURS.test(handler.command);
/**
 * The same settings without Align's entries, every other key where it was; with put, Align's new
 * entries are then added at the end of each event. A group, an event or hooks itself left empty goes too.
 */
function without(settings, put = {}) {
    let hooks = isObject(settings.hooks) ? settings.hooks : {};
    for (const [event, groups] of Object.entries(hooks)) {
        const has = Array.isArray(groups) && groups.some((group) => isObject(group) && Array.isArray(group.hooks) && group.hooks.some(isOurs));
        if (!has && put[event] === undefined)
            continue;
        const kept = !Array.isArray(groups) ? [] : groups.flatMap((group) => {
            if (!isObject(group) || !Array.isArray(group.hooks) || !group.hooks.some(isOurs))
                return [group];
            const rest = group.hooks.filter((handler) => !isOurs(handler));
            return rest.length === 0 ? [] : [withKey(group, 'hooks', rest)];
        });
        const all = [...kept, ...(Array.isArray(put[event]) ? put[event] : [])];
        hooks = withKey(hooks, event, all.length > 0 ? all : undefined);
    }
    for (const [event, groups] of Object.entries(put))
        if (hooks[event] === undefined)
            hooks = withKey(hooks, event, groups);
    if (Object.keys(hooks).length === 0)
        return withKey(settings, 'hooks', undefined);
    return withKey(settings, 'hooks', hooks);
}
function ourHooks(settings) {
    if (!isObject(settings.hooks))
        return [];
    return Object.entries(settings.hooks).flatMap(([event, groups]) => (Array.isArray(groups) ? groups : [])
        .flatMap((group) => (isObject(group) && Array.isArray(group.hooks) ? group.hooks : []))
        .filter(isOurs).map((handler) => ({
        event, command: handler.command, action: handler.command.match(OURS)?.[0],
        type: handler.type, asyncRewake: handler.asyncRewake === true,
    })));
}
/** Turns it on: Align's entries, in place of any Align entries already there. */
export function turnOn(config, agent, start = thisProgram()) {
    const custom = productNamed(agent).hooks;
    if (custom != null)
        return custom.on(config, start);
    const path = hookPlace(config, agent);
    let had = false;
    const changed = changeSettings(config, path, (file) => {
        had = ourHooks(file.settings).length > 0;
        return without(file.settings, hookEntries(agent, start));
    });
    if (!changed)
        return { done: 'already', files: [] };
    return { done: had ? 'replaced' : 'added', files: [path] };
}
/** Turns it off: takes out only Align's entries. A file Align made, left empty, is removed. */
export function turnOff(config, agent) {
    const custom = productNamed(agent).hooks;
    if (custom != null)
        return custom.off(config);
    const path = hookPlace(config, agent);
    const changed = changeSettings(config, path, (file) => (ourHooks(file.settings).length === 0 ? null : without(file.settings)));
    return changed ? { done: 'removed', files: [path] } : { done: 'absent', files: [] };
}
/**
 * Whether it is on, and whether what it runs is still there. `stale`: Align's entries are an earlier
 * client's, which do nothing now; turning the hooks on (init, join, align hook on) replaces them.
 */
export function hookState(config, agent) {
    const custom = productNamed(agent).hooks;
    if (custom != null)
        return custom.state(config);
    let installed;
    try {
        installed = ourHooks(readSettings(hookPlace(config, agent)).settings);
    }
    catch (error) {
        return { state: 'unknown', gone: null, reason: error.message };
    }
    const commands = installed.map(hook => hook.command);
    if (commands.length === 0)
        return { state: 'off', gone: null };
    if (commands.some((command) => EARLIER.test(command)))
        return { state: 'stale', gone: null };
    // A package update can add hooks without rewriting a person's settings.
    // Compare event and behavior independently of where the client was installed.
    const expected = ourHooks({ hooks: hookEntries(agent) });
    const complete = expected.every(want => installed.some(have => have.event === want.event && have.action === want.action && have.type === want.type && have.asyncRewake === want.asyncRewake));
    if (!complete)
        return { state: 'incomplete', gone: null };
    return { state: 'on', gone: [...new Set(commands.flatMap(hookPathsIn))].find((each) => !existsSync(each)) ?? null };
}
