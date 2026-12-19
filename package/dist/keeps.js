// An agent's note has its own lifetime, independent of any standing rule.
// Later copies in the same words do not restart the clock.
import { cutTo, oneLine, quoted } from './shared/index.js';
export const KEEPS_FADE_DAYS = 14;
/** What makes two "must survive" lines one: the same words, as the briefing merges them (runs of white space as one). */
export const keepWords = (body) => body.replace(/\s+/g, ' ').trim();
const keepFirsts = new WeakMap();
/**
 * When a line in each set of words was first left: the earliest, over its copies on the board, of each
 * copy's time and the `since` it carries, never later than the copy itself.
 */
export function keepsFirstLeft(board) {
    const known = keepFirsts.get(board);
    if (known !== undefined)
        return known;
    const first = new Map();
    for (const note of board.notes) {
        if (note.intent !== true)
            continue;
        const words = keepWords(note.body);
        const at = Math.min(Date.parse(note.at), note.since === undefined ? Infinity : Date.parse(note.since) || Infinity);
        first.set(words, Math.min(first.get(words) ?? Infinity, at));
    }
    keepFirsts.set(board, first);
    return first;
}
const keepStates = new WeakMap();
export function keepsByWords(board) {
    const known = keepStates.get(board);
    if (known !== undefined)
        return known;
    const out = new Map();
    for (const [words, since] of keepsFirstLeft(board)) {
        const until = since + KEEPS_FADE_DAYS * 86_400_000;
        out.set(words, Date.parse(board.now) < until ? { state: 'live', since, until } : { state: 'faded' });
    }
    keepStates.set(board, out);
    return out;
}
export function keptSaid(keep, paths, states, now) {
    const what = (known, them) => {
        const state = known ?? { state: 'live', since: now, until: now + KEEPS_FADE_DAYS * 86_400_000 };
        if (state.state === 'faded')
            return `these words were first left over ${KEEPS_FADE_DAYS} days ago, so agents are not shown ${them}`;
        const days = Math.min(KEEPS_FADE_DAYS, Math.ceil((state.until - now) / 86_400_000));
        return `agents there are told to keep ${them} for ${days === 1 ? 'one more day' : `${days} days`}`;
    };
    const each = keep.map((line) => states.get(keepWords(line)));
    const head = `Saved ${keep.length === 1 ? 'one line' : `${keep.length} lines`} that must survive, on ${paths.join(', ')}`;
    const said = each.map((state) => what(state, 'it'));
    if (said.every((one) => one === said[0]))
        return [`${head}: ${keep.length === 1 ? said[0] : what(each[0], 'them')}.`];
    return [`${head}:`, ...keep.map((line, i) => `  ${quoted(cutTo(oneLine(line), 40))}: ${said[i]}.`)];
}
/** Where one "must survive" note stands, by its id; undefined for any other entry. */
export function keepState(board, id) {
    const note = board.notes.find((each) => each.id === id);
    return note?.intent === true ? keepsByWords(board).get(keepWords(note.body)) : undefined;
}
/** Whether a "must survive" note is still shown in briefings: until the first copy fades. */
export const liveKeep = (board, id) => keepState(board, id)?.state === 'live';
