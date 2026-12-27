import { isId } from './shared/index.js';
import { Problem } from './config.js';
import { homeOf } from './context.js';
import { Refused } from './relay.js';
import { CARRY_ON, droppedWords, forgetWaiting, init, join, keepWaiting, waitingHere, waitingOf } from './setup.js';
/** Decide from a snapshot. An introduction can only resume its own checkout's handoff. */
export function nextSetup(request, pending) {
    if (request.command === 'intro') {
        if (!pending)
            return { action: 'introduce' };
        const { left } = pending;
        if (!pending.here) {
            // Only the folder may be shown outside that checkout.
            return { action: 'elsewhere', text: [
                    'NOTHING WAS CHANGED. A SETUP IS WAITING IN ANOTHER FOLDER.',
                    `align ${left.command}, started in ${left.root ?? left.cwd}, waits for your person to approve its code.`,
                    'Run align intro in that folder to finish it. To set up this repository instead, run align init here, which replaces it.',
                ].join('\n') };
        }
        const repo = request.repo ?? left.repo;
        if (repo !== undefined && repo !== 'new' && repo !== 'alias' && !isId(repo))
            throw new Problem('--repo is the id of a repository of the board, "alias" for a verified alternate address, or "new". Nothing was changed.');
        return { action: 'run', left: { ...left, ...(repo === undefined ? {} : { repo }) } };
    }
    if (request.command === 'init' && !request.own && request.board === undefined && request.space === undefined &&
        pending?.here && pending.left.command === 'join') {
        throw new Problem('A join is already waiting in this repository. Run align intro here to continue it.');
    }
    return { action: 'run', left: request };
}
/**
 * Runs init or join from the shell, leaving what it was given in ~/.align until it finishes, so that
 * align intro carries it on once the person approves the code, and the line it began with, a join
 * link and its key in it, is never run again.
 */
export async function runSetup(config, say, request, againLine) {
    const home = homeOf();
    const next = nextSetup(request, waitingHere(home, request.cwd));
    if (next.action === 'introduce')
        return null;
    if (next.action === 'elsewhere') {
        say(next.text);
        return 1;
    }
    const { left } = next;
    const settings = left.noTools ? { ...config, withoutTools: true } : config;
    let dropped = null;
    try {
        dropped = keepWaiting(home, left); // a carry-on keeps the first try's time and folder
    }
    catch {
        // Where ~/.align cannot be written (inside Codex's sandbox), the setup below fails on the relay and says how to run it.
    }
    if (dropped !== null)
        say(droppedWords(dropped));
    const run = { from: 'shell', ...(left.account !== undefined && { account: left.account }), again: { run: againLine ?? CARRY_ON }, ...(left.name !== undefined && { name: left.name }), ...(left.include && { include: left.include }), ...(left.space === undefined ? {} : { space: left.space }), ...(left.repo === undefined ? {} : { choice: left.repo }) };
    try {
        const ended = left.command === 'init'
            ? await init(settings, say, left.cwd, { ...(left.board === undefined ? {} : { board: left.board }), own: left.own === true, run })
            : await join(settings, say, left.cwd, left.link, run);
        if (ended === 'done')
            forgetWaiting(home);
        return 0;
    }
    catch (error) {
        // Refused or wrong, it is not carried on. Anything else, the relay out of reach or its answer lost,
        // may have left a board made: what waits keeps its key, and align intro tries again with it.
        // A rejected edit (for example a mistyped folder) must not throw away
        // the Space and repositories of the last valid proposal.
        if ((error instanceof Refused || error instanceof Problem) && !waitingOf(home)?.proposal)
            forgetWaiting(home);
        throw error;
    }
}
