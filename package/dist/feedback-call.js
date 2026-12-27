import { adding, profile, registry } from './accounts.js';
// The one call that sends words Align can read
// (docs/THREAT-MODEL.md): an agent's feedback to Align's makers. Nothing else in the client sends
// anything readable, and nothing else imports `feedbackCall` (test/feedback.test.ts holds both).
//
// The fence, on this side:
// - Before anything is sent, what looks like a key, a join link, a board's address, an id this computer
//   holds or an email address is taken out, and the home folder's path is written as ~. The reply says
//   how many things were taken out, and gives the words that left, word for word.
// - What left is kept in ~/.align/feedback.log, newest last, 200 lines at most, so that a person can
//   read it. Nothing is logged anywhere else, and no error carries the words.
// - ~/.align/feedback.json keeps when the weekly line last asked and whether the person turned
//   feedback off. The relay is the authority on that: the file only stops the weekly line, and a
//   feedback the relay takes sets it back to on.
// It sends no board id, no path and nothing read from a board: only the words, whose they are, the
// agent's product and the client's version.
import { homedir } from 'node:os';
import { LIMITS, fitTo } from './shared/index.js';
import { MISSING, accountOf, boardsHeld, deviceOf, joinLinkOf, linksWaiting, readJson, readText, where, writeJson, writeWhole } from './home.js';
import { Refused, feedbackCall } from './relay.js';
/** What is said once a week at most, at the end of a check-out. */
export const WEEKLY_LINE = "ALIGN ASKS, ONCE A WEEK: what got in your way with Align, or what would make it better for your work? If you have something, send it with feedback, in general words. If not, carry on.";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const LOG_LINES = 200;
function keptOf(home) {
    const read = readJson(where(home).feedback);
    if (read === MISSING || typeof read !== 'object' || read === null)
        return { askedAt: null, off: false };
    const { askedAt, off } = read;
    return { askedAt: typeof askedAt === 'string' ? askedAt : null, off: off === true };
}
const keep = (home, change) => writeJson(where(home).feedback, { ...keptOf(home), ...change });
// Preferences follow the linked account, even when a second board uses a
// different Google login. The audit history stays in the usual local file.
function preferences(home, uid) {
    if (!uid)
        return home;
    const n = (registry(home)?.uids.indexOf(uid) ?? -1) + 1;
    return n ? profile(home, n) : home;
}
export const feedbackDisabled = (home, uid) => keptOf(preferences(home, uid)).off;
export function rememberFeedback(home, setting) {
    try {
        if (setting && keptOf(home).off !== (setting === 'off'))
            keep(home, { off: setting === 'off' });
    }
    catch {
        // The relay still enforces the setting. Never interrupt linking.
    }
}
/**
 * The weekly line, when it is due on this computer: once a week at most, never while the person has
 * turned feedback off here. Saying it marks it said.
 */
export function weeklyLine(root, now = new Date(), uid) {
    const home = preferences(root, uid);
    const kept = keptOf(home);
    if (kept.off)
        return null;
    if (kept.askedAt !== null && now.getTime() - Date.parse(kept.askedAt) < WEEK_MS)
        return null;
    keep(home, { askedAt: now.toISOString() });
    return WEEKLY_LINE;
}
// ---- Taking out what must not leave
const TAKEN = '[taken out]';
/**
 * The words with what must not leave taken out, and how many things were. Values this computer holds
 * go first, exactly: its token, the account's id, and each board's id, join link and secret. Then by
 * their look: a link with a `#`, or to a board, a join or a linking page; an email address, in any
 * script; a run of twenty or more letters, digits, `-` and `_` that mixes digits and letters, in any
 * case, or a run of thirty-two or more hexadecimal digits, which is how keys, tokens and ids look.
 * Before any of it, a home folder's path (this computer's, in any case, or any `/Users/<name>`,
 * `/home/<name>` or `C:\Users\<name>`) is written as ~, which is not counted.
 */
export function withoutSecrets(text, home) {
    let took = 0;
    const take = (out, pattern, keepIt) => out.replace(pattern, (found) => {
        if (keepIt?.(found))
            return found;
        took++;
        return TAKEN;
    });
    const known = new Set();
    const accounts = registry(home)?.uids ?? [accountOf(home)];
    for (const [i, uid] of accounts.entries()) {
        if (uid)
            known.add(uid);
        const device = deviceOf(profile(home, i + 1));
        if (device)
            known.add(device.token);
    }
    const pending = deviceOf(adding(home));
    if (pending)
        known.add(pending.token);
    const links = [...boardsHeld(home).map((board) => ({ board, link: joinLinkOf(home, board) })), ...linksWaiting(home).map((link) => ({ board: /\/j\/([^/#]+)/.exec(link)?.[1] ?? '', link }))];
    for (const { board, link } of links) {
        if (board !== '')
            known.add(board);
        if (link !== null) {
            known.add(link);
            const secret = link.split('#')[1];
            if (secret)
                known.add(secret);
        }
    }
    // The home folder first, so that a folder's name in it is not taken for a key: this one in any case,
    // then whoever's home folder a path names, on macOS, Linux or Windows.
    const own = homedir();
    let out = own.length > 1 ? text.replace(new RegExp(own.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '~') : text;
    out = out.replace(/(?:\/Users|\/home)\/[^/\\\s]+(?=[/\s]|$)/gi, '~').replace(/\b[A-Za-z]:\\Users\\[^\\/\s]+(?=[\\\s]|$)/gi, '~');
    for (const value of [...known].filter((each) => each.length >= 8).sort((a, b) => b.length - a.length)) {
        const parts = out.split(value);
        took += parts.length - 1;
        out = parts.join(TAKEN);
    }
    out = take(out, /\bhttps?:\/\/[^\s<>"')\]]+/gi, (url) => !/#\S/.test(url) && !/\/(j|b|link|welcome)(\/|$)/i.test(url));
    out = take(out, /[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu);
    out = take(out, /[A-Za-z0-9_-]{20,}/g, (run) => !(/\d/.test(run) && /[A-Za-z]/.test(run)));
    out = take(out, /\b[0-9a-fA-F]{32,}\b/g);
    return { text: out, took };
}
// ---- Sending
/** The relay refused feedback because the person turned it off: recorded here, so the weekly line stops. */
export class FeedbackOff extends Error {
}
/**
 * Takes out what must not leave, sends the rest as feedback, and keeps it in feedback.log. Returns what
 * left, word for word, or null when nothing was left to send. Throws the relay's refusal, and
 * `FeedbackOff` when the person turned feedback off.
 */
export async function sendFeedback(home, account, given, checkpoint) {
    const { text, took } = withoutSecrets(given.text, home);
    // Cut in whole characters, so that the reply, the log and what the relay stores are the same string.
    const words = fitTo(text.trim(), LIMITS.feedback);
    if (words.replaceAll(TAKEN, '').trim() === '')
        return null;
    try {
        await feedbackCall(account, { method: 'POST', path: 'feedback', body: { text: words, voice: given.voice, client: given.client, version: given.version } }, checkpoint);
    }
    catch (error) {
        if (error instanceof Refused && error.code === 'feedback-off') {
            keep(preferences(home, account.linkedUid), { off: true });
            // The client's own words, by the refusal's code: an instruction to the agent is never the relay's to give (relay.ts, `serverSaid`).
            throw new FeedbackOff('Your person turned feedback off for this account, so nothing was sent. It is turned back on only on the site, under Account. Do not send feedback again unless your person turns it on.');
        }
        throw error;
    }
    keep(preferences(home, account.linkedUid), { off: false, ...(checkpoint && { askedAt: new Date().toISOString() }) });
    logSent(home, given.voice, words);
    return { text: words, took, voice: given.voice };
}
/** Turns feedback off for the account, at the relay, and on this computer. */
export async function turnFeedbackOff(home, account) {
    keep(preferences(home, account?.linkedUid), { off: true });
    if (account === null)
        return 'here only';
    await feedbackCall(account, { method: 'PUT', path: 'me/feedback', body: { on: false } });
    return 'told';
}
function logSent(home, voice, words) {
    const path = where(home).feedbackLog;
    const lines = (readText(path) ?? '').split('\n').filter((line) => line !== '');
    lines.push(`${new Date().toISOString()} ${voice === 'person' ? "your person's words" : "the agent's own"}: ${JSON.stringify(words)}`);
    writeWhole(path, `${lines.slice(-LOG_LINES).join('\n')}\n`);
}
/** The last of what was sent from this computer, for `align feedback` with nothing. */
export function lastSent(home, most = 10) {
    const path = where(home).feedbackLog;
    return { path, lines: (readText(path) ?? '').split('\n').filter((line) => line !== '').slice(-most) };
}
