// The first generation runs directly. After npm replaces the package, a
// worker gets a fresh module graph (including shared code and dependencies).
// The connector holds the harness connection for its entire lifetime.
import { MessageChannel, Worker } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import { versionOf } from './shared/index.js';
import { perform } from './runtime.js';
import { ownVersion, stillInstalled } from './version.js';
import { LISTED } from './tools.js';
import { WORKER_PROTOCOL } from './update.js';
export class UpdateUnavailable extends Error {
    constructor() { super('Align could not load the installed update. Try again shortly or reconnect Align MCP.'); }
}
function load(version) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./runtime-worker.js', import.meta.url), { stdout: true });
        // Never put worker diagnostics on the MCP stream.
        worker.stdout.resume();
        const fail = () => {
            worker.off('exit', fail);
            clearTimeout(timer);
            void worker.terminate();
            reject(new UpdateUnavailable());
        };
        const timer = setTimeout(fail, 5000);
        worker.once('exit', fail);
        worker.on('error', () => { });
        worker.once('message', (ready) => {
            if (ready?.protocol !== WORKER_PROTOCOL || !Array.isArray(ready.tools) || ready.version !== version || !stillInstalled(version))
                return fail();
            clearTimeout(timer);
            worker.off('exit', fail);
            resolve({ worker, tools: ready.tools });
        });
    });
}
// Log once, including background polls whose callers deliberately swallow
// failures. The old protocol-1 worker may omit the stage. Never echo its payload.
export class WorkerFailure extends Error {
}
function invoke(worker, work, roots) {
    return new Promise((resolve, reject) => {
        const { port1, port2 } = new MessageChannel();
        port1.on('message', (message) => {
            if (message.kind === 'roots') {
                void roots().then(value => port1.postMessage(value), () => port1.postMessage([]));
            }
            else if (message.kind === 'failed') {
                const stage = message.stage === 'execution' || message.stage === 'reply' ? message.stage : 'operation';
                reject(new WorkerFailure(`Replacement worker failed during ${work.kind} ${stage}.`));
            }
            else
                resolve(message);
        });
        // A crash after a write may mean it committed. Never replay the call.
        port1.once('close', () => reject(new WorkerFailure(`Replacement worker disconnected during ${work.kind}. Check the board before retrying.`)));
        try {
            worker.postMessage({ work, port: port2 }, [port2]);
        }
        catch {
            port1.close();
            reject(new WorkerFailure(`Could not send ${work.kind} to the replacement worker.`));
        }
    }).catch(error => {
        if (error instanceof WorkerFailure)
            process.stderr.write(`align: ${error.message}\n`);
        throw error;
    });
}
export function liveClient(initial, changed = () => { }) {
    let current = initial;
    let worker;
    let tools = LISTED;
    let switching;
    const running = new Set();
    async function replace() {
        // A global npm install briefly moves the old directory out of the way.
        // Wait for a complete new client before allowing the next operation.
        await Promise.allSettled([...running]);
        const until = Date.now() + 5000;
        while (Date.now() < until) {
            try {
                const version = versionOf(ownVersion());
                if (version === current)
                    return;
                if (version) {
                    const { worker: next, tools: updated } = await load(version);
                    const old = worker;
                    worker = next;
                    current = version;
                    next.once('exit', () => { if (worker === next)
                        current = ''; });
                    if (old)
                        void old.terminate();
                    if (JSON.stringify(tools) !== JSON.stringify(updated)) {
                        tools = updated;
                        changed();
                    }
                    return;
                }
            }
            catch { /* partial installation or interrupted download */ }
            await delay(200);
        }
        throw new UpdateUnavailable();
    }
    async function refresh() {
        if (!switching && !stillInstalled(current)) {
            switching = replace().finally(() => { switching = undefined; });
        }
        await switching;
    }
    return {
        async list() { await refresh(); return tools; },
        async run(work, roots = async () => []) {
            await refresh();
            const result = worker ? invoke(worker, work, roots) : perform(work, current, roots);
            running.add(result);
            try {
                const response = await result;
                if (response.kind !== work.kind)
                    throw new UpdateUnavailable();
                return response;
            }
            finally {
                running.delete(result);
            }
        },
        close() { if (worker)
            void worker.terminate(); },
    };
}
