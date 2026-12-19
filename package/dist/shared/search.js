// Searching a board, in memory. `find` finds
// what holds every word asked for, as written or inside a longer word, case aside; words such as
// "the" and "how" are left out of what is asked, so that a question in plain words still finds.
// "Asked before" is asked-before.ts.
//
// One pass over what the board holds, words split once each: fast on thousands of entries, and
// nothing of it is written anywhere.
import {} from './board.js';
import { placesOf, touchesMeet } from './kinds/index.js';
/** Words too common to tell one question from another. */
const COMMON = new Set([
    'a', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'by', 'can', 'could', 'do', 'does', 'for', 'from', 'has', 'have', 'how', 'i', 'if', 'in',
    'into', 'is', 'it', 'its', 'of', 'on', 'or', 'our', 'should', 'so', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these',
    'this', 'to', 'up', 'us', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'will', 'with', 'would', 'you', 'your',
]);
/** The words of a text that say something: lower case, one Unicode form, letters and digits, common words out, each once. */
export function wordsOf(text) {
    const out = new Set();
    for (const word of text.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u))
        if (word.length > 1 && !COMMON.has(word))
            out.add(word);
    return [...out];
}
/** Whether every word asked for is in the text, as written or inside a longer word, case aside. */
function hasEvery(text, words) {
    const lower = text.normalize('NFC').toLowerCase();
    return words.every((word) => lower.includes(word));
}
/** The words of a question that `find` and "asked before" read: what it asks, what its asker went with, and its answers. */
const questionText = (each) => [each.question.body, each.question.details ?? '', ...(each.question.conflict ? [each.question.conflict.first, each.question.conflict.second].flatMap(side => [side.source, side.claim]) : []), each.question.goingWith ?? '', ...each.answers.flatMap((answer) => [answer.body, answer.details ?? ''])].join('\n');
// ---- find
export const KINDS = ['questions', 'notices', 'rules', 'resources', 'notes', 'places', 'work'];
/** What is searched in each thing: its words, and for a place its folders too. */
function textOf(hit) {
    switch (hit.kind) {
        case 'notices': return [hit.notice.body, hit.notice.details ?? '', ...(hit.notice.references ?? [])].join('\n');
        case 'questions': {
            const { question, answers, acceptances } = hit.question;
            return [questionText(hit.question), ...[question, ...answers, ...acceptances].flatMap(post => post.references ?? [])].join('\n');
        }
        case 'rules': return hit.rule.body;
        case 'resources': return `${hit.resource.title}\n${hit.resource.kind}\n${hit.resource.address ?? ''}`;
        case 'notes': return hit.note.body;
        case 'places': return `${hit.place.name}\n${hit.place.about}\n${hit.place.parts.join('\n')}`;
        case 'work': {
            const { work } = hit;
            const facts = work.where.flatMap((each) => each.repository === undefined ? [] : [each.repository.branch, each.repository.readySha, each.repository.pr]);
            return [work.intent, 'summary' in work ? work.summary : '', 'details' in work ? work.details : '', ...facts].join('\n');
        }
    }
}
/**
 * Whether a thing is about where `on` says: where it was said or done meets it, or a place's parts,
 * or it is a resource `on` touches. Made once, then asked of each thing.
 */
function aboutWhere(board, on) {
    const meets = (where) => where !== undefined && touchesMeet(board, on, where.map((each) => ({ ...each, parts: each.parts.filter((part) => !part.startsWith('!')) }))).length > 0;
    const touched = new Set(placesOf(on, board).filter((id) => id !== null));
    const resources = new Set(on.map((each) => each.resource));
    return (hit) => {
        switch (hit.kind) {
            case 'notices': return meets(hit.notice.where);
            case 'questions': return meets(hit.question.question.where);
            case 'notes': return meets(hit.note.where);
            case 'work': return meets(hit.work.where);
            case 'places': return touched.has(hit.place.id);
            case 'resources': return resources.has(hit.resource.id);
            case 'rules': return false;
        }
    };
}
/** Everything on the board `find` can give, of one kind or of all. */
function everything(board, kind) {
    const out = [];
    const wants = (each) => kind === undefined || kind === each;
    if (wants('notices'))
        for (const notice of board.notices)
            out.push({ kind: 'notices', notice, id: notice.id, changed: notice.changed });
    if (wants('questions'))
        for (const question of board.questions)
            if (question.status !== 'withdrawn')
                out.push({ kind: 'questions', id: question.question.id, changed: question.question.changed, question });
    if (wants('rules'))
        for (const rule of board.rules)
            out.push({ kind: 'rules', id: rule.id, changed: rule.edited?.at ?? rule.changed, rule });
    if (wants('resources'))
        for (const resource of board.resources)
            out.push({ kind: 'resources', id: resource.id, changed: resource.edited?.at ?? resource.changed, resource });
    if (wants('notes'))
        for (const note of board.notes)
            out.push({ kind: 'notes', id: note.id, changed: note.changed, note });
    if (wants('places'))
        for (const place of board.places)
            out.push({ kind: 'places', id: place.id, changed: place.edited?.at ?? place.changed, place });
    if (wants('work'))
        for (const agent of board.agents)
            for (const work of agent.work)
                out.push({ kind: 'work', id: work.id, changed: work.changed, work, agent });
    return out;
}
/**
 * What `find` finds: of one kind or of all; about where `on` says, where given; holding
 * every word asked for, where given. Newest first. Rules stay in their number's order.
 */
export function search(board, { words, kind, on }) {
    // Words that are all common ("how is it") are searched for as they are.
    const asked = words === undefined ? [] : wordsOf(words).length > 0 ? wordsOf(words) : words.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '');
    const about = on === undefined ? null : aboutWhere(board, on);
    const hits = everything(board, kind).filter((hit) => (about === null || about(hit)) && (asked.length === 0 || hasEvery(textOf(hit), asked)));
    return kind === 'rules' ? hits : hits.sort((a, b) => (b.changed < a.changed ? -1 : b.changed > a.changed ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
