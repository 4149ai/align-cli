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
    hookBudgetMs: () => 0,
    hookEntries: () => ({}),
    hookFile: () => null,
    hooksNeed: null,
    memoryHint: null,
    waitAdvice: 'When you have finished and this session stays open: if your agent wakes you when a command you ran in the background ends, run align wait that way. When it returns, deal with it: answer from what you know, or put it to your user. Then run it again. If your agent does not wake you, leave it: every Align call brings what is new.',
    tools: null,
    sandbox: null,
};
