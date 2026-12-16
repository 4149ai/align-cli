// Settings for the commands a person or setup runs, all from the environment. The board's own calls
// take nothing from here but where ~/.align is: the relay a board is reached at is the one that issued
// the computer's token (relay.ts), whatever ALIGN_RELAY says.
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { PRODUCTS } from './chat.js';
import { DEFAULT_RELAY, Problem } from './home.js';
export { DEFAULT_RELAY, Problem };
export const shown = (text, max) => text.trim().slice(0, max).replace(/\p{C}/gu, '');
export function readConfig(env, interactive) {
    let url;
    try {
        url = new URL(env.ALIGN_RELAY || DEFAULT_RELAY);
    }
    catch {
        throw new Problem('ALIGN_RELAY is not a web address.');
    }
    // The computer's token travels to this address, so it must be encrypted unless it stays on this machine.
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
        throw new Problem('ALIGN_RELAY must start with https://');
    // Each product says from its own file what it sets in its commands' environment (products/).
    const signs = PRODUCTS.filter((product) => product.runs(env)).map((product) => product.id);
    // An agent may run commands in a terminal of its own, which looks like a person's. It is taken at its word.
    const person = interactive && signs.length === 0;
    // An agent's command is stopped after two minutes by default in Claude Code. The wait fits inside that; then the command is run again.
    const seconds = Number(env.ALIGN_WAIT_SECONDS || (person ? 600 : 60));
    return {
        relay: url.origin,
        home: join(homedir(), '.align'),
        label: shown(hostname().replace(/\.local$/, ''), 60) || 'computer',
        waitMs: (Number.isFinite(seconds) && seconds >= 0 ? seconds : 60) * 1000,
        interactive: person,
        runningUnder: signs.length === 1 ? signs[0] : null,
        agentUnclear: signs.length > 1,
        claudeHome: env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'),
        codexHome: env.CODEX_HOME || join(homedir(), '.codex'),
        antigravityHome: env.ANTIGRAVITY_CONFIG_DIR || join(homedir(), '.gemini', 'config'),
    };
}
