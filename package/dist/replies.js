// What a call replies when it could not do its work. Each is written for an agent to act on: what
// happened, what to tell its person, and what to do next.
import { SUGGEST_ALIGN } from './agent-settings.js';
import { BOARD_FILE, nearSaid, pendingMove, ruleSaid } from './paths.js';
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
export { nearSaid };
/** The one line a folder in no repository is told about putting the folder itself on a board: only a repository goes on one. */
export const PLAIN_FOLDER = 'To put this folder itself on a board, on your person\'s say: make it a repository with git init, then boards with create or join (in a shell: align init).';
/**
 * A call that cannot go on while a setup here waits on the person's approval of this computer (not
 * linked, or no board yet, as setup makes it after): the link step again, first and whole (setup.ts
 * `linkWaiting`), in place of the reply. `doing` names what did nothing.
 */
export async function notLinkedYet(reply, doing, home, cwd, runningUnder) {
    const { linkWaiting } = await import('./setup.js');
    const { isKnown } = await import('./product.js');
    const waiting = linkWaiting(home, cwd, isKnown(runningUnder) ? runningUnder : null);
    // Ok: showing the link step is what the call should do now (setup.ts `Ended`).
    return waiting === null ? reply : { text: `NOT LINKED YET: your person has not approved this computer, so ${doing} did nothing.\n\n${waiting}`, ok: true };
}
/**
 * `tool` is the call refused; null for the session-start hook, where no call was made: it says what a
 * call here would do instead.
 */
export function notHereReply(tool, why) {
    const didNothing = tool === null ? 'no call to Align from this chat is saved here' : `${tool} did nothing`;
    switch (why.why) {
        case 'windows':
            return { text: `Align does not run on Windows yet, so ${didNothing}. Use it from macOS or Linux, or from WSL. Carry on with your work.`, ok: false, person: true };
        case 'not-linked':
            if (why.number)
                return {
                    text: 'Account ' + why.number + ' for this board is disconnected, so ' + didNothing + '. Reconnect the same Google account with align accounts add. Other boards keep their accounts.',
                    ok: false, person: true,
                };
            return {
                text: ['NOT LINKED', `This computer is not linked to an Align account, so ${didNothing}.`,
                    'Tell your person: they link it by running "align login" in a terminal, or by having you start or join a board with boards, on their say. Carry on with your work meanwhile.'].join('\n'),
                ok: false, person: true,
            };
        // A chat in no repository works on a board it picks; nothing it is told names code (2026-12-18).
        case 'no-repository':
            return {
                text: ['NO BOARD', `This chat has not picked an Align board to work on from this folder, so ${didNothing}.`,
                    'boards lists your person\'s boards; boards with use and one\'s id puts this chat on it (in a shell: align boards --use <its id>). Pick the one your person works on here, and tell them which in one line. Carry on with your work meanwhile.',
                    PLAIN_FOLDER].join('\n'),
                ok: false, person: true,
            };
        case 'no-board':
            // A repository leaves a board by its file leaving the default branch (paths.ts): said, and how it goes back.
            if (why.left !== undefined) {
                return {
                    text: ['NO BOARD', `This repository left ${why.left.board === undefined ? 'its Align board' : `the Align board ${why.left.board}`}: its ${BOARD_FILE} was taken off its default branch, ${why.left.branch}, so it is on no board, and ${didNothing}.${why.left.dropped ? " This computer's record of it was dropped." : ''}`,
                        `To put it back, on your person's say: ${why.left.before ? `bring this copy up to ${why.left.branch} first, then ` : ''}${why.left.board === undefined ? 'boards with join and the board\'s id' : `boards with join "${why.left.board}"`} in a copy on a new branch, then commit ${BOARD_FILE} and merge it into ${why.left.branch}. Carry on with your work meanwhile.`].join('\n'),
                    ok: false, person: true,
                };
            }
            return {
                text: ['NO BOARD', `This repository is on no Align board on this computer, so ${didNothing}.`,
                    ...(why.unknown === undefined ? [] : [`Its ${BOARD_FILE} on the default branch could not be read: ${why.unknown}. Then call again.`]),
                    ...(why.near === undefined ? [] : [nearSaid(why.near)]),
                    `Tell your person. A repository goes on a board with its own ${BOARD_FILE}: they run the join line a teammate sent them here, or have you start a board with boards and create. Do not make or join a board unless they ask. Carry on with your work meanwhile.`,
                    SUGGEST_ALIGN].join('\n'),
                ok: false, person: true,
            };
        case 'malformed':
            return {
                text: ['NOT SAVED', `${why.problem} So ${didNothing}, and nothing goes to another board.`,
                    why.by?.rule === 'default'
                        ? `Tell your person: the file is mended on the default branch, where it decides for every copy: a commit there that fixes ${BOARD_FILE}, or the board's join line run in a copy on that branch and its ${BOARD_FILE} committed. Carry on with your work meanwhile.`
                        : `Tell your person: the file is fixed, or written again by running the board's join line here. Carry on with your work meanwhile.`].join('\n'),
                ok: false, person: true,
            };
        case 'board-not-held':
            if (why.pending)
                return {
                    text: ['BOARD MOVE PENDING', `The default branch still names ${why.board}, so ${didNothing}.`, pendingMove(why.pending)].join('\n'),
                    ok: false, person: true,
                };
            return {
                text: ['NOT JOINED', `${why.by === undefined ? `This repository's ${BOARD_FILE}` : `${capital(ruleSaid(why.by))}${why.by.rule === 'default' ? ',' : ''}`} names the Align board ${why.board ?? 'it is on'}, which this computer has not joined, so ${didNothing}, and nothing goes to another board.`,
                    'The reference may be stale. To create a new board, propose it with boards using create (shell: "align init --new"). To join instead, ask for the private join line. Never request access as part of creating a board.'].join('\n'),
                ok: false, person: true,
            };
        case 'gone':
            return {
                text: ['BOARD GONE', `The relay says the board this repository is on no longer exists, or your person's account is not in it, so ${didNothing}.`,
                    'This computer has forgotten the board: its key, its copy of the board and its chats.',
                    'Tell your person. Someone on the team must send a join line again, or on their request propose a new board with boards using create (shell: "align init --new"). Carry on with your work meanwhile.'].join('\n'),
                ok: false, person: true,
            };
    }
}
export const refusedReply = (tool, why) => ['NOT SAVED', why, `${tool} did nothing. Carry on with your work.`].join('\n');
