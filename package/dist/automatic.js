// A release hint can only schedule a check against public npm. No board
// value becomes a command, install path, registry URL or package specifier.
import { spawn } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLater, versionOf } from './shared/index.js';
import { MISSING, readJson, withLock, writeJson } from './home.js';
import { ownVersion, PACKAGE } from './version.js';
const path = (home) => join(home.root, 'updates.json');
const modePath = (home) => join(home.root, 'update-mode.json');
export function automatic(home) {
    const mode = readJson(modePath(home));
    return mode === MISSING || mode === 'auto';
}
export function setMode(home, mode) {
    writeJson(modePath(home), mode, { sync: true });
    return mode === 'auto' ? 'Automatic Align updates are on.' : 'Automatic Align updates are off. Run align update to install a release.';
}
const notesPage = (version) => `https://github.com/4149ai/align-cli/blob/v${version}/package/README.md`;
// The mirror may still be syncing. Check once at install time, never on
// a hook or a board call. Never use a URL from the board or the README.
export async function hasChangelog(version, request = fetch) {
    try {
        if (!versionOf(version))
            return false;
        const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
        const notes = readme.split(/^## Changelog\s*$/m)[1]?.split(/^## /m)[0];
        const prefix = `**${version}** · `;
        if (!notes?.split(/\r?\n/).some(line => line.startsWith(prefix) && line.slice(prefix.length).trim()))
            return false;
        const page = await request(notesPage(version), { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(2000) });
        return page.status === 200 && page.headers.get('content-type')?.startsWith('text/html') === true;
    }
    catch {
        return false;
    }
}
export function success(version, changelog = false) {
    const text = `✅ Align updated to ${version}. The CLI is installed and a new MCP server listed its tools. To check an open chat, ask the agent to inspect its Align tool descriptions.`;
    return changelog ? text + ` [Changelog](${notesPage(version)}#changelog)` : text;
}
// Only a user-owned global npm installation with the original bin link.
// No npx, development checkouts, npm link, root, or npm from a project PATH.
export function globalInstall() {
    try {
        const location = fileURLToPath(new URL('../package.json', import.meta.url));
        const prefix = resolve(dirname(location), '../../../..');
        const root = join(prefix, 'lib/node_modules');
        const uid = process.getuid?.();
        if (!uid || statSync(location).uid !== uid || location !== join(root, PACKAGE, 'package.json') ||
            realpathSync(join(prefix, 'bin/align')) !== join(root, PACKAGE, 'dist/cli.js'))
            return null;
        // Custom npm prefixes often keep npm beside node, separate from Align.
        for (const bin of [join(prefix, 'bin'), dirname(process.execPath)]) {
            try {
                const npm = realpathSync(join(bin, 'npm'));
                if (npm === resolve(bin, '../lib/node_modules/npm/bin/npm-cli.js'))
                    return { prefix, npm };
            }
            catch { /* Try the Node installation. */ }
        }
        return null;
    }
    catch {
        return null;
    }
}
export function candidate(home) {
    const hint = readJson(join(home.root, 'notices.json'));
    const target = versionOf(hint?.official);
    if (!target || !isLater(target, ownVersion()) || !automatic(home) || !globalInstall())
        return null;
    return target;
}
function attempt(home) {
    return readJson(path(home));
}
// An installation can reach the announced version and still fail to start.
// Keep that result separate from download retries, which a new offer can replace.
const startupPath = (home) => join(home.root, 'update-startup.json');
function startupFailure(home, version) {
    const last = readJson(startupPath(home));
    if (!versionOf(version) || last?.version !== version || !versionOf(last.previous) || !isLater(version, last.previous))
        return null;
    return last.stage === 'CLI' || last.stage === 'MCP' ? last : null;
}
export function recordStartup(home, version, failure) {
    const file = startupPath(home);
    if (!failure && !startupFailure(home, version))
        return;
    withLock(file, lock => {
        if (ownVersion() !== version)
            return;
        if (failure)
            lock.writeJson(file, { version, ...failure });
        else if (startupFailure(home, version))
            lock.remove(file);
    });
}
export function startupWarning(home, version, consume = false) {
    const last = startupFailure(home, version);
    if (!last)
        return null;
    const message = `Align ${version} failed its ${last.stage} startup check. Run align update --check to verify recovery. To roll back, run "npm install --global ${PACKAGE}@${last.previous}".`;
    if (!consume)
        return message;
    if (last.shown)
        return null;
    const file = startupPath(home);
    return withLock(file, lock => {
        const current = startupFailure(home, version);
        if (!current || current.shown || current.stage !== last.stage || current.previous !== last.previous)
            return null;
        lock.writeJson(file, { ...current, shown: true });
        return message;
    }, { waitMs: 0 });
}
export function failed(home, version) {
    const last = attempt(home);
    return last?.version === version && last.state === 'failed';
}
// A failed or interrupted download backs off across all MCP processes.
// Only the helper that wins the lease queries npm. The existing installation
// lock also serializes it with a manual update.
export function claim(home, version) {
    return withLock(path(home), lock => {
        if (candidate(home) !== version || !due(home, version))
            return false;
        lock.writeJson(path(home), { version, retry: Date.now() + 180_000, state: 'checking' });
        return true;
    }, { waitMs: 0 });
}
function due(home, version) {
    const last = attempt(home);
    return last?.version !== version || last.retry <= Date.now();
}
export function recordAttempt(home, version, installed, changelog = false) {
    withLock(path(home), lock => {
        if (attempt(home)?.version !== version)
            return;
        lock.writeJson(path(home), { version, changelog, retry: Date.now() + 900_000, state: installed ? 'installed' : 'failed' });
    });
}
export function takeSuccess(home, version) {
    const pending = () => {
        const last = attempt(home);
        return last?.state === 'installed' && last.version === version ? last : null;
    };
    if (!pending())
        return null;
    return withLock(path(home), lock => {
        const last = pending();
        if (!last)
            return null;
        lock.writeJson(path(home), { ...last, state: 'shown' });
        return success(version, last.changelog === true);
    }, { waitMs: 0 });
}
// MCP owns scheduling. Hooks only run on the user's normal turn. Isolate
// npm from host stdio, repository configuration, board credentials and cwd.
export function scheduleUpdate(home) {
    try {
        const target = candidate(home);
        if (!target || !due(home, target))
            return;
        const child = spawn(process.execPath, [fileURLToPath(new URL('./auto-install.js', import.meta.url))], {
            cwd: homedir(), env: { HOME: homedir(), PATH: dirname(process.execPath) + ':/usr/bin:/bin' },
            stdio: 'ignore', detached: true,
        });
        child.on('error', () => { });
        child.unref();
    }
    catch { /* An update cannot block a board request. */ }
}
