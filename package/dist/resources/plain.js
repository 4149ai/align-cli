// The plain kind's observing half: a tracker, a document, a design file, a site, any kind this client
// does not know. Align never opens it, so it observes nothing: where inside it is a part the agent
// names, after " > " in check_in's `on`. Two pieces of work meet there when they name the same part, or
// either names none (shared's kinds/plain.ts).
import { PLAIN } from '../shared/index.js';
export const PLAIN_ADAPTER = {
    kind: 'plain',
    rules: PLAIN,
    partOf(given) {
        const part = given.trim();
        const problem = PLAIN.partProblem(part, false);
        return problem === null ? { part } : { problem };
    },
};
