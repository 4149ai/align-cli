// `align status`, and `align status --why`, which runs what the after-step hook runs, in the open, so
// that a hook that says nothing can be understood (CLIENT-STATE.md, section 7). No log file.
import { releaseStatus } from './notices.js';
import { RELAY_KINDS } from './shared/index.js';
import { hookStateFor, wakeStatus } from './adapters.js';
import { productName } from './briefing.js';
import { hereFor, homeOf, isHere } from './context.js';
import { chatOf, processStart, productProcess } from './chat.js';
import { isKnown } from './product.js';
import { runHook } from './hook-run.js';
export async function status(config, product, cwd, why) {
    const home = homeOf();
    const here = await hereFor({ home, folder: cwd, product });
    const lines = [releaseStatus(home), wakeStatus(config)];
    if (!isHere(here)) {
        const said = {
            windows: 'Align does not run on Windows yet.',
            'not-linked': 'This computer is not linked to Align. Link it with "align login".',
            'no-repository': 'This folder is in no git repository.',
            'no-board': 'This repository is on no Align board on this computer. "align init" starts one; "align join" joins one.',
            'board-not-held': "This repository's .align-board names a board this computer has not joined. Run the join line a teammate sent.",
            gone: 'The board is gone, or this account is not in it.',
        };
        lines.push(said[here.why] ?? here.why);
    }
    else {
        lines.push(`Linked, as account ${here.member}, through ${here.conn.relay}.`);
        lines.push(`This repository is on board ${here.conn.boardId}${here.repo === null ? ', and its .align-board does not say which repository of the board it is' : `, as repository ${here.repo}`}.`);
        const chat = chatOf({ home, boardId: here.conn.boardId, product });
        const source = chat.from === 'process' ? 'the file the session-start hook wrote'
            : chat.from === 'call' ? 'the call'
                : chat.from === 'ALIGN_SESSION' ? 'ALIGN_SESSION'
                    : chat.from === 'env' ? 'the agent\'s environment'
                        : 'this process, as the plain path makes one';
        lines.push(`${product.id === 'agent' ? 'No agent product Align knows runs this command' : `Run by ${productName(product.id)}`}; its chat is ${chat.chat}, found from ${source}.`);
        if (why) {
            const own = productProcess(product);
            if (own === null)
                lines.push(`Where no hook file is found, the chat falls to the plain path: ${product.id === 'agent' ? 'no agent product Align knows runs this command' : `${productName(product.id)} has no process of its own that Align can find`}.`);
            else if (processStart(own) === null)
                lines.push("This computer's ps cannot say when a process started, so the session-start hook writes no file for the product's process, and the server and shell commands fall to the plain path.");
            else if (chat.from === 'plain')
                lines.push(`${productName(product.id)}'s session-start hook has not run in this chat (its hooks are off, or not trusted yet), so there is no file for its process, and the chat is on the plain path.`);
            const cursor = here.board.store.cursor();
            lines.push(cursor === null ? 'The store holds nothing yet: the next Align call reads everything.'
                : `The store was last read ${cursor.here}, by the relay's clock ${cursor.now}.${cursor.unopened.length > 0 ? ` ${cursor.unopened.length} blob${cursor.unopened.length === 1 ? '' : 's'} held did not open or did not pass, and ${cursor.unopened.length === 1 ? 'is' : 'are'} left out.` : ''}`);
            if (product.id !== 'agent') {
                lines.push('', `What the after-step hook does for this chat, run now:`);
                const run = await runHook('after-step', product, { event: 'after-step', chat: chat.chat, source: null, model: null, reason: null, cwd, subagent: null }, { cwd, preview: true, deadline: Date.now() + product.hookBudgetMs('after-step') });
                lines.push(...run.steps.map((step) => `  ${step}`));
                if (run.output !== '')
                    lines.push('It would tell the chat:', run.output);
                const got = await here.board.entries(RELAY_KINDS);
                if (got !== null && got.leftOut > 0)
                    lines.push(`${got.leftOut} blob${got.leftOut === 1 ? '' : 's'} on the board did not open or did not pass, and ${got.leftOut === 1 ? 'is' : 'are'} left out.`);
            }
        }
    }
    if (isKnown(product.id))
        lines.push(hookStateFor(config, product.id));
    return { text: lines.join('\n'), ok: true };
}
