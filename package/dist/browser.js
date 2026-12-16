import { spawn } from 'node:child_process';
import { writeWhole } from './home.js';
/** Keep the key or linking code out of the process arguments. */
export async function openForSetup(browser, page, address) {
    if (!browser)
        return false;
    try {
        writeWhole(page, openingPage(address, 'Opening Align.'));
        return (await launch(browser, page, 1500)) === null;
    }
    catch {
        return false;
    }
}
/**
 * A page in ~/.align that sends the browser on. The browser is given this file's path rather than the
 * address, because a program's arguments can be seen by other people on a shared computer, and the
 * address may hold the key.
 */
export function openingPage(address, words = 'Opening the board. If nothing happens, run align open again and copy the link it prints.') {
    const inScript = JSON.stringify(address).replaceAll('<', '\\u003c');
    const inAttribute = address.replace(/[&"<>]/g, (char) => `&#${char.charCodeAt(0)};`);
    return `<!doctype html>
<meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<meta http-equiv="refresh" content="0; url=${inAttribute}">
<title>Opening Align</title>
<script>location.replace(${inScript})</script>
<p>${words} <a href="${inAttribute}">Open Align</a></p>
`;
}
/** What opens a page here, or null where no browser can be shown, such as over SSH. BROWSER, if set, names one program. */
export function browserHere(env, platform) {
    if (env.SSH_CONNECTION || env.SSH_TTY)
        return null;
    if (env.BROWSER)
        return env.BROWSER;
    if (platform === 'darwin')
        return 'open';
    if (platform === 'linux' && (env.DISPLAY || env.WAYLAND_DISPLAY))
        return 'xdg-open';
    return null;
}
/** Null if the program started, or what went wrong. */
export function launch(program, page, waitMs = 5000) {
    return new Promise((done) => {
        const child = spawn(program, [page], { stdio: 'ignore', detached: true });
        const timer = setTimeout(() => {
            child.unref();
            done(null); // still running, as a browser started directly does
        }, waitMs);
        const end = (fault) => {
            clearTimeout(timer);
            done(fault);
        };
        child.on('error', (error) => end(error.code === 'ENOENT' ? 'there is no such program' : error.message));
        child.on('exit', (code, signal) => end(code === 0 ? null : signal ? `it was stopped by ${signal}` : `it exited with code ${code}`));
    });
}
