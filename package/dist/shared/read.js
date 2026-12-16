// What a reader does with what it decrypted: checks it, and holds it to what the relay says of the
// blob (TYPES.md, sections 3 and 5). Nothing sorts, compares or shows an entry before this.
import { validateEntry } from './validate.js';
/**
 * The entry as every reader holds it, with the relay's times, or why it is left out. Left out: an
 * entry that does not validate, is not of its blob's kind, has another id, names another account as
 * its author, names no agent (typed on the site) where the relay says a linked computer wrote it, or names an agent where
 * the relay says a browser wrote it. So an agent cannot write what reads as a person's on the site,
 * and nothing typed on the site can pass as an agent's.
 */
export function read(value, blob) {
    const checked = validateEntry(blob.kind, value);
    if (!checked.ok)
        return checked;
    const entry = checked.value;
    if (entry.id !== blob.id)
        return { ok: false, error: 'id does not match the blob id' };
    if (entry.author.member !== blob.writerUid)
        return { ok: false, error: 'its author is not the account that wrote it' };
    if (entry.author.agent === undefined && blob.via !== 'browser')
        return { ok: false, error: 'it names no agent, so was typed on the site, and a linked computer wrote it' };
    if (entry.author.agent !== undefined && blob.via !== 'device')
        return { ok: false, error: 'it names an agent, and a browser wrote it' };
    return { ok: true, value: { ...entry, at: blob.createdAt, changed: blob.updatedAt } };
}
