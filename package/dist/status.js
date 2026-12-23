// `align status`, and `align status --why`, which runs what the after-step hook runs, in the open, so
// that a hook that says nothing can be understood. No log file.
import { releaseStatus } from './notices.js';
import { RELAY_KINDS } from './shared/index.js';
import { hookStateFor, wakeStatus } from './adapters.js';
import { productName } from './briefing.js';
import { hereFor, homeOf, isHere } from './context.js';
import { boardChoice, chatOf, choiceSaid, pickingChat, productProcess } from './chat.js';
import { processStart } from './process-start.js';
import { isKnown } from './product.js';
import { runHook } from './hook-run.js';
import { notHereReply, notLinkedYet } from './replies.js';
import { LEAST_GIT, gitTooOld, ruleSaid } from './paths.js';
import { repositoriesOf } from './resources/index.js';
import { damagedSaid } from './check-in.js';
import { boardOf, quoted } from './shared/index.js';
export async function status(config, product, cwd, why) {
    const home = homeOf();
    // The chat's own board, where it is in no repository: read, not renewed, by looking.
    const choice = boardChoice(home, product, pickingChat(home, product));
    const here = await hereFor({ home, folder: cwd, product, chosen: choice?.board ?? null });
    const lines = [releaseStatus(home), wakeStatus(config)];
    const oldGit = gitTooOld();
    if (oldGit !== null)
        lines.push(`git ${oldGit} is older than ${LEAST_GIT}, the least Align reads a repository with: some answers about this repository may be "cannot tell". Update git.`);
    if (!isHere(here)) {
        // In the words a call gives (replies.ts), so that status never says less than the call would.
        const said = notHereReply('align status', here);
        lines.push((await notLinkedYet(said, 'align status', home, cwd, product.id)).text);
    }
    else {
        lines.push(`Linked, as account ${here.member}, through ${here.conn.relay}.`);
        const got = await here.board.entries(['board']);
        const board = got === null ? null : boardOf(got.entries, [], new Date().toISOString());
        const name = board?.name == null ? `the board ${here.conn.boardId}` : `the board ${quoted(board.name)}, id ${here.conn.boardId}`;
        const repository = here.repo === null || board === null ? null : repositoriesOf(board).find((each) => each.id === here.repo);
        lines.push(here.by.rule === 'pick'
            ? choiceSaid(choice ?? { board: here.conn.boardId, until: here.by.until, how: here.by.how, open: here.by.open }, board?.name ?? null)
            : (board === null ? null : damagedSaid(here, board, 'shell'))
                ?? `This repository${repository === null || repository === undefined ? '' : `, ${quoted(repository.title)},`} is on ${name}${here.repo === null ? `, and nothing says which repository of the board it is` : `, as repository ${here.repo}`}, by ${ruleSaid(here.by)}.`);
        const chat = chatOf({ home, product });
        const source = chat.from === 'process' ? (chat.byCall === true ? 'the note its first Align call that named it left; its session-start hook has not run' : 'the note the session-start hook left')
            : chat.from === 'call' ? 'the call'
                : chat.from === 'ALIGN_SESSION' ? 'ALIGN_SESSION'
                    : chat.from === 'env' ? 'the agent\'s environment'
                        : null;
        // The plain path: no hook file, so the chat is told by its process alone, until a named chat takes it over (chat.ts).
        lines.push(chat.from === 'shared'
            ? `Run by ${productName(product.id)}, whose one process two chats share, and this command names neither: in this shell Align reads as neither (find, map, check-out --preview) and writes nothing. Use the align tools in the chat.`
            : `${product.id === 'agent' ? 'No agent product Align knows runs this command' : `Run by ${productName(product.id)}`}; its chat is ${chat.chat}, ${source === null
                ? 'recognised by its process only: its calls are filed by the process until the chat is named, and the first chat named in that process takes them over'
                : `found from ${source}`}.`);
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
