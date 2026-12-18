// Settings the relay hands to clients, so that some of what the client does can be tuned without
// shipping a new client (the owner, 2026-12-12). The relay reads them from one Firestore document,
// settings/clients, with the defaults below behind it, and sends them with every board read. The
// client reads them with readClientSettings, here, which is part of the client that people can read.
//
// The rule every setting keeps: the client accepts only settings it knows by name, each checked
// against the bounds written below, and falls back to its own default for anything missing, of the
// wrong kind or out of bounds. A setting can only tune how the client behaves within those bounds.
// It can never widen what leaves the machine, change who may read, or touch a key. Nothing goes
// from the client to the relay because of a setting.
//
// To add one: put it in CLIENT_SETTINGS, in the section for what it governs (or a new section),
// with its default, its bounds and a one-line comment, and read it in the client from the
// ClientSettings it is handed. Nothing else changes: the relay sends whatever is declared here, an
// older client ignores what it does not know, and an older relay leaves a newer client on its
// defaults.
//
// Release versions only drive local guidance. A minimum is optional and
// cannot be higher than the announced public version.
export const CLIENT_SETTINGS = {
    /** align wait, run by an agent that has finished while its session stays open. */
    wait: {
        /** How often it reads the board, in seconds, for the whole wait: it alone decides, so an answer starts at most this late. */
        everySeconds: { default: 120, min: 30, max: 900 },
        /** How long one wait lasts at most when nothing new arrives, in minutes; then the agent is woken to say so. */
        longestMinutes: { default: 480, min: 10, max: 720 },
    },
    /** Idle wake. */
    wake: {
        /** How often this computer reads a board for a question sent to one of its open chats. One read serves every chat on that board. Never under the listeners' own 30-second step. */
        everySeconds: { default: 30, min: 30, max: 300 },
    },
};
/** A version as the client's are numbered: three whole numbers, none with a leading zero, each at most four digits. */
const VERSION = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;
/** Whether version a is later than b. Both are versions as VERSION has them. */
export function isLater(a, b) {
    const [x, y] = [a, b].map((each) => each.split('.').map(Number));
    for (let i = 0; i < 3; i++)
        if (x[i] !== y[i])
            return x[i] > y[i];
    return false;
}
/** The version, if it is one. */
export const versionOf = (value) => (typeof value === 'string' && VERSION.test(value) ? value : null);
const declared = CLIENT_SETTINGS;
/**
 * What the client takes from what the relay sent: every declared setting, as sent where it is a whole
 * number within its bounds, otherwise the default. Anything not declared is ignored.
 */
export function readClientSettings(sent) {
    const given = (section, field) => {
        const part = typeof sent === 'object' && sent !== null ? sent[section] : undefined;
        return typeof part === 'object' && part !== null ? part[field] : undefined;
    };
    const settings = Object.fromEntries(Object.entries(declared).map(([section, fields]) => [section, Object.fromEntries(Object.entries(fields).map(([field, { default: fallback, min, max }]) => {
            const value = given(section, field);
            return [field, Number.isInteger(value) && value >= min && value <= max ? value : fallback];
        }))]));
    const latest = typeof sent === 'object' && sent !== null ? versionOf(sent.latest) : null;
    const minimum = typeof sent === 'object' && sent !== null ? versionOf(sent.minimumSupported) : null;
    const minimumSupported = latest && minimum && !isLater(minimum, latest) ? minimum : null;
    return { ...settings, latest, minimumSupported };
}
export const DEFAULT_CLIENT_SETTINGS = readClientSettings(undefined);
