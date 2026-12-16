// Which version of align this is.
import { readFileSync } from 'node:fs';
/** The name it is published under, on the public npm registry. */
export const PACKAGE = '@4149ai/align';
/**
 * This copy's version. Installed from npm, the package's own package.json says it. In a clone of
 * the repository, packages/client/package.json is not versioned, and the root's says it.
 */
export function ownVersion() {
    const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
    const here = read('../package.json');
    return here.name === '@align/client' ? read('../../../package.json').version : here.version;
}
// Long-running clients can outlive an npm upgrade. A missing manifest may mean
// installation is still in progress. Do not interpret the board with stale code.
export function stillInstalled(version) {
    try {
        return ownVersion() === version;
    }
    catch {
        return false;
    }
}
