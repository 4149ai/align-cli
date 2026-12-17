// Release hints arrive on existing board reads. Each local chat records its
// own receipt. Repository reminders and the Slack invitation remain per home.
import { readClientSettings, isLater, versionOf } from './shared/index.js';
import { automatic, candidate, failed, globalInstall, takeSuccess } from './automatic.js';
import { DEFAULT_RELAY, Busy, MISSING, isUnwritable, readJson, writeJson } from './home.js';
import { join } from 'node:path';
import { ownVersion } from './version.js';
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
function write(home, notices) {
    try {
        writeJson(pathOf(home), notices);
    }
    catch (error) {
        if (!isUnwritable(error))
            throw error;
    }
}
export function noteLatest(home, settings, relay) {
    const { latest, minimumSupported } = readClientSettings(settings);
    const now = read(home);
    const official = relay === DEFAULT_RELAY ? latest : null;
    if (latest !== now.latest || minimumSupported !== now.minimumSupported || official !== now.official) {
        write(home, { ...now, latest, minimumSupported, official });
    }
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
    return text + ' Automatic updates are ' + mode + '.' + (offer ? ' Run align update.' : ' Run align update --check to check public npm.');
}
/** One offer per release per chat, even if a hook and an MCP call race.
 * A newly raised minimum can warrant another warning for the same release. */
export async function newerLine({ here, chat, chats, file }, options = {}) {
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
