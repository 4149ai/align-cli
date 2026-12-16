// What this computer has said once, and the newest Align the relay names (CLIENT-STATE.md, section 5:
// `~/.align/notices.json`). Three things are said once and no more: a line that a newer Align is out,
// once a day; what a repository's `.align-board` needs from a person (the file is missing, it names
// a board this computer has not joined, it looks copied from another repository), once for each
// repository and board; and Align's Slack, offered at the end of the first introduction made whole on
// this computer (`slack-offered`, intro.ts). Nothing in the file is a secret or a board's words: a version, a day, and keys
// made of a repository's git folder and a board's id, which `repos` beside it holds already.
//
// A home that cannot be written (Codex's sandboxed shell) says the line and records nothing: it may
// then be said again, which is better than never.
import { readClientSettings, isLater } from './shared/index.js';
import { MISSING, isUnwritable, readJson, writeJson } from './home.js';
import { join } from 'node:path';
import { PACKAGE, ownVersion } from './version.js';
/** How many once-only keys are kept: the oldest go first. */
const MOST_SAID = 200;
const pathOf = (home) => join(home.root, 'notices.json');
function read(home) {
    const value = readJson(pathOf(home));
    if (value === MISSING || typeof value !== 'object' || value === null)
        return { latest: null, newerSaidOn: null, said: [] };
    return {
        latest: typeof value.latest === 'string' ? value.latest : null,
        newerSaidOn: typeof value.newerSaidOn === 'string' ? value.newerSaidOn : null,
        said: Array.isArray(value.said) ? value.said.filter((each) => typeof each === 'string').slice(-MOST_SAID) : [],
    };
}
function write(home, notices) {
    try {
        writeJson(pathOf(home), notices);
    }
    catch (error) {
        if (!isUnwritable(error))
            throw error;
    }
}
/** Notes the newest version the relay's settings name, as a read handed them. Writes only when it changed. */
export function noteLatest(home, settings) {
    const { latest } = readClientSettings(settings);
    const now = read(home);
    if (latest !== now.latest)
        write(home, { ...now, latest });
}
const today = () => new Date().toISOString().slice(0, 10);
/** The line that a newer Align is out, once a day; null when this copy is the newest the relay names, or the line was said today. */
export function newerLine(home, own = ownVersion()) {
    const now = read(home);
    if (now.latest === null || !/^\d+\.\d+\.\d+$/.test(own) || !isLater(now.latest, own) || now.newerSaidOn === today())
        return null;
    write(home, { ...now, newerSaidOn: today() });
    return `A NEWER ALIGN: ${now.latest} is out, and this computer runs ${own}. Tell your person in one line, once: "npm install -g ${PACKAGE}" updates it. Carry on with your work.`;
}
/** Forgets that this key was said, so that it is said again the next time it comes up. Writes only when it was there. */
export function forgetSaid(home, key) {
    const now = read(home);
    if (now.said.includes(key))
        write(home, { ...now, said: now.said.filter((each) => each !== key) });
}
/** True the first time it is asked for this key, and never again on this computer. */
export function firstTime(home, key) {
    const now = read(home);
    if (now.said.includes(key))
        return false;
    write(home, { ...now, said: [...now.said, key].slice(-MOST_SAID) });
    return true;
}
