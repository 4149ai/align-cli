// An agent's JSON settings file, as Align's optional adapters read and write it
// (products/claude-code.ts, hook.ts). A file that is not shaped as Align expects is never rewritten: Align refuses and says
// why. What Align did not add is kept, every key where it was, and so is the file's own layout: its
// indentation and whether it ends in a newline. Align keeps no copy of the file. A file that is a
// link is written through the link, so that the file it points to changes. Each change is read,
// made and written in one step, with nothing slow in between, so that a change someone else saves
// meanwhile is not lost.
import { chmodSync, existsSync, lstatSync, mkdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { newId } from './shared/index.js';
import { Problem, readText as read } from './home.js';
export const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
/** Default check for Claude Code / Codex settings files (`hooks` and `permissions` shape). */
function defaultCheck(path, value) {
    const permissions = value.permissions;
    if ((value.hooks !== undefined && !isObject(value.hooks)) || (permissions !== undefined && !isObject(permissions))) {
        return `${path} is not laid out as settings, so Align will not change it.`;
    }
    if (isObject(value.hooks) && Object.values(value.hooks).some((groups) => !Array.isArray(groups))) {
        return `${path} has hooks that are not lists, so Align will not change it.`;
    }
    for (const list of ['allow', 'deny', 'ask']) {
        if (isObject(permissions) && permissions[list] !== undefined && !Array.isArray(permissions[list])) {
            return `${path} has permissions.${list} that is not a list, so Align will not change it.`;
        }
    }
    return null;
}
/** Refused, rather than rewritten, if it cannot be read as settings or written. A file that is not there reads as empty. */
export function readSettings(path, check = defaultCheck, { allowEmpty = false } = {}) {
    checkWritable(path);
    const text = read(path);
    if (text === null)
        return { path, text: '', settings: {}, indent: '  ', newline: true, existed: false };
    if (text.trim() === '') {
        if (allowEmpty && text === '')
            return { path, text: '', settings: {}, indent: '  ', newline: true, existed: true, wasEmpty: true };
        throw new Problem(`${path} is empty, so Align will not change it.`);
    }
    let value;
    try {
        value = JSON.parse(text);
    }
    catch {
        throw new Problem(`${path} is not valid JSON, so Align will not change it.`);
    }
    if (!isObject(value))
        throw new Problem(`${path} is not laid out as settings, so Align will not change it.`);
    const problem = check(path, value);
    if (problem !== null)
        throw new Problem(problem);
    return { path, text, settings: value, indent: /\n([ \t]+)\S/.exec(text)?.[1] ?? '  ', newline: text === '' || text.endsWith('\n'), existed: true };
}
/** Where a write really goes: through a link to the file it names. A link to nothing is refused. */
function target(path) {
    let stat;
    try {
        stat = lstatSync(path);
    }
    catch {
        return path;
    }
    if (!stat.isSymbolicLink())
        return path;
    try {
        return realpathSync(path);
    }
    catch {
        throw new Problem(`${path} is a link to a file that is not there, so Align will not change it.`);
    }
}
/** Refuses now, before anything else is changed, a file that could not be written. */
export function checkWritable(path) {
    target(path);
}
/** Written beside and then moved, keeping the file's mode. */
export function writeText(path, text) {
    const real = target(path);
    mkdirSync(dirname(real), { recursive: true });
    const mode = existsSync(real) ? statSync(real).mode & 0o777 : 0o644;
    const beside = `${real}.${newId()}.new`;
    writeFileSync(beside, text, { flag: 'wx', mode });
    chmodSync(beside, mode);
    renameSync(beside, real);
}
/**
 * Written back in the file's own layout. A file Align made, left with nothing in it, is removed; one
 * that existed as a 0-byte empty file before Align wrote to it goes back to 0 bytes; any other file
 * Align did not make stays, even as {}.
 */
export function writeSettings(file, settings, madeByAlign = !file.existed, restoreEmpty = false) {
    if (Object.keys(settings).length === 0) {
        if (madeByAlign) {
            rmSync(target(file.path), { force: true });
            return;
        }
        if (restoreEmpty) {
            writeText(file.path, '');
            return;
        }
    }
    writeText(file.path, `${JSON.stringify(settings, null, file.indent)}${file.newline ? '\n' : ''}`);
}
/** A copy of an object with one key's value changed in place, or the key taken out if the value is undefined. */
export function withKey(object, key, value) {
    if (!(key in object))
        return value === undefined ? object : { ...object, [key]: value };
    return Object.fromEntries(Object.entries(object).flatMap(([name, was]) => (name !== key ? [[name, was]] : value === undefined ? [] : [[name, value]])));
}
