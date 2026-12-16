// What a call replies when it could not do its work. Each is written for an agent to act on: what
// happened, what to tell its person, and what to do next.
import { SUGGEST_ALIGN } from './agent-settings.js';
import { BOARD_FILE } from './paths.js';
export function notHereReply(tool, why) {
    switch (why.why) {
        case 'windows':
            return { text: `Align does not run on Windows yet, so ${tool} did nothing. Use it from macOS or Linux, or from WSL. Carry on with your work.`, ok: false, person: true };
        case 'not-linked':
            return {
                text: ['NOT LINKED', `This computer is not linked to an Align account, so ${tool} did nothing.`,
                    'Tell your person: they link it by running "align login" in a terminal, or by having you start or join a board with boards, on their say. Carry on with your work meanwhile.'].join('\n'),
                ok: false, person: true,
            };
        case 'no-repository':
            return { text: `This folder is in no git repository, so ${tool} did nothing: Align works in repositories. Carry on with your work.`, ok: false };
        case 'no-board':
            return {
                text: ['NO BOARD', `This repository is on no Align board on this computer, so ${tool} did nothing.`,
                    'Tell your person. They either run the join line a teammate sent them, or have you start a board for this repository with boards and create. Do not make or join a board unless they ask. Carry on with your work meanwhile.',
                    SUGGEST_ALIGN].join('\n'),
                ok: false, person: true,
            };
        case 'board-not-held':
            return {
                text: ['NOT JOINED', `This repository's ${BOARD_FILE} names an Align board this computer has not joined, so ${tool} did nothing.`,
                    'Tell your person. They ask a teammate for the join line and run it here. Do not run "align init": the board already exists. Carry on with your work meanwhile.'].join('\n'),
                ok: false, person: true,
            };
        case 'gone':
            return {
                text: ['BOARD GONE', `The relay says the board this repository is on no longer exists, or your person's account is not in it, so ${tool} did nothing.`,
                    'This computer has forgotten the board: its key, its copy of the board and its chats.',
                    'Tell your person. Someone on the team must send a join line again, or they can run "align init" to start a new board. Carry on with your work meanwhile.'].join('\n'),
                ok: false, person: true,
            };
    }
}
export const unreachableReply = (tool) => ['ALIGN COULD NOT BE REACHED', `${tool} was NOT SAVED, so teammates do not see it. Carry on with your work, and call ${tool} again later.`].join('\n');
export const refusedReply = (tool, why) => ['NOT SAVED', why, `${tool} did nothing. Carry on with your work.`].join('\n');
