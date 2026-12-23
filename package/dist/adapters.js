// Align's two optional adapters, its tools and its hooks, on by default (the owner, 2026-12-12: "by
// default, what gets installed, I think, should be the ideal scenario"; "Yes, we should be vendor
// aware"). Setup turns both on for the agent product that runs it, in that product's settings for every
// folder the person works in, and says which files changed and how to turn each off. A part the person
// turned off stays off until they turn it on again. An agent setup cannot tell, signs of two agents
// at once, or --no-tools: nothing is changed, and the agent asks its person, as before. Everything
// works without them, from the shell. The writing is in each product's file (products/) and in
// hook.ts; this file decides what to do and says what was done.
import { dirname, sep } from 'node:path';
import { productNamed } from './products/index.js';
import { Problem } from './config.js';
import { hookState, turnOff, turnOn } from './hook.js';
import { KNOWN as PRODUCTS, adapterState, changeState, thisProgram, turnedOff } from './product.js';
import { APPROVED, EXPOSED } from './tools.js';
const PARTS = ['tools', 'hook'];
/** A failure to write, such as a sandbox's refusal, changes nothing more and is said; anything else is a bug. */
function attempt(work) {
    try {
        return work();
    }
    catch (error) {
        const { code, path } = error;
        if (error instanceof Problem)
            return { done: 'refused', files: [], reason: error.message.replace(/\.$/, '') };
        if (typeof code === 'string')
            return { done: 'refused', files: [], reason: `${path ?? 'a settings file'} could not be written (${code})` };
        throw error;
    }
}
/** Turns one adapter on or off for one agent product. */
export function turn(config, product, part, on, cwd, start = thisProgram()) {
    return attempt(() => {
        adapterState(config); // a damaged ~/.align/adapters refuses here, before anything is changed
        if (part === 'hook')
            return on ? turnOn(config, product, start) : turnOff(config, product);
        const tools = productNamed(product).tools;
        return on ? tools.on(config, cwd, start) : tools.off(config, cwd, start);
    });
}
/** A person's own "off" is kept, so that the next setup does not put it back; their "on" clears it. */
export function rememberChoice(config, product, part, on) {
    changeState(config, (state) => ({ ...state, off: { ...state.off, [product]: { ...state.off[product], [part]: !on } } }));
}
/** A path under the home folder, as ~/... */
const short = (config, path) => {
    const home = dirname(config.home);
    return path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length)}` : path;
};
const listed = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
/** One change, in words. */
export function described(config, product, part, change) {
    const changed = change.files.length > 0 ? ` Changed ${listed(change.files.map((path) => short(config, path)))}.` : '';
    const manual = change.manual ? ` Your person can ${change.manual}` : '';
    const waking = part === 'hook' ? productNamed(product).wakeHost?.(config) : undefined;
    const need = part === 'hook' ? [productNamed(product).hooksAlso, productNamed(product).hooksNeed ?? (waking?.running === false ? waking.said : null)].filter(Boolean).join(' ') : '';
    const trust = need === '' ? '' : ` ${need}`;
    const all = APPROVED.length;
    const count = change.allowed ?? all;
    const boards = ` Before boards, which makes or joins a board, and rule, which saves a person's word for the whole board, ${productNamed(product).name} asks your person.`;
    const said = part === 'tools' && (change.done === 'added' || change.done === 'replaced') ? productNamed(product).toolsAllowed(count, all) : null;
    const allowed = said === null ? '' : ` ${said}${boards}`;
    const note = change.reason ? ` ${change.reason[0].toUpperCase()}${change.reason.slice(1)}.` : '';
    const removed = part === 'tools' && productNamed(product).toolsRemoved;
    const also = change.also ? ` ${change.also.replaceAll(`${dirname(config.home)}${sep}`, `~${sep}`)}` : '';
    switch (change.done) {
        case 'added':
        case 'replaced': return `on, in every folder, from the next session.${changed}${note}${allowed}${also}${trust}`;
        case 'already': return `already on${change.reason ? `: ${change.reason}` : ''}.${also}${trust}`;
        case 'removed': return removed ? `off. ${removed}${changed}${also}` : `off. Removed Align's entries, and nothing else.${changed}`;
        case 'absent': return `was not on. Nothing was changed.${also}`;
        case 'refused': return `not changed: ${change.reason}.${manual}`;
        case 'partly': return `partly changed: ${change.reason}.${changed}${manual}`;
    }
}
const partName = (product, part) => part === 'tools'
    ? `Tools (${EXPOSED.join(', ')})`
    : `Hooks, which run when each ${productNamed(product).name} chat starts, after each step and at each turn end, and bring it board news in the chat`;
function nextStep(config, product, tools, hook) {
    let state = tools === null || hook === null ? 'manual' : 'ready';
    const host = productNamed(product);
    const changed = (part) => part?.done === 'added' || part?.done === 'replaced';
    const steps = [];
    if (hook === null)
        steps.push('Hooks were left off by choice. Updates are available on Align calls.');
    else if (hook.done === 'refused' || hook.done === 'partly')
        steps.push('Report the hook problem below. Do not promise board news in the chat.');
    else if (host.hooksUntrusted) {
        const trust = host.hooksUntrusted(config);
        if (changed(hook) || !trust?.of || trust.untrusted > 0) {
            state = 'approval';
            steps.push(`For board news in the chat, ${host.trustStep?.step ?? ''} Never approve hooks on their behalf.`);
        }
    }
    else if (host.wakeHost?.(config).step)
        steps.push(`Tell your person: ${host.wakeHost(config).step} Never turn it on for them.`);
    if (tools === null)
        steps.push('Tools were left off by choice. Use the Align CLI.');
    else if (tools.done === 'refused' || tools.done === 'partly')
        steps.push('Report the tools problem below. Use the Align CLI for now.');
    else if (tools.reason)
        steps.push('Mention the existing settings limitation below if it affects access.');
    if ([tools, hook].some(part => part?.done === 'refused' || part?.done === 'partly'))
        state = 'problem';
    return { state, next: steps.join(' ') };
}
/** Null when nothing was tried: no agent it can tell, signs of two, or --no-tools. */
export function adaptersAtSetup(config, cwd, start = thisProgram()) {
    const product = config.runningUnder;
    if (product === null || config.withoutTools)
        return null;
    try {
        adapterState(config);
    }
    catch (error) {
        if (!(error instanceof Problem))
            throw error;
        return { product, text: `ALIGN’S TOOLS AND HOOKS, optional adapters, for ${productNamed(product).name}\n${error.message}`, state: "problem", next: "Report the settings error below. Use the Align CLI for now.", ask: false };
    }
    const done = PARTS.map((part) => ({ part, change: turnedOff(config, product, part) ? null : turn(config, product, part, true, cwd, start) }));
    const lines = done.map(({ part, change }) => {
        if (change === null)
            return `${partName(product, part)}: left off, as your person turned it off. On again: align ${part} on --agent ${product}`;
        const on = change.done === 'added' || change.done === 'replaced' || change.done === 'already';
        return `${partName(product, part)}: ${described(config, product, part, change)}${on ? ` Off: align ${part} off --agent ${product}` : ''}`;
    });
    const tools = done[0].change;
    return {
        product,
        text: [`ALIGN’S TOOLS AND HOOKS, optional adapters, for ${productNamed(product).name}`, ...lines,
            'Everything also works from the shell without them: align check-in and align check-out.'].join('\n'),
        ...nextStep(config, product, tools, done[1].change),
        ask: tools !== null && (tools.done === 'refused' || tools.done === 'partly'),
    };
}
export function wakeStatus(config) {
    try {
        if (adapterState(config).wakeOff)
            return 'Automatic wakes are off on this computer. Restore with align wake on.';
        const hosts = PRODUCTS.flatMap((product) => productNamed(product).wakeHost?.(config).said ?? []);
        return ['Automatic wakes are enabled for supported chats. Direct questions can use a model turn. Disable with align wake off.', ...hosts].join('\n');
    }
    catch {
        return 'Automatic wakes are paused because Align could not read the local settings.';
    }
}
/** "align tools" and "align hook": the same answer, for both parts and both products. */
export function adaptersStatus(config, cwd) {
    const lines = PRODUCTS.map((product) => {
        const tools = productNamed(product).tools.state(config, cwd, thisProgram());
        const hook = hookState(config, product);
        const hookSaid = hook.state === 'unknown' ? `unknown (${hook.reason})`
            : hook.state === 'incomplete' ? `incomplete${hook.reason ? ` (${hook.reason})` : ''}. Run "align hook on --agent ${product}" to refresh them`
                : hook.state === 'stale' ? `from an earlier version of Align, so they do nothing; "align hook on --agent ${product}" puts in this version's`
                    : hook.state === 'on' && hook.gone !== null ? `on, but it runs ${hook.gone}, which is no longer there, so it does nothing; "align hook on --agent ${product}" puts in this copy`
                        : hook.state === 'on' && notTrusted(config, product) !== null ? `in its settings, but ${notTrusted(config, product)}, so ${productNamed(product).name} does not run them. Tell your person: ${trustStep(product)}`.replace(/\.$/, '')
                            : hook.state;
        const off = PARTS.filter((part) => turnedOff(config, product, part));
        const host = hook.state === 'on' ? productNamed(product).wakeHost?.(config) : undefined;
        return `${productNamed(product).name}: tools ${tools}; hooks ${hookSaid}.${host && !host.running ? ` ${host.said}` : ''}${off.length > 0 ? ` Your person turned ${listed(off.map((part) => `the ${part}`))} off, so setup leaves ${off.length === 1 ? 'it' : 'them'} off.` : ''}`;
    });
    const names = PRODUCTS.join('|');
    return ['ALIGN’S TOOLS AND HOOKS, optional adapters, in every folder', ...lines,
        `On or off: align tools on|off --agent ${names}, and align hook on|off --agent ${names}.`].join('\n');
}
/** One line for \`align status\`: whether this product's hooks are on, and whether what they run is still there. */
/** What a person does so that the product runs Align's hooks. */
const trustStep = (product) => productNamed(product).trustStep?.step ?? '';
/** Hooks that are in a product's settings and that its person has not trusted, in words; null when all are, or its files cannot say. */
function notTrusted(config, product) {
    const found = productNamed(product).hooksUntrusted?.(config) ?? null;
    if (found === null || found.untrusted === 0)
        return null;
    return found.untrusted === found.of ? 'your person has not trusted them' : `your person has not trusted ${found.untrusted} of the ${found.of}`;
}
export function hookStateFor(config, product) {
    const hook = hookState(config, product);
    if (hook.state === 'unknown')
        return `${productNamed(product).name}'s hooks: unknown (${hook.reason}).`;
    if (hook.state === 'off')
        return `${productNamed(product).name}'s hooks are off, so a chat is seen only at its first Align call. On: align hook on --agent ${product}.`;
    if (hook.state === 'incomplete')
        return `${productNamed(product).name}'s hooks are incomplete${hook.reason ? ` (${hook.reason})` : ''}. Run "align hook on --agent ${product}" to refresh them.`;
    if (hook.state === 'stale')
        return `${productNamed(product).name}'s hooks are from an earlier version of Align, so they do nothing, and a chat is seen only at its first Align call. "align hook on --agent ${product}" puts in this version's.`;
    const untrusted = hook.gone === null ? notTrusted(config, product) : null;
    if (untrusted !== null)
        return `${productNamed(product).name}'s hooks are in its settings, but ${untrusted}, so ${productNamed(product).name} does not run them: a chat is seen only at its first Align call, and is told what is new only on its own Align calls. Tell your person: ${trustStep(product)}`;
    return hook.gone === null ? `${productNamed(product).name}'s hooks are on.` : `${productNamed(product).name}'s hooks are on, but they run ${hook.gone}, which is no longer there. "align hook on --agent ${product}" puts in this copy.`;
}
