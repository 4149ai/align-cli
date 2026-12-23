// Version 1 of the in-process boundary. The connector owns stdio and timers.
// Everything that reads or writes a board runs in the installed client.
// No entry, tool arguments or board key are retained for a handover.
import { parentPort } from 'node:worker_threads';
import { runTool, endChat } from './mcp-tools.js';
import { registration, pollWake } from './wake.js';
import { ownVersion } from './version.js';
import { productOf } from './products/index.js';
import { wakeAllowed } from './product.js';
import { openCall, isReply } from './call.js';
import { newsFor } from './news-read.js';
import { LISTED } from './tools.js';
export async function perform(work, version, roots) {
    switch (work.kind) {
        case 'tool': {
            const state = {};
            const reply = await runTool(work.call, roots, binding => { state.binding = binding; }, (here, chat) => {
                if (here.product.wake && wakeAllowed(here.home.root, here.product))
                    state.watch = registration(here, chat);
            });
            return { kind: work.kind, reply, ...state };
        }
        case 'end':
            await endChat(work.cwd, work.clientName, work.last, work.deadline);
            return { kind: work.kind };
        case 'wait': {
            const { chat, member, board, cwd } = work.binding;
            const product = productOf(process.env, { named: work.product });
            const call = await openCall({ tool: 'wait', product, cwd, from: 'shell' });
            if (isReply(call))
                return { kind: work.kind, found: call };
            if (call.chat !== chat || call.here.member !== member || call.here.conn.boardId !== board) {
                return { kind: work.kind, found: { ok: false, text: 'The original Align session changed. Wait stopped.' } };
            }
            return { kind: work.kind, found: await newsFor('wait', call) };
        }
        case 'poll':
            return { kind: work.kind, ...await pollWake(work.sweep, version) };
    }
}
export function startWorker() {
    const parent = parentPort;
    const version = ownVersion();
    parent.on('message', async ({ work, port }) => {
        let stage = 'execution';
        try {
            const result = await perform(work, version, () => new Promise(resolve => {
                port.once('message', resolve);
                port.postMessage({ kind: 'roots' });
            }));
            stage = 'reply';
            port.postMessage(result);
        }
        catch {
            port.postMessage({ kind: 'failed', stage });
        }
        finally {
            port.close();
        }
    });
    parent.postMessage({ protocol: 1, version, tools: LISTED });
}
