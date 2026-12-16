// The two things Align can read, on purpose (push U10; CHANGES.md, rows ae and as; docs/THREAT-MODEL.md):
// feedback an agent sends to Align's makers, and the email addresses a person asks to have invited to
// Align's Slack. Neither belongs to a board or carries anything of one. What a client may send for each,
// and what the relay stores, is checked here, field by field, and nothing else is let through: an
// unknown field is refused, never stored.
import { agentName, uid } from './accounts.js';
import { bool, checkObject, list, oneOf, required, text } from './check.js';
import { LIMITS } from './limits.js';
/** Some words: at most 1,000 characters, and not only spaces. */
const feedbackText = (value) => text(LIMITS.feedback)(value) ?? (value.trim() === '' ? 'must not be empty' : null);
const version = (value) => text(LIMITS.clientVersion)(value) ?? (/^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(value) ? null : 'must be a version, as 0.3.0');
export function validateFeedbackBody(value) {
    return checkObject({ text: required(feedbackText), voice: required(oneOf('person', 'agent')), client: required(agentName), version: required(version) }, value, 'refuse');
}
export function validateFeedbackSwitchBody(value) {
    return checkObject({ on: required(bool) }, value, 'refuse');
}
const time = (value) => {
    const toMillis = value?.toMillis;
    return typeof toMillis === 'function' && Number.isFinite(toMillis.call(value)) ? null : 'must be a stored time';
};
export function validateFeedbackDoc(value) {
    return checkObject({
        uid: required(uid), at: required(time), client: required(agentName), version: required(version),
        voice: required(oneOf('person', 'agent')), text: required(feedbackText), expiresAt: required(time),
    }, value, 'refuse');
}
export function validateDayCountDoc(value) {
    return checkObject({
        day: required((each) => (typeof each === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(each) ? null : 'must be a day, as 2026-12-14')),
        count: required((each) => (Number.isSafeInteger(each) && each >= 0 ? null : 'must be a whole number, 0 or more')),
    }, value, 'refuse');
}
// ---- The Slack ask
/**
 * Whether this is an email address, as a person types one: a local part of the characters the
 * standard allows outside quotes, an @, and a domain of two labels or more ending in letters (or an
 * encoded international name). Quoted local parts, addresses at an IP and unencoded international
 * names are not taken: a person who has one is told it is not an address, and can write it another way.
 */
export function isEmail(value) {
    if (value.length > LIMITS.email)
        return false;
    const at = value.lastIndexOf('@');
    if (at < 1 || at > 64)
        return false;
    const local = value.slice(0, at);
    const domain = value.slice(at + 1);
    if (!/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..'))
        return false;
    const labels = domain.split('.');
    if (labels.length < 2)
        return false;
    const label = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
    return labels.every((each) => label.test(each)) && /^(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{1,59})$/.test(labels.at(-1));
}
/**
 * The addresses in what a person typed: separated by commas, semicolons, spaces or new lines, each
 * trimmed, empty ones dropped. The site splits the box with this and sends the list.
 */
export const emailsIn = (typed) => typed.split(/[\s,;]+/).filter((each) => each !== '');
/** Two addresses are the same address when they are the same without regard to case. */
export const sameEmail = (a, b) => a.toLowerCase() === b.toLowerCase();
/**
 * The ask, checked. `wrong` is the first address that is not one, so that the person can be told which:
 * the relay then stores nothing of the ask. Each address is trimmed, and one given twice is kept once.
 */
export function checkSlackAsk(value) {
    // The list's length is checked first, before any address is read, so that a long one costs nothing.
    const listed = value !== null && typeof value === 'object' ? value.emails : undefined;
    if (Array.isArray(listed) && listed.length > LIMITS.slackEmailsGiven)
        return { ok: false, error: `emails must hold at most ${LIMITS.slackEmails} addresses` };
    const shaped = checkObject({ emails: required(list((each) => (typeof each === 'string' ? null : 'must be text'), LIMITS.slackEmailsGiven)) }, value, 'refuse');
    if (!shaped.ok)
        return shaped;
    const emails = [];
    const seen = new Set();
    for (const given of shaped.value.emails.map((each) => each.trim()).filter((each) => each !== '')) {
        if (!isEmail(given))
            return { ok: false, error: 'is not an email address', wrong: given.slice(0, LIMITS.email) };
        if (seen.has(given.toLowerCase()))
            continue;
        seen.add(given.toLowerCase());
        emails.push(given);
        if (emails.length > LIMITS.slackEmails)
            return { ok: false, error: `emails must hold at most ${LIMITS.slackEmails} addresses` };
    }
    if (emails.length === 0)
        return { ok: false, error: 'emails must hold at least one email address' };
    return { ok: true, value: { emails } };
}
export function validateSlackAskDoc(value) {
    return checkObject({
        uid: required(uid),
        at: required(time),
        emails: required((each) => list((one) => (typeof one === 'string' && isEmail(one) ? null : 'must be an email address'), LIMITS.slackEmails)(each)
            ?? (each.length === 0 ? 'must not be empty' : null)),
        expiresAt: required(time),
    }, value, 'refuse');
}
