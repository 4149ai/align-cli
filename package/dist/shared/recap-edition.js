import { decryptText, encryptText, newId } from './crypto.js';
import { composeRecap } from './recap-report.js';
import { weeklyRecap } from './recap.js';
export const RECAP_CHARS = 750_000;
export const RECAP_WEEK = 7 * 86_400_000;
export const recapDay = (end) => new Date(end - 1).toISOString().slice(0, 10);
// Bound the saved document even on a very busy board. Count every result
// before shortening the examples. Keep the same totals and chart series.
function reportText(report) {
    const full = JSON.stringify(report);
    const fits = (text) => new TextEncoder().encode(text).byteLength <= RECAP_CHARS * 0.75 - 32;
    if (fits(full))
        return full;
    const compact = { ...report, abridged: true };
    for (const count of [50, 10, 1, 0]) {
        compact.groups = count ? report.groups.map(g => ({ ...g, rows: g.rows.slice(0, count) })) : [];
        compact.evidence = report.evidence.slice(0, count * 4);
        if (!count)
            compact.spotlight = undefined;
        const text = JSON.stringify(compact);
        if (fits(text))
            return text;
    }
    throw new Error('Recap summary exceeds document limit');
}
export async function sealRecap(key, boardId, report) {
    const blobId = newId();
    const ciphertext = await encryptText(key, { boardId, blobId, kind: 'board' }, reportText(report), RECAP_CHARS);
    return { blobId, ciphertext };
}
export async function openRecap(key, boardId, day, sealed) {
    const text = await decryptText(key, { boardId, blobId: sealed.blobId, kind: 'board' }, sealed.ciphertext);
    const report = JSON.parse(text);
    if (report.version !== 1 || report.day !== day || report.revision !== 1 || report.id !== day + '/r1')
        throw new Error('Unsupported recap or wrong week');
    return report;
}
// A client with missing records must leave the slot open for another member.
export function formEdition(_boardId, entries, members, now, retentionDays, end) {
    const week = weeklyRecap(entries, members, now, { retentionDays, unreadable: 0 }, end - RECAP_WEEK);
    return week.summary.coverage === 'retained-only' ? composeRecap(week, members, now, 1) : null;
}
