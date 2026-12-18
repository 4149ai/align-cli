// The settings the relay hands out with every board read (packages/shared/src/client-settings.ts),
// kept on this computer, so that a process that has not read a board itself (a wake listener,
// align wait) goes by the newest the relay sent. Only declared numbers within their bounds are kept;
// the release hints are kept apart, by notices.ts. A missing or broken file means the defaults.
import { join } from 'node:path';
import { readClientSettings } from './shared/index.js';
import { isUnwritable, readJson, writeJson } from './home.js';
const pathOf = (home) => join(home.root, 'client-settings.json');
const tuned = ({ latest: _latest, minimumSupported: _minimum, ...rest }) => rest;
/** The settings this computer last took from the relay, or the defaults. */
export function keptSettings(home) {
    return tuned(readClientSettings(readJson(pathOf(home))));
}
/** Keeps what the relay sent, checked against the bounds, when it differs from what is kept. Written only where it differs from the defaults or what was kept before. */
export function keepSettings(home, sent) {
    const next = tuned(readClientSettings(sent));
    if (JSON.stringify(next) === JSON.stringify(keptSettings(home)))
        return;
    try {
        writeJson(pathOf(home), next);
    }
    catch (error) {
        if (!isUnwritable(error))
            throw error;
    }
}
