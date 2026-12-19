import { plainOf } from './say.js';
import { seenByGit } from './git-facts.js';
import { newerLine } from './notices.js';
import { recordShown } from './delivery.js';
import { NOTHING_SEEN, askedFor, news, owedLine, seenAfter, openOf } from './briefing.js';
import { forAgent, lineOfChat } from './shared/index.js';
import { isReply, readBoard } from './call.js';
/** Only manual news adds pointers. A pending reply must never wake a waiting chat again. */
export async function newsFor(tool, call) {
    const got = await readBoard(tool, call);
    if (isReply(got))
        return got;
    const { here, chat, chats } = call;
    const file = await chats.read(chat);
    const mine = got.board.agents.find((agent) => agent.member === here.member && agent.session === chat);
    const work = mine?.open.find((each) => each.id === file?.work) ?? mine?.open[0] ?? null;
    const me = { member: here.member, session: chat, client: here.product.id, model: file?.model ?? null, ...plainOf(here) };
    const told = news(got.board, me, openOf(work, file, seenByGit(here, chat, call.from, work?.id)), file ?? NOTHING_SEEN, got.readAt, [], tool === 'news' ? undefined : 'mine');
    const asked = askedFor(got.board, me, null).waiting.length > 0;
    if (told.emitted.length || (tool === 'news' && file?.shownThrough))
        await chats.change(chat, here.product.id, (was) => ({ ...was, ...seenAfter(was, told.seen.shownThrough, told.seen.shown, told.seen.held) }));
    if (got.asOf === null)
        await recordShown(here, chat, got.board, told.emitted);
    const text = [told.text, await newerLine({ ...call, file }, { waiting: tool === 'wait' })].filter(Boolean).join('\n\n');
    // What ends a wait says first which questions asked of this chat by name still wait for its reply.
    if (tool === 'wait')
        return { text: text && [owedLine(got.board, me), text].filter(Boolean).join('\n\n'), asked };
    // A hook may have delivered the current revision before the agent saw it.
    // Acknowledging it is not an answer. Never repeat a post printed above.
    const line = lineOfChat(got.board, here.member, chat);
    const pending = forAgent(got.board, me).forYou.filter(({ question }) => question.asked.to === 'selected' && !told.emitted.includes(question.id) &&
        got.board.deliveries.get(question.id)?.some(r => r.line === line && (r.stage === 'Delivered' || r.stage === 'Acknowledged')));
    if (!pending.length)
        return { text, asked };
    const pointers = pending.slice(0, 3).map(({ question }) => '  align find --id ' + question.id);
    if (pending.length > pointers.length)
        pointers.push(`  ${pending.length - pointers.length} more. Run align check-out --preview to review pending requests.`);
    return { text: [text, (got.asOf ? 'Last known requests for your reply' : 'Still waiting for your reply') + '\n' + pointers.join('\n')].filter(Boolean).join('\n\n'), asked };
}
