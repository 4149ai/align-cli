// Whose words an answer is, and where a rule's words came from: the one function every reader uses
// (TYPES.md, section 3, "Whose words"), so that an agent's words are never shown as a person's, and
// one member's rule never as another's words.
import { authorOf } from './names.js';
/** An answer typed on the site is its person's. An agent's is its own, unless it passes on its person's words. */
export const whoseAnswer = (answer) => (answer.author.agent === undefined ? 'person' : answer.voice);
/**
 * Where a rule's words came from. An answer becomes a rule only when its writer says so (DECISIONS.md,
 * 2026-12-13), so a rule points at its writer's own answer: one whose answer, held, is another's
 * reads as its writer's own say. So does one naming an answer the board holds no trace of, under a
 * question it does hold.
 */
export function cameFrom(rule, holding) {
    const own = { how: 'own', said: rule.author.agent === undefined ? 'site' : 'agent' };
    const from = rule.from;
    if (from === undefined)
        return own;
    if ('file' in from)
        return { how: 'file', file: from.file };
    if ('note' in from) {
        const note = holding.notes.get(from.note);
        if (note !== undefined)
            return { how: 'note', held: true, author: authorOf(note, holding.members), note: note.id, body: note.body };
        return { how: 'note', held: false, recorded: { note: from.note } };
    }
    const recorded = { how: 'answer', held: false, recorded: { words: from.words, question: from.question, asked: from.asked, answer: from.answer } };
    const answer = holding.answers.get(from.answer);
    if (answer !== undefined) {
        if (answer.author.member !== rule.author.member)
            return own;
        // A withdrawn answer is not held for a rule: only what the rule kept (second review of U1).
        if (answer.withdrawn)
            return recorded;
        // The question's words as its answerer made them a rule, which a rule never rewrites; never the
        // held question's, which its asker may have changed since (second review of U1).
        return { how: 'answer', held: true, words: whoseAnswer(answer), author: authorOf(answer, holding.members), question: answer.parent, asked: from.asked, answer: answer.id };
    }
    if (holding.questions.has(from.question))
        return own;
    return recorded;
}
