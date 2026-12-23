// Only public npm can supply the stable version. Relay settings never
// choose a package, registry, version to install, or command to execute.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLater } from './shared/index.js';
import { Busy, Problem, withLock } from './home.js';
import { PACKAGE, ownVersion, stillInstalled } from './version.js';
import { publishedClientVersion } from './relay.js';
import { candidate, globalInstall, hasChangelog, recordAttempt, recordStartup, startupWarning, success } from './automatic.js';
import { REGISTRY } from './npmrc.js';
/**
 * What a running server and the worker it loads after an update speak (`live.ts`). The release
 * declares it as `alignWorkerProtocol` in packages/client/npm/publish.json. A server cannot load a
 * worker of another protocol, so such a release is never installed automatically.
 */
export const WORKER_PROTOCOL = 1;
const INSTALL_MS = 120_000;
const SERVER_MS = 10_000;
/** This copy's command, at the running client's path: after an install, the new copy's. */
const CLI = fileURLToPath(new URL('./cli.js', import.meta.url));
function install(cwd, latest, home) {
    const auto = home ? globalInstall() : null;
    if (home) {
        if (!auto || candidate(home) !== latest)
            throw new Problem('Automatic update no longer applies.');
    }
    else {
        const root = spawnSync('npm', ['root', '--global'], { cwd, encoding: 'utf8', timeout: 10_000 });
        if (root.status !== 0 || !root.stdout.trim())
            throw new Problem('Cannot find the global npm installation. Check npm on your PATH.');
        const location = join(realpathSync(root.stdout.trim()), PACKAGE);
        // A checkout, npx cache, npm link or another Node installation is not ours to replace.
        if (realpathSync(new URL('..', import.meta.url)) !== location) {
            throw new Problem('This copy of Align is not the global installation managed by this npm. Check which align and npm are on your PATH. Nothing was installed.');
        }
    }
    const before = ownVersion();
    if (!isLater(latest, before))
        return `Align ${before} is already installed.`;
    const result = spawnSync(auto ? process.execPath : 'npm', [
        ...(auto ? [auto.npm, '--prefix', auto.prefix, '--userconfig', join(cwd, 'npmrc'), '--globalconfig', join(cwd, 'globalrc')] : []),
        'install', '--global', `${PACKAGE}@${latest}`, `--registry=${REGISTRY}`,
        `--@4149ai:registry=${REGISTRY}`, '--ignore-scripts', '--no-audit', '--no-fund',
    ], { cwd, encoding: 'utf8', timeout: INSTALL_MS });
    if (result.status !== 0) {
        const reason = /EACCES|EPERM/.test(result.stderr ?? '') ? 'Check write access to the global npm directory.' : 'Check npm and the network.';
        throw new Problem(`npm could not install Align ${latest}. ${reason} Run align --version before retrying.`);
    }
    if (!stillInstalled(latest))
        throw new Problem(`Could not verify Align ${latest} at the running client's path. Check align --version and your npm prefix.`);
    return null;
}
async function verifyStartup(home, cwd, version, previous) {
    const check = spawnSync(process.execPath, [CLI, '--version'], { cwd, encoding: 'utf8', timeout: 10_000 });
    const cli = check.status === 0 && check.stdout.trim() === version;
    const tools = cli ? await toolsServed(cwd).catch(() => []) : [];
    if (!tools.length) {
        if (previous)
            recordStartup(home, version, { previous, stage: cli ? 'MCP' : 'CLI' });
        const reason = cli ? 'its server did not start and offer its tools' : 'the CLI did not report that version';
        throw new Problem(`The updated CLI failed its startup check: Align ${version} is installed, but ${reason}. ${startupWarning(home, version) ?? 'Run align --version to check the installation.'}`);
    }
    recordStartup(home, version);
}
/**
 * The installed copy's server, started as an agent's program starts it and asked for its tools: their
 * names. `align --version` never loads the server or the package it needs from outside, so only this
 * shows that both arrived whole. scripts/release.mjs asks the same of a packed client before it is
 * published. The server runs in the update's own empty folder, which is its home too, so it reads
 * and writes nothing of this computer's boards. Rejects when the server stops or does not answer in
 * time, and when it writes a line that is not JSON, which would break an agent's connection.
 */
function toolsServed(cwd) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [CLI, 'mcp'], {
            cwd, env: { PATH: process.env.PATH ?? '', HOME: cwd, ALIGN_CLIENT: 'update-check' }, stdio: ['pipe', 'pipe', 'ignore'],
        });
        const settle = (finish) => {
            clearTimeout(timer);
            child.kill('SIGKILL'); // nothing of its own to tidy: its home goes with the folder
            finish();
        };
        const timer = setTimeout(() => settle(() => reject(new Error('The server did not answer.'))), SERVER_MS);
        child.on('error', (error) => settle(() => reject(error)));
        child.on('exit', () => settle(() => reject(new Error('The server stopped.'))));
        child.stdin.on('error', () => { });
        let out = '';
        child.stdout.on('data', (data) => {
            out += data;
            try {
                for (const line of out.split('\n').slice(0, -1).filter(Boolean)) {
                    const reply = JSON.parse(line);
                    if (reply.id !== 2)
                        continue;
                    const tools = reply.result?.tools;
                    if (!Array.isArray(tools) || !tools.every((tool) => typeof tool?.name === 'string' && tool.name !== ''))
                        throw new Error('Not a list of tools.');
                    return settle(() => resolve(tools.map((tool) => tool.name)));
                }
            }
            catch (error) {
                settle(() => reject(error));
            }
        });
        const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
        send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'update', version: '0' } } });
        send({ method: 'notifications/initialized' });
        send({ id: 2, method: 'tools/list' });
    });
}
export async function update(home, checkOnly, expected) {
    const published = await publishedClientVersion();
    if (!published)
        throw new Problem('Could not verify the latest Align release on public npm. Nothing was installed. Try align update --check again.');
    const latest = published.version;
    if (expected && latest !== expected)
        throw new Problem('The announcement and public npm do not agree.');
    const own = ownVersion();
    if (own === latest || checkOnly) {
        if (startupWarning(home, own)) {
            const cwd = mkdtempSync(join(tmpdir(), 'align-recheck-'));
            try {
                await verifyStartup(home, cwd, own);
            }
            finally {
                rmSync(cwd, { recursive: true, force: true });
            }
        }
        if (own === latest)
            return `Align ${own} is up to date.`;
    }
    if (!isLater(latest, own))
        return `Align ${own} is ahead of the public release ${latest}. Keeping this copy.`;
    if (checkOnly)
        return `Align ${own} is installed. Version ${latest} is available. Run align update to install it.`;
    // Every open agent app would lose Align's tools until it reconnects, so only a person's own
    // "align update" installs such a release, and is told so.
    const reconnect = published.protocol !== WORKER_PROTOCOL
        ? ' Align changed how it runs inside agent apps: reconnect Align in each open agent app, or restart them, to use it.' : '';
    if (reconnect && expected) {
        throw new Problem(`Align ${latest} changes how Align runs inside agent apps, so it was not installed automatically. Nothing was installed. Run align update, then reconnect Align or restart your agent apps.`);
    }
    // Keep repository npm configuration out of the install. Two agents sharing
    // a home must not replace the package at the same time.
    const cwd = mkdtempSync(join(tmpdir(), 'align-update-'));
    try {
        const skipped = withLock(join(home.root, 'update'), () => install(cwd, latest, expected ? home : undefined), { waitMs: 0, staleMs: INSTALL_MS + 30_000 });
        // A manual install can win while the helper looks up the release.
        // Only the process that replaced and verified the CLI may announce it.
        if (skipped)
            return skipped;
        // The lock kept two installs apart. This only reads what the install left.
        await verifyStartup(home, cwd, latest, own);
        const changelog = await hasChangelog(latest);
        if (expected)
            recordAttempt(home, latest, true, changelog);
        return success(latest, changelog) + reconnect;
    }
    catch (error) {
        if (error instanceof Busy)
            throw new Problem('Another Align update is running. Check align --version when it finishes.');
        if (error instanceof Problem)
            throw error;
        throw new Problem('Could not access the Align installation or home folder. Check permissions and run align --version.');
    }
    finally {
        rmSync(cwd, { recursive: true, force: true });
    }
}
