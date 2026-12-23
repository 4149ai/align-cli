// Release hints arrive on existing board reads. Each local chat records its
// own receipt. Repository reminders and the Slack invitation remain per home.
import { readClientSettings, isLater, versionOf } from './shared/index.js';
import { automatic, candidate, failed, globalInstall, startupWarning, takeSuccess } from './automatic.js';
import { DEFAULT_RELAY, Busy, MISSING, isUnwritable, readJson, withLock } from './home.js';
import { join } from 'node:path';
import { ownVersion } from './version.js';
import { TOOL_TIP } from './products/words.js';
const MOST_SAID = 200;
const pathOf = (home) => join(home.root, 'notices.json');
function read(home) {
    const value = readJson(pathOf(home));
    const { latest, minimumSupported } = readClientSettings(value);
    const said = value !== MISSING && typeof value === 'object' && value !== null ? value.said : null;
    return {
        latest, minimumSupported, official: typeof value === 'object' ? versionOf(value?.official) : null,
        said: Array.isArray(said) ? said.filter((each) => typeof each === 'string').slice(-MOST_SAID) : [],
    };
}
/**
 * Reads the file, changes it and writes it under its lock, so that two processes never write over
 * each other's change. These are hints: when the lock stays held or the home cannot be written,
 * nothing is written and `otherwise` is the answer.
 */
function change(home, work, otherwise) {
    try {
        return withLock(pathOf(home), (lock) => {
            const { next, result } = work(read(home));
            if (next)
                lock.writeJson(pathOf(home), next);
            return result;
        }, { waitMs: 500 });
    }
    catch (error) {
        if (error instanceof Busy || isUnwritable(error))
            return otherwise;
        throw error;
    }
}
export function noteLatest(home, settings, relay) {
    const { latest, minimumSupported } = readClientSettings(settings);
    const official = relay === DEFAULT_RELAY ? latest : null;
    const now = read(home);
    if (latest === now.latest && minimumSupported === now.minimumSupported && official === now.official)
        return;
    change(home, (now) => ({ next: { ...now, latest, minimumSupported, official }, result: undefined }), undefined);
}
function release(home) {
    const { latest, minimumSupported } = read(home);
    const own = ownVersion();
    const behind = latest && versionOf(own) && isLater(latest, own);
    const minimum = minimumSupported && isLater(minimumSupported, own) ? minimumSupported : null;
    const warning = minimum
        ? ` This client is below the supported minimum ${minimum}. Board results may be incomplete. Recheck with align news after updating.` : '';
    const text = `Align ${own}.${latest ? ` Latest announced release ${latest}.` : ''}${warning}`;
    return { offer: behind ? { latest, minimum } : null, text };
}
export function releaseStatus(home) {
    const { text, offer } = release(home);
    const mode = automatic(home) ? (globalInstall() ? 'on' : 'unavailable for this install') : 'off';
    const warning = startupWarning(home, ownVersion());
    return text + ' Automatic updates are ' + mode + '.' + (warning ? ' ' + warning : offer ? ' Run align update.' : ' Run align update --check to check public npm.');
}
// A local capability hint belongs to the agent. Never wake a chat for it, consume it
// on a preview, or place it inside the message the agent passes to its person.
async function toolTip({ here, chat, chats, file }, options) {
    const due = (state) => (state.toolTipSeen ?? 0) < TOOL_TIP.revision;
    if (options.preview || options.waiting || !file || !due(file))
        return null;
    let claimed = false;
    try {
        await chats.change(chat, here.product.id, was => {
            if (!due(was))
                return was;
            claimed = true;
            return { ...was, toolTipSeen: TOOL_TIP.revision };
        }, options);
    }
    catch (error) {
        if (error instanceof Busy || isUnwritable(error))
            return null;
        throw error;
    }
    return claimed ? TOOL_TIP.text : null;
}
export async function newerLine(call, options = {}) {
    const tip = await toolTip(call, options);
    const update = await releaseLine(call, options);
    return [tip, update].filter(Boolean).join('\n\n') || null;
}
/** One offer per release per chat, even if a hook and an MCP call race.
 * A newly raised minimum can warrant another warning for the same release. */
async function releaseLine({ here, chat, chats, file }, options) {
    let info;
    try {
        info = release(here.home);
    }
    catch {
        return null;
    } // npm can move the manifest during a call
    const { offer, text } = info;
    let enabled = false;
    try {
        if (!options.preview && !options.waiting) {
            const warning = startupWarning(here.home, ownVersion(), true);
            if (warning)
                return 'Tell your person about this update failure. ' + warning;
        }
        enabled = automatic(here.home);
        if (!offer) {
            if (options.preview || options.waiting)
                return null;
            const message = takeSuccess(here.home, ownVersion());
            return message && 'Show your person this update once as written.\n' + message;
        }
        if (candidate(here.home) === offer.latest && !failed(here.home, offer.latest) && !offer.minimum)
            return null;
    }
    catch {
        return null;
    }
    // Relay instances cache settings separately. An older cache must not
    // rewind a chat or repeat an offer that it has already received.
    const needsOffer = (previous) => {
        const latest = versionOf(previous?.latest);
        if (latest !== offer.latest)
            return !latest || isLater(offer.latest, latest);
        const minimum = versionOf(previous?.minimum);
        return !!offer.minimum && (!minimum || isLater(offer.minimum, minimum));
    };
    if (!needsOffer(file?.updateShown))
        return null;
    let show = true;
    if (!options.preview) {
        try {
            await chats.change(chat, here.product.id, (was) => {
                show = needsOffer(was.updateShown);
                return show ? { ...was, updateShown: offer } : was;
            }, options);
        }
        catch (error) {
            if (error instanceof Busy)
                return null;
            if (!isUnwritable(error))
                throw error;
        }
    }
    if (!show)
        return null;
    if (!enabled)
        return `${text} Automatic updates are off. Mention align update for a manual install.`;
    return `${text} Offer to run align update. Run it automatically only if your person already authorized Align updates. Otherwise keep working.`;
}
/** Forgets that this key was said, so that it is said again the next time it comes up. Writes only when it was there. */
export function forgetSaid(home, key) {
    if (!read(home).said.includes(key))
        return;
    change(home, (now) => ({ next: { ...now, said: now.said.filter((each) => each !== key) }, result: undefined }), undefined);
}
/** True the first time it is asked for this key, and never again on this computer. */
export function firstTime(home, key) {
    if (read(home).said.includes(key))
        return false;
    // Held by another process: not said now, so it comes up again next time.
    return change(home, (now) => now.said.includes(key) ? { result: false } : { next: { ...now, said: [...now.said, key].slice(-MOST_SAID) }, result: true }, false);
}
