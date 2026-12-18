// Every product Align can tell and set up. A new product is a file in this folder, a line here, and
// its id in `KNOWN` (product.ts).
import { antigravity } from './antigravity.js';
import { claudeCode } from './claude-code.js';
import { codex } from './codex.js';
import { plain } from './plain.js';
const BY_ID = {
    'claude-code': claudeCode,
    codex,
    antigravity,
};
export const PRODUCTS = [claudeCode, codex, antigravity];
/** One of the products Align can tell and set up, by its id. */
export const productNamed = (id) => BY_ID[id];
/**
 * The product that runs this process. A hook is told it: setup registers each hook as
 * `align hook <event> --product claude-code` (or `codex`), and that name comes first, so a hook never
 * guesses. Then the name a product's MCP client gave, where the server has one. Then the environment,
 * where exactly one product's signs are there. A name that is no product's, signs of both (Codex
 * started from a shell Claude Code opened) or of none: the plain path.
 */
export function productOf(env, { named, clientName } = {}) {
    if (named)
        return PRODUCTS.find((product) => product.id === named) ?? plain;
    if (clientName) {
        const found = PRODUCTS.find((product) => product.isClient(clientName));
        if (found !== undefined)
            return found;
    }
    const running = PRODUCTS.filter((product) => product.runs(env));
    return running.length === 1 ? running[0] : plain;
}
