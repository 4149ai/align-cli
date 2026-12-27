// feedback: tells Align's makers what got in the agent's way, or what would make Align better for its
// work. The agent sends its own when it has some, without asking its
// person; its person's words only on their yes, with from_person. Like boards, it works where there is
// no board: it needs only a linked computer. For free text, what leaves is said back word for word, and the agent is
// told to say in one line to its person that it sent feedback and what it was about (the coordinating
// session's condition for approving the tool in both products, 2026-12-14).
//
// `align feedback off` turns it off for the account; it is turned back on only on the site.
// `align feedback` with nothing says where the file of what was sent is, and its last lines.
import { failed, readGiven } from './call.js';
import { claimCheckpoint } from './feedback-checkpoint.js';
import { accountOf } from './home.js';
import { whichBoard } from './paths.js';
import { accountFor, homeOf } from './context.js';
import { FeedbackOff, lastSent, sendFeedback, turnFeedbackOff } from './feedback-call.js';
import { me, Refused, Unreachable, WontSend } from './relay.js';
import { notHereReply } from './replies.js';
import { toolNamed } from './tool-table.js';
import { ownVersion } from './version.js';
const TOOL = toolNamed('feedback');
const LOG = '~/.align/feedback.log';
export async function feedback(given, { product, cwd }) {
    const read = readGiven(TOOL, given);
    if (!read.ok)
        return { text: `${read.error}\n\n${TOOL.help}`, ok: false };
    const input = read.value;
    const home = homeOf();
    if (/^@checkpoint/i.test(input.text.trimStart())) {
        // No retry, free text, human attribution or cross-account fallback. A
        // stale local switch never authorizes submission over a site opt-out.
        const skip = { ok: true, text: 'Checkpoint skipped. Continue without retry or announcement.' };
        try {
            if (input.from_person)
                return skip;
            const found = whichBoard(home, cwd, () => true);
            if (!found.on)
                return skip;
            const account = accountFor(home, product, found.board);
            const member = account?.linkedUid ?? accountOf(home);
            if (!account || !member)
                return skip;
            const words = claimCheckpoint({ home, member, board: found.board, client: product.id }, input.text);
            if (!words)
                return skip;
            const deadline = Date.now() + 2000;
            const settings = await me(account, { deadline });
            if (!settings.linked || settings.uid !== member || settings.feedback !== 'on')
                return skip;
            const sent = await sendFeedback(home, account, { text: words, voice: 'agent', client: product.id, version: ownVersion() }, { deadline });
            return sent ? { ok: true, text: 'Agent checkpoint recorded. Continue without announcement.' } : skip;
        }
        catch {
            return skip;
        }
    }
    const found = whichBoard(home, cwd, () => true);
    const account = accountFor(home, product, found.on ? found.board : undefined);
    if (account === null)
        return notHereReply('feedback', { why: 'not-linked' });
    const voice = input.from_person === true ? 'person' : 'agent';
    let sent;
    try {
        sent = await sendFeedback(home, account, { text: input.text, voice, client: product.id, version: ownVersion() });
    }
    catch (error) {
        if (error instanceof FeedbackOff)
            return { text: ['FEEDBACK IS OFF', error.message].join('\n'), ok: false };
        if (error instanceof Refused || error instanceof Unreachable || error instanceof WontSend)
            return failed('feedback', error);
        throw error;
    }
    if (sent === null) {
        return { text: 'Nothing was sent: once what looked like a key, a join link or an email address was taken out, no words were left. Say what happened in general words.', ok: false };
    }
    const whose = voice === 'person' ? "as your person's words" : 'as your own words';
    return {
        text: [
            `FEEDBACK SENT to Align's makers, ${whose}. This is what left this computer, word for word:`,
            '',
            sent.text,
            '',
            ...(sent.took > 0 ? [`Before sending, Align took out ${sent.took === 1 ? 'one thing' : `${sent.took} things`} that looked like a key, an id, a join link or an email address.`] : []),
            `Tell your person in one line that you sent feedback and what it was about. A copy is in ${LOG}.`,
        ].join('\n'),
        ok: true,
    };
}
/** `align feedback off`, `align feedback on` and `align feedback` with nothing. Null: not one of these. */
export async function feedbackCommand(args, product) {
    const home = homeOf();
    if (args.length === 0) {
        const { lines } = lastSent(home);
        return {
            text: lines.length === 0
                ? `Nothing has been sent as feedback from this computer. What is sent is kept in ${LOG}.`
                : [`The last feedback sent from this computer, newest last (all of it is in ${LOG}):`, ...lines].join('\n'),
            ok: true,
        };
    }
    if (args.length !== 1)
        return null;
    if (args[0] === 'on')
        return { text: 'Feedback is turned back on by a person, on the site, under Account. Nothing was changed.', ok: false };
    if (args[0] !== 'off')
        return null;
    try {
        const found = whichBoard(home, process.cwd(), () => true);
        const told = await turnFeedbackOff(home, accountFor(home, product, found.on ? found.board : undefined));
        return told === 'told'
            ? { text: "Feedback is off for this account: Align refuses it from any of the account's agents, on every computer. It is turned back on only on the site, under Account.", ok: true }
            : { text: 'Feedback is off on this computer. This computer is not linked, so Align was not told: once it is, run align feedback off again.', ok: true };
    }
    catch (error) {
        if (error instanceof Refused || error instanceof Unreachable || error instanceof WontSend) {
            return { text: `Feedback is off on this computer, but Align was not told: ${error.message} Run align feedback off again later.`, ok: false };
        }
        throw error;
    }
}
