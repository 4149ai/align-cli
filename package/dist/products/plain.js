// The plain path: an agent Align cannot tell. It hands Align nothing of its own: no hooks, no chat id
// in the environment or on a call. Its chat is ALIGN_SESSION where someone set it, or else an id made
// for the nearest process that outlives the command (chat.ts). It is first seen at its first Align
// call, and reads as quiet between calls.
import {} from '../product.js';
const NOTHING = { event: null, chat: null, source: null, model: null, reason: null, cwd: null, subagent: null };
export const plain = {
    id: 'agent',
    name: 'an agent',
    runs: () => false,
    isClient: () => false,
    chatFromMeta: () => null,
    chatFromEnv: () => null,
    readHook: () => NOTHING,
    isOwnProcess: () => false,
    hookOutput: () => '',
    hookChars: 0,
    hookBudgetMs: () => 0,
    hookEntries: () => ({}),
    hookFile: () => null,
    toolsAllowed: () => null,
    hooksAlso: null,
    hooksNeed: null,
    outputHidden: null,
    linkEndsTurn: false,
    memoryHint: null,
    tools: null,
    sandbox: null,
};
