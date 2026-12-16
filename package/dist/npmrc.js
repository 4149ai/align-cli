// Align was on GitHub Packages for 0.1.0 and 0.1.1, which needed a line in ~/.npmrc. It is now on
// the public npm registry, and that line keeps npm looking in the old place, where newer versions
// are not. PLAN.md section 15.1.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readText as read } from './home.js';
export const REGISTRY = 'https://registry.npmjs.org';
/** npm's own setting for where its user configuration is, or ~/.npmrc. */
const userConfig = (env, home) => env.npm_config_userconfig || env.NPM_CONFIG_USERCONFIG || join(home, '.npmrc');
/** The line that sends @4149ai packages anywhere but the public registry, or null. */
export function oldRegistryLine(env = process.env, home = homedir()) {
    const file = userConfig(env, home);
    let text;
    try {
        text = read(file);
    }
    catch {
        return null; // unreadable, so npm cannot read it either
    }
    const line = text?.split(/\r?\n/).find((each) => {
        const value = /^\s*@4149ai:registry\s*=\s*(\S+)/.exec(each)?.[1];
        return value !== undefined && value.replace(/\/+$/, '') !== REGISTRY;
    });
    return line === undefined ? null : { file: file === join(home, '.npmrc') ? '~/.npmrc' : file, line: line.trim() };
}
/** What to say about it, or nothing. */
export function npmrcNote(env = process.env, home = homedir()) {
    const found = oldRegistryLine(env, home);
    if (!found)
        return [];
    return [
        `${found.file} sends Align's package to another registry, so installing or updating Align, and npx @4149ai/align, fail or find an old version.`,
        `Align is now on the public npm registry. Remove this line from ${found.file}:`,
        '',
        `  ${found.line}`,
        '',
    ];
}
