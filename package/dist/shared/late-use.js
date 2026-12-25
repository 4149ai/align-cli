import { finishedAt, keyOf } from './delivery.js';
import { lineOf } from './views.js';
/** Only the actual work that asked can own the result. Never infer it from
 * nearby paths, timing or the newest check-in on the same chat. */
export function originalCheckout(board, thread) {
    const q = thread.question;
    if (!q.work || thread.status === 'withdrawn')
        return null;
    const id = board.workRedirects.get(q.work) ?? q.work;
    for (const agent of board.agents) {
        if (agent.member !== q.author.member || agent.line !== lineOf(board, keyOf(q)))
            continue;
        const work = agent.work.find(w => w.id === id);
        if (work?.state === 'finished' && work.checkedOut && !work.joinedInto &&
            work.at <= q.at && q.at <= work.changed)
            return work;
    }
    return null;
}
/** Re-evaluate on every read, so a withdrawn or overruled reply loses credit.
 * The group's key is the checkout, independent of how many agents helped. */
export function lateUses(board) {
    const byWork = new Map();
    for (const thread of board.questions) {
        const a = thread.accepted;
        if (!a?.work || !a.did || !a.answer || thread.status !== 'settled' || thread.answerId !== a.answer ||
            !thread.current || thread.current.at > a.at)
            continue;
        const work = originalCheckout(board, thread);
        if (!work || work.id !== a.work || a.at < finishedAt(work) || work.used?.includes(a.answer))
            continue;
        const uses = byWork.get(work.id) ?? [];
        uses.push({ question: thread.question.id, answer: a.answer, at: a.at, did: a.did, changedCourse: a.changedCourse });
        byWork.set(work.id, uses);
    }
    return byWork;
}
