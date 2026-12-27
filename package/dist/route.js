// Where a call from a folder that is no repository goes, by its paths. A chat in no repository has one
// board (chat.ts, `boardChoice`), set by boards use or by a check-in whose paths are all in repositories
// of one board, and every route reads it there: the tool server, the shell, the hooks, align status.
// Each path, relative or full, is made whole from the folder the call runs in and resolved to its
// repository, and the call runs from that repository, so each path is stored from its own repository's
// root under that repository. The board changes only while the chat has no open work.
import { resolve } from 'node:path';
import { offBoardSaid } from './check-in.js';
import { boardChoice, chatsOf, pickingChat, plainHandedTo } from './chat.js';
import { accountFor } from './context.js';
import { joinLinkOf } from './home.js';
import { existingFolder, repoAt, whichBoard } from './paths.js';
import { sealerFor } from './seal.js';
/** Whether this chat has work open on the board, as its own file there says. Read on this computer only. */
export async function openWorkOn(home, product, chat, board) {
    const account = accountFor(home, product, board);
    const link = joinLinkOf(home, board);
    if (account === null || link === null)
        return false;
    try {
        const chats = chatsOf(home, await sealerFor(account.relay, link));
        // Between two separate checkouts a restarted host has a different process id.
        const file = await chats.read(chat);
        if (file?.work != null || file?.pendingSources?.length)
            return true;
        // Work its plain id holds there and has not handed yet is the chat's (on-board.ts `takeOverPlain`).
        const plain = plainHandedTo(home, product, chat);
        const held = plain === null ? null : await chats.read(plain);
        return held !== null && held.handedTo === undefined && held.work !== null;
    }
    catch {
        return false;
    }
}
/** The paths a call gives, as given. */
export const pathsGiven = (given) => (Array.isArray(given.paths) ? given.paths : typeof given.paths === 'string' ? [given.paths] : []).filter((each) => typeof each === 'string' && each.trim() !== '');
/**
 * Where a call from `from`, a folder in no repository, goes by its paths; null where `from` is in a
 * repository or the call gives none, so the folder decides as it does for any call.
 */
export async function routeByPaths(home, product, handed, from, given, tool = 'check_in') {
    if (repoAt(from) !== null)
        return null;
    const raw = pathsGiven(given);
    if (raw.length === 0)
        return null;
    const full = raw.map((each) => {
        const path = each.trim();
        return path.startsWith('!') ? `!${resolve(from, path.slice(1))}` : resolve(from, path);
    });
    const repos = full.map((path) => repoAt(existingFolder(path.replace(/^!/, ''))));
    // Paths in no repository at all: the folder's own reply names them. Among others, each is left out by the check-in.
    if (repos.every((repo) => repo === null))
        return null;
    const held = (board) => joinLinkOf(home, board) !== null;
    const unique = [...new Map(repos.flatMap((repo) => (repo === null ? [] : [[repo.root, repo]]))).values()];
    const judged = unique.map((repo) => ({ repo, found: whichBoard(home, repo.root, held) }));
    const boards = [...new Set(judged.flatMap(({ found }) => (found.on ? [found.board] : [])))];
    const into = (board) => judged.find(({ found }) => found.on && found.board === board).repo.root;
    const routed = { ...given, paths: full };
    const chat = pickingChat(home, product, handed);
    const choice = boardChoice(home, product, chat);
    if (choice !== null && chat !== null && boards.some((board) => board !== choice.board) && await openWorkOn(home, product, chat, choice.board)) {
        // Its work is open on its board: it stays there, and what is on another board is left out.
        if (boards.includes(choice.board))
            return { cwd: into(choice.board), given: routed };
        const leftOut = full.flatMap((_, i) => {
            if (repos[i] === null)
                return [];
            const found = judged.find(({ repo }) => repo.root === repos[i].root).found;
            return [{ path: raw[i], why: (found.on ? 'other-board' : found.why === 'malformed' ? 'malformed' : 'no-board'), root: repos[i].root, ...(found.on ? { board: found.board } : {}) }];
        });
        // find saves nothing: it is told only that the paths are not on this chat's board.
        if (tool === 'find')
            return { error: [`None of your paths is on the board this chat works on, ${choice.board}, so find looked nowhere:`, ...offBoardSaid(choice.board, leftOut), 'find looks on that board: give paths of it, or none.'].join('\n') };
        return { error: ['NOT SAVED', `None of your paths is on the board this chat works on, ${choice.board}, where its work is open:`, ...offBoardSaid(choice.board, leftOut), 'Check out there first to move this chat, or give paths of that board.'].join('\n') };
    }
    if (boards.length > 1) {
        if (tool === 'find')
            return { error: `These paths are in repositories on ${boards.length} Align boards: ${boards.join(', ')}. find looks on one board, so it looked nowhere: give the paths of one board's repositories.` };
        return { error: `NOT SAVED\nThese paths are in repositories on ${boards.length} Align boards: ${boards.join(', ')}. One piece of work is on one board, so this call did nothing. Give the paths of one board's repositories, and check in to the others from a chat of their own.` };
    }
    // On no board: the repository's own reply says why, and how to join.
    if (boards.length === 0)
        return { cwd: unique[0].root, given: routed };
    return { cwd: into(boards[0]), given: routed, outside: { folder: from, board: boards[0], was: choice !== null && choice.board !== boards[0] ? { board: choice.board, how: choice.how } : null } };
}
