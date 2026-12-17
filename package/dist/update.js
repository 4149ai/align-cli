// Only public npm can supply the stable version. Relay settings never
// choose a package, registry, version to install, or command to execute.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLater } from './shared/index.js';
import { Busy, Problem, withLock } from './home.js';
import { PACKAGE, ownVersion, stillInstalled } from './version.js';
import { publishedClientVersion } from './relay.js';
import { candidate, globalInstall, hasChangelog, recordAttempt, success } from './automatic.js';
import { REGISTRY } from './npmrc.js';
const INSTALL_MS = 120_000;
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
    const cli = fileURLToPath(new URL('./cli.js', import.meta.url));
    const check = spawnSync(process.execPath, [cli, '--version'], { cwd, encoding: 'utf8', timeout: 10_000 });
    if (check.status !== 0 || check.stdout.trim() !== latest) {
        throw new Problem('The updated CLI failed its startup check. Check align --version before retrying.');
    }
    return null;
}
export async function update(home, checkOnly, expected) {
    const latest = await publishedClientVersion();
    if (!latest)
        throw new Problem('Could not verify the latest Align release on public npm. Nothing was installed. Try align update --check again.');
    if (expected && latest !== expected)
        throw new Problem('The announcement and public npm do not agree.');
    const own = ownVersion();
    if (own === latest)
        return `Align ${own} is up to date.`;
    if (!isLater(latest, own))
        return `Align ${own} is ahead of the public release ${latest}. Keeping this copy.`;
    if (checkOnly)
        return `Align ${own} is installed. Version ${latest} is available. Run align update to install it.`;
    // Keep repository npm configuration out of the install. Two agents sharing
    // a home must not replace the package at the same time.
    const cwd = mkdtempSync(join(tmpdir(), 'align-update-'));
    try {
        const skipped = withLock(join(home.root, 'update'), () => install(cwd, latest, expected ? home : undefined), { waitMs: 0, staleMs: INSTALL_MS + 30_000 });
        // A manual install can win while the helper looks up the release.
        // Only the process that replaced and verified the CLI may announce it.
        if (skipped)
            return skipped;
        const changelog = await hasChangelog(latest);
        if (expected)
            recordAttempt(home, latest, true, changelog);
        return success(latest, changelog);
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
