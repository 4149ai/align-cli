// A confirmed creation can outlive the temporary device-link prompt. Keep its
// progress per repository. The key stays in the usual board folder only.
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { isId, newId } from './shared/index.js';
import { Problem } from './config.js';
import { BROKEN, Busy, MISSING, joinLinkOf, readJson, takeLock, writeJson } from './home.js';
// Allow one retry after takeLock moves a dead process's lock aside.
export async function creationLock(home) {
    try {
        return await takeLock(join(home.root, 'creation'), { waitMs: 100 });
    }
    catch (error) {
        if (error instanceof Busy)
            throw new Problem('Another setup is running on this computer. Retry when it finishes.');
        throw error;
    }
}
function path(home, root) {
    return join(home.root, 'creating', createHash('sha256').update(root).digest('hex'));
}
export function creationAt(home, root) {
    const saved = readJson(path(home, root));
    if (saved === MISSING)
        return null;
    const state = saved;
    if (saved === BROKEN || !isId(state?.board) || state.plan?.repositories[0]?.root !== root) {
        throw new Problem('Cannot read setup progress for this repository. Recover the existing board before starting again.');
    }
    return state;
}
export function resume(home, state) {
    const made = joinLinkOf(home, state.board);
    if (!made)
        throw new Problem('Recover the existing board key from a linked device before continuing setup.');
    const root = state.plan.repositories[0].root;
    return { command: 'init', cwd: root, root, made, attempted: true, proposal: state.plan, at: state.at,
        noTools: state.noTools, ...(state.byBoards && { by: 'boards' }) };
}
export function beginCreation(board, plan, pending) {
    return {
        board, plan, byBoards: pending.by === 'boards', noTools: !!pending.noTools, at: Date.now(),
        steps: plan.repositories.map(() => ({ repo: newId(), changed: [] })),
    };
}
export function checkpoint(home, state) {
    writeJson(path(home, state.plan.repositories[0].root), state, { sync: true });
}
export function finishCreation(home, root) {
    rmSync(path(home, root), { force: true });
}
