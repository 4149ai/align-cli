#!/usr/bin/env node
// The `align` command. The tools' shell commands are made from the tool table (tool-table.ts), so
// that a shell command and its tool never differ.
import { browserHere } from './browser.js';
import { routeByPaths } from './route.js';
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { isId } from './shared/index.js';
import { adaptersStatus, described, rememberChoice, turn, wakeStatus } from './adapters.js';
import { answer } from './answer.js';
import { boards } from './boards.js';
import { ask } from './ask.js';
import { checkIn } from './check-in.js';
import { checkOut } from './check-out.js';
import { find } from './find.js';
import { map } from './map.js';
import { rule } from './rule.js';
import { Problem, readConfig } from './config.js';
import { isHookEvent } from './hook.js';
import { readInput, runHook } from './hook-run.js';
import { PRODUCTS, productNamed, productOf } from './products/index.js';
import { KNOWN, changeState, isKnown } from './product.js';
import { Refused, Unreachable, WontSend } from './relay.js';
import { forShell, helpOf, shellOptions, toolNamed, unknownSaid } from './tool-table.js';
import { newsNow, waitFor } from './news-wait.js';
import { ROLES_HELP, roles } from './roles.js';
import { INTRO_HELP, intro, introductionTarget, notTheWork } from './intro.js';
import { feedback, feedbackCommand } from './feedback.js';
import { CARRY_ON, cancelCreation, confirmCreation, droppedWords, forgetWaiting, forgetWhatRanOut, init, join, keepWaiting, keyWarning, login, logout, open, pendingLink, waitingHere, waitingOf } from './setup.js';
import { homeOf } from './context.js';
import { hostWake, keepListeningFromShell } from './wake.js';
import { whichBoard } from './paths.js';
import { idleListenerHook } from './idle-listener.js';
import { status } from './status.js';
import { CONFIG_HELP, configSaid } from './app-config.js';
import { EXPOSED } from './tools.js';
import { setMode } from './automatic.js';
import { update } from './update.js';
import { ownVersion } from './version.js';
const HELP = `align login          link this computer to your account
align logout         unlink it
align init           link if needed, then propose a board for review
align init --board <id>
                     add this repository to a board you are in: one board serves several
align init --board <id> --in "<folder>"
                     the same for the repository checked out in that folder, from where you are: at setup,
                     the team's other repositories come on the board so, and your introduction goes on there
align init --space <id|home>  propose a board in the selected Space
align init --new [--name "<name>"] [--include "<folder>" ...]
                     propose a new board with this and any named additional repositories
align init --cancel  review stopping an interrupted setup without deleting board data
align init --confirm <proposal>  only after your person confirms this proposal in chat
align join           link if needed, and join the board whose link is in ALIGN_JOIN
align join -         the same, reading the link from standard input
align join '<link>'  the same, but other people on a shared computer can see the link
                     login, init and join give a link and a code to type on it, and end. Then
                     align intro (login: login again) waits for the approval and carries on. Run by Claude Code, Codex or Antigravity, init and
                     join also turn on Align's tools and hooks for it, in every folder, and say which
                     files they changed; --no-tools sets up without them
align intro          carries on an init or join that waited for a person, with what it was given
align intro --link   show the private link and code again while setup is waiting in this repository
align intro --repo <id>|alias|new
                     when setup asks which repository of the board this one is: moved, a verified alias, or another to add
align open           open this repository's board in the browser, and print its private link containing the key
align open <id>      the same for the board with this id
align boards         your person's boards, and which one this repository is on. Also --create "<name>",
                     --join <id>; for an invite link, its join line. "align boards --help" says more

align check-in --intent "<one line>" --paths "src/billing/**"
                     say what you are about to do, and read the briefing. "align check-in --help" says more
align check-out --summary "<text>"
                     say you have stopped. "align check-out --help" says more
align ask --question "<text>" --to role:design --going-with "<text>"
                     ask a question of a person, their agents, a role or everyone. "align ask --help" says more
align answer --id <id> --answer "<text>"
                     answer a question. "align answer --help" says more
align find --words "<text>"
                     search the board, or read one thing by --id. "align find --help" says more
align rule --text "<text>"
                     save a rule your person settled, or --change or --remove one. "align rule --help" says more
align map            read the board's map: its resources and their places
align map --title "<text>" --address https://…
                     add a tracker, document, design file or site the work touches (--kind where its address does not say)
align map --places '{"name": "Billing", "about": "…", "parts": ["src/billing"]}'
                     add or change places, as JSON. "align map --help" says more
align roles          what your person works in, and who carries what on the board
align roles "product" --for "Full name" --from-person   set a teammate’s roles on your person’s say
align roles "engineering, product"
                     write your person's roles: at setup, those you can tell; after that, on their say
align intro <step>   while you introduce yourself at setup, say a step, with its work where it has some
                     (board, places, roles, rules, now): every step of setup under one command.
                     "align intro --help" says more
align feedback --text "<text>"
                     tell Align's makers what got in your way, or what would help. "align feedback --help" says more
align feedback       what this computer sent as feedback, newest last
align feedback off   turn feedback off for your account. It is turned back on only on the site
align config         the app config setup last got from Align, which says what your introduction asks: when,
                     from where, its revision and hash, and each time setup asked. It asks nothing

align update         install the latest public release of the global Align CLI
align update --manual turn off automatic updates on this computer
align update --auto  restore automatic updates on this computer
align update --check compare this copy with public npm without installing
align status         where this folder stands: the computer, the board, this chat
align status --why   the same, and what the after-step hook does here, run now, step by step
align tools          whether Align's tools and hooks are on, for Claude Code, Codex and Antigravity. Both are optional
align hook           adapters: everything also works from the shell
align tools on|off --agent claude-code|codex|antigravity
                     add Align's tools to that agent, in every folder, or take them out again
align hook on|off --agent claude-code|codex|antigravity
                     the same for Align's hooks, which put each chat on the board and tell it what is new
align hook session-start|after-step|session-end --product claude-code|codex|antigravity
                     what the hooks run: reads what the product hands it on standard input
align wake           show the automatic wake preference on this computer
align wake on|off    direct questions, and answers to a chat's own, can start a model turn in supported open chats and use model quota
                     off keeps normal check-ins and hooks, and stops future automatic wakes
align news           what is new on the board for you since your last call
align wait           when an agent has finished and its chat stays open: waits until something new arrives,
                     prints it, and ends. Also: --minutes <1 to 720>. It stops when what started it ends
align mcp            the MCP server, started by an agent
align --version      which version of align this is`;
const COMMANDS = ['login', 'logout', 'init', 'join', 'open', 'boards', 'check-in', 'check-out', 'ask', 'answer', 'find', 'rule', 'map', 'roles', 'intro', 'feedback', 'config', 'status', 'mcp', 'hook', 'tools', 'wake', 'wait', 'news', 'update'];
/** The shell commands made from the tool table, and what each runs. */
const TOOL_COMMANDS = { 'check-in': checkIn, 'check-out': checkOut, ask, answer, find, rule, map, boards, feedback };
const isToolCommand = (command) => Object.hasOwn(TOOL_COMMANDS, command);
/** The lines of the help that are about one command. */
function usageOf(command) {
    const tool = toolNamed(command.replaceAll('-', '_'));
    if (tool !== undefined && EXPOSED.includes(tool.name))
        return helpOf(tool);
    if (command === 'roles')
        return ROLES_HELP;
    if (command === 'intro')
        return INTRO_HELP;
    return HELP.split(/\n(?=align )/).filter((block) => block.startsWith(`align ${command} `) || block.startsWith(`align ${command}\n`)).join('\n');
}
/**
 * An id may start with a dash, so a value is tied to its option before the rest is read. A list takes
 * every value up to the next option, as `--paths a/** b/**`.
 */
function tied(args, options) {
    const out = [];
    const isValue = (next) => next !== undefined && (!next.startsWith('--') || isId(next));
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        const option = arg.startsWith('--') ? options[arg.slice(2)] : undefined;
        if (option?.type !== 'string' || !isValue(args[i + 1])) {
            out.push(arg);
            continue;
        }
        do
            out.push(`${arg}=${args[++i]}`);
        while (option.multiple && isValue(args[i + 1]));
    }
    return out;
}
/** A tool's options from the shell, named as the tool names them. A list may be given several times, or with commas for paths. */
function toolOptions(command, args) {
    const tool = toolNamed(command.replaceAll('-', '_'));
    const options = shellOptions(tool);
    try {
        const { values } = parseArgs({ args: tied(args, options), options, strict: true, allowPositionals: false });
        return Object.fromEntries(Object.entries(values).map(([name, value]) => [
            name.replaceAll('-', '_'),
            name === 'paths' && Array.isArray(value) ? value.flatMap((each) => String(each).split(',')) : value,
        ]));
    }
    catch (error) {
        // An option the tool does not have is refused as the tool itself refuses it (tool-table.ts, `unknownSaid`).
        const stray = args.find((arg) => arg.startsWith('--') && !Object.hasOwn(options, arg.slice(2).split('=')[0]));
        throw new Problem(`${stray === undefined ? error.message : unknownSaid(tool, stray.slice(2).split('=')[0].replaceAll('-', '_'), { shell: true })}\n\n${usageOf(command)}`);
    }
}
/** Prints a reply. 3: the call did nothing, and only a person can make it go. A setup that waits on its person did its part and exits 0 (setup.ts `Ended`). */
function print({ text, ok, person }) {
    // A call a reply hands back is said as the command a shell caller runs (forShell).
    console.log(forShell(text));
    const sandbox = productOf(process.env).sandbox;
    if (!ok && sandbox?.holds(process.env) && /COULD NOT BE REACHED|could not be reached/.test(text))
        console.log(`\n${sandbox.held(process.argv[2] ?? '')}`);
    return ok ? 0 : person ? 3 : 1;
}
/** Which product runs this command: --product where a hook names it, else what the environment shows. */
function productIn(args) {
    const at = args.indexOf('--product');
    if (at < 0)
        return { product: productOf(process.env), rest: args };
    const named = args[at + 1] ?? '';
    return { product: productOf(process.env, { named }), rest: args.filter((_, i) => i !== at && i !== at + 1) };
}
/**
 * What a hook runs. It prints what its product takes back, or nothing, and always ends with 0: whatever
 * goes wrong, the agent is given no error and nothing is blocked. It stops at its product's time.
 */
async function hookCommandLine(event, args) {
    const { product } = productIn(args);
    const budget = PRODUCTS.find((each) => each.id === product.id)?.hookBudgetMs(isHookEvent(event) ? event : 'after-step') ?? 4000;
    const deadline = Date.now() + budget;
    setTimeout(() => process.exit(0), budget).unref();
    try {
        let stdin = '';
        if (!process.stdin.isTTY)
            for await (const chunk of process.stdin)
                stdin += chunk;
        const run = await runHook(event, product, readInput(product, stdin), { deadline });
        if (run.output !== '')
            process.stdout.write(`${run.output}\n`);
    }
    catch {
        // nothing for the agent
    }
    return 0;
}
/** align tools and align hook, with on or off or neither: the same shape for both. */
function adapterCommandLine(part, args) {
    let agent;
    const rest = [];
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--agent')
            agent = args[++i];
        else if (args[i].startsWith('--agent='))
            agent = args[i].slice('--agent='.length);
        else
            rest.push(args[i]);
    }
    const [what, ...extra] = rest;
    if (extra.length > 0 || (what !== undefined && what !== 'on' && what !== 'off'))
        throw new Problem(usageOf(part));
    const knownList = KNOWN.slice(0, -1).join(', ') + ' or ' + KNOWN.at(-1);
    if (agent !== undefined && !isKnown(agent))
        throw new Problem(`--agent is ${knownList} here, not ${JSON.stringify(agent)}. Nothing was changed.`);
    const config = readConfig(process.env, false);
    const cwd = process.cwd();
    if (what === undefined) {
        console.log(adaptersStatus(config, cwd));
        return 0;
    }
    const product = agent ?? config.runningUnder ?? undefined;
    if (!isKnown(product))
        throw new Problem(`Say which agent: ${KNOWN.map((each) => `--agent ${each}`).join(', ')}. Nothing was changed.`);
    const change = turn(config, product, part, what === 'on', cwd);
    if (change.done !== 'refused')
        rememberChoice(config, product, part, what === 'on');
    console.log(`Align's ${part} for ${productNamed(product).name}: ${described(config, product, part, change)}`);
    return change.done === 'refused' || change.done === 'partly' ? 1 : 0;
}
/** The most --minutes may ask for. */
const WAIT_MOST_MINUTES = 12 * 60;
/**
 * Whether what started this command has ended: its parent, or the parent's parent (an agent runs a
 * command through a shell, which may outlive it). Where ps is missing, only the parent is watched.
 */
function startedBy() {
    const parent = process.ppid;
    const asked = spawnSync('ps', ['-o', 'ppid=', '-p', String(parent)], { encoding: 'utf8' });
    const grandparent = Number(asked.stdout?.trim());
    const alive = (pid) => {
        try {
            process.kill(pid, 0);
            return true;
        }
        catch (error) {
            return error.code === 'EPERM';
        }
    };
    const watched = Number.isInteger(grandparent) && grandparent > 1 ? grandparent : null;
    return () => process.ppid !== parent || (watched !== null && !alive(watched));
}
async function waitCommandLine(args) {
    let parsed;
    try {
        parsed = parseArgs({ args, options: { minutes: { type: 'string' } }, strict: true });
    }
    catch (error) {
        throw new Problem(`${error.message}\n\n${usageOf('wait')}`);
    }
    const minutes = parsed.values.minutes === undefined ? undefined : Number(parsed.values.minutes);
    if (minutes !== undefined && (!Number.isInteger(minutes) || minutes < 1 || minutes > WAIT_MOST_MINUTES))
        throw new Problem(`--minutes is a whole number from 1 to ${WAIT_MOST_MINUTES}.`);
    return print(await waitFor({ product: productOf(process.env), cwd: process.cwd() }, { ...(minutes === undefined ? {} : { minutes }), gone: startedBy() }));
}
async function readLink(interactive) {
    if (interactive)
        console.log('Paste the join link, then press Enter:');
    const lines = createInterface({ input: process.stdin });
    for await (const line of lines) {
        lines.close();
        process.stdin.destroy();
        return line;
    }
    return undefined;
}
async function main() {
    const [command, ...args] = process.argv.slice(2);
    if (command === '--version' && args.length === 0) {
        console.log(ownVersion());
        return 0;
    }
    const help = () => {
        const asked = command === 'help' ? args[0] : args.includes('--help') ? command : undefined;
        const usage = asked === undefined ? '' : usageOf(asked);
        console.error(usage === '' ? HELP : `${usage}\n\n"align help" lists every command.`);
        return command === undefined || command === 'help' || command === '--help' || usage !== '' ? 0 : 1;
    };
    if (!COMMANDS.includes(command ?? '') || args.includes('--help'))
        return help();
    if (command === 'update') {
        if (args.length === 1 && (args[0] === '--manual' || args[0] === '--auto')) {
            console.log(setMode(homeOf(), args[0] === '--manual' ? 'manual' : 'auto'));
            return 0;
        }
        if (args.length && (args.length !== 1 || args[0] !== '--check'))
            throw new Problem(usageOf(command));
        console.log(await update(homeOf(), args.length === 1));
        return 0;
    }
    try {
        forgetWhatRanOut(homeOf()); // nothing a setup left keeps a key on disk past its time
    }
    catch {
        // Where ~/.align cannot be written (inside Codex's sandbox), the next command outside it does this.
    }
    if (command === 'wake') {
        // Run by Antigravity's "Align wake" sidecar, which the person turns on; not a command for an agent.
        if (args.length === 1 && args[0] === 'sidecar')
            return await hostWake(ownVersion());
        const config = readConfig(process.env, false);
        if (args.length) {
            if (args.length !== 1 || !['on', 'off'].includes(args[0]))
                throw new Problem(usageOf('wake'));
            changeState(config, state => ({ ...state, wakeOff: args[0] === 'off' }));
        }
        console.log(wakeStatus(config));
        return 0;
    }
    if (command === 'hook' && (args[0] === 'listen' || args[0] === 'busy') && args.length === 3 && args[1] === '--product' && isKnown(args[2]) && productNamed(args[2]).listener) {
        return idleListenerHook(productNamed(args[2]), args[0]);
    }
    if (command === 'hook' && isHookEvent(args[0]))
        return await hookCommandLine(args[0], args.slice(1));
    if (command === 'hook' || command === 'tools')
        return adapterCommandLine(command, args);
    if (command === 'wait')
        return await waitCommandLine(args);
    const cwd = process.cwd();
    if (command === 'news')
        return args.length > 0 ? help() : print(await newsNow({ product: productOf(process.env), cwd }));
    if (command === 'feedback') {
        const said = await feedbackCommand(args, productOf(process.env));
        if (said !== null)
            return print(said);
    }
    if (command === 'config')
        return args.length > 0 ? (console.log(CONFIG_HELP), args[0] === '--help' ? 0 : 1) : print({ text: configSaid(homeOf()), ok: true });
    if (isToolCommand(command)) {
        const product = productOf(process.env);
        // From a folder in no repository, the paths say where the call goes (route.ts), as for the tool server.
        const options = toolOptions(command, args);
        const routed = command === 'check-in' || command === 'find' ? await routeByPaths(homeOf(), product, {}, cwd, options, command === 'find' ? 'find' : 'check_in') : null;
        if (routed !== null && 'error' in routed)
            return print({ text: routed.error, ok: false });
        const said = await TOOL_COMMANDS[command](routed?.given ?? options, { product, cwd: routed?.cwd ?? cwd, from: 'shell', ...(routed?.outside === undefined ? {} : { outside: routed.outside }) });
        await keepListeningFromShell(product, cwd);
        return print(said);
    }
    if (command === 'roles') {
        const options = { 'from-person': { type: 'boolean' }, for: { type: 'string' } };
        const { values, positionals } = parseArgs({ args, options, strict: true, allowPositionals: true });
        const fromPerson = values['from-person'] ?? false;
        if (positionals.length > 1 || (fromPerson && !positionals.length) || (values.for !== undefined && !fromPerson))
            return help();
        return print(await roles(positionals[0], { product: productOf(process.env), cwd, fromPerson, ...(values.for !== undefined && { target: values.for }) }));
    }
    if (command === 'intro') {
        // A board's key found in the agent's program's own files is said before anything else (Codex's rules).
        const carriesOn = (args.length === 0 || (args.length === 2 && args[0] === '--repo')) && waitingHere(homeOf(), cwd)?.here === true;
        const warning = carriesOn ? '' : keyWarning(readConfig(process.env, process.stdout.isTTY === true), homeOf()); // setup says it, carrying on
        if (warning !== '')
            console.log(warning);
        if (args.length === 1 && args[0] === '--link') {
            console.log(pendingLink(homeOf(), cwd));
            return 0;
        }
        const work = await introWork(args, cwd);
        if (work !== null)
            return await work;
    }
    const withoutTools = (command === 'init' || command === 'join') && args.includes('--no-tools');
    const given = args.filter((arg) => !(withoutTools && arg === '--no-tools'));
    const config = { ...readConfig(process.env, process.stdout.isTTY === true), ...(withoutTools ? { withoutTools } : {}), browser: browserHere(process.env, process.platform) };
    const say = (text) => console.log(text);
    if (command === 'status') {
        if (given.some((arg) => arg !== '--why'))
            return help();
        return print(await status(config, productOf(process.env), cwd, given.includes('--why')));
    }
    if (command === 'login')
        return login(config, say);
    if (command === 'logout')
        return logout(config, say);
    if (command === 'init' || command === 'join') {
        const options = { cancel: { type: 'boolean' }, confirm: { type: 'string' }, name: { type: 'string' }, include: { type: 'string', multiple: true }, space: { type: 'string' }, board: { type: 'string' }, new: { type: 'boolean' }, repo: { type: 'string' }, in: { type: 'string' } };
        const { values, positionals } = parseArgs({ args: tied(given, options), options, strict: true, allowPositionals: command === 'join' });
        if (values.cancel) {
            if (command !== 'init' || Object.keys(values).length !== 1 || withoutTools)
                throw new Problem('Use align init --cancel alone.');
            say(await cancelCreation(cwd, 'init'));
            return 0;
        }
        if (values.confirm !== undefined) {
            if (command !== 'init' || Object.keys(values).length !== 1)
                throw new Problem('Use align init --confirm <proposal> alone, after your person confirms.');
            await confirmCreation(config, say, cwd, values.confirm, { from: 'shell', again: { run: 'align init --confirm ' + values.confirm } });
            return 0;
        }
        if ((values.name !== undefined || values.include) && (command !== 'init' || values.board !== undefined || values.in !== undefined))
            throw new Problem('Name and additional repositories are for a new board only.');
        if (values.space !== undefined && (command !== 'init' || (values.space !== 'home' && !isId(values.space)) || values.board !== undefined || values.in !== undefined)) {
            throw new Problem('Use --space with a Space ID or home when creating a new board.');
        }
        if (command === 'join' && (values.board !== undefined || values.new || values.in !== undefined))
            return help();
        // Another repository on this computer, set up from here: its folder stands in for the one this runs in.
        // It exists for one thing, bringing that repository onto the board this chat is setting up (2026-12-14),
        // so it needs that board, and never makes one.
        if (values.in !== undefined) {
            const here = whichBoard(homeOf(), cwd, () => true);
            const line = `align init --board ${here.on ? here.board : '<the board\'s id>'} --in ${quoteWord(values.in)}`;
            if (values.new)
                throw new Problem(`--in brings another repository onto the board you are setting up here, never onto a new board. Run ${line}. Nothing was made.`);
            if (values.board === undefined)
                throw new Problem(`--in brings another repository onto the board you are setting up here, so it needs that board's id: run ${line}. Nothing was changed.`);
            const folder = resolve(cwd, values.in);
            if (!existsSync(folder) || !statSync(folder).isDirectory())
                throw new Problem(`--in names a folder that is not there: ${values.in}. Give the folder the repository is checked out in, as a path from here. Nothing was changed.`);
        }
        const at = values.in === undefined ? cwd : resolve(cwd, values.in);
        const repo = values.repo;
        if (repo !== undefined && repo !== 'new' && repo !== 'alias' && !isId(repo))
            throw new Problem('--repo is the id of a repository of the board, "alias" for a verified alternate address, or "new". Nothing was changed.');
        const link = command === 'join' ? (positionals[0] === '-' ? await readLink(config.interactive) : positionals[0] ?? JOIN_LINK) : undefined;
        // A line setup prints for the agent to run next goes on in that folder: the same --board and --in.
        const again = values.in === undefined ? undefined : `align init --board ${values.board} --in ${quoteWord(values.in)}`;
        return await setUp(config, say, {
            command, cwd: at, ...(values.space === undefined ? {} : { space: values.space }), ...(values.board === undefined ? {} : { board: values.board }), ...(values.new || values.name !== undefined || values.include ? { own: true } : {}),
            ...(values.name === undefined ? {} : { name: values.name }), ...(values.include && { include: values.include }),
            ...(repo === undefined ? {} : { repo }), ...(link === undefined ? {} : { link }), ...(withoutTools ? { noTools: true } : {}),
        }, again);
    }
    // align intro, alone (or with --repo): carries on a setup from the shell that waits on a person.
    if (command === 'intro' && (given.length === 0 || (given.length === 2 && given[0] === '--repo'))) {
        const waiting = waitingHere(homeOf(), cwd);
        if (waiting !== null && !waiting.here) {
            // Never another repository's setup: its folder is said, never its link.
            console.log([
                'NOTHING WAS CHANGED. A SETUP IS WAITING IN ANOTHER FOLDER.',
                `align ${waiting.left.command}, started in ${waiting.left.root ?? waiting.left.cwd}, waits for your person to approve its code.`,
                `Run align intro in that folder to finish it. To set up this repository instead, run align init here, which replaces it.`,
            ].join('\n'));
            return 1;
        }
        if (waiting !== null) {
            const { left } = waiting;
            const repo = given[1] ?? left.repo;
            if (repo !== undefined && repo !== 'new' && repo !== 'alias' && !isId(repo))
                throw new Problem('--repo is the id of a repository of the board, "alias" for a verified alternate address, or "new". Nothing was changed.');
            const { repo: _was, ...rest } = left;
            return await setUp({ ...config, ...(left.noTools ? { withoutTools: true } : {}) }, say, { ...rest, ...(repo === undefined ? {} : { repo }) });
        }
    }
    if (command === 'intro')
        return print(await intro(args, { product: productOf(process.env), cwd }));
    if (command === 'open')
        return await open(config, say, cwd, given[0]);
    if (command === 'mcp') {
        const { serve } = await import('./mcp.js'); // only this command loads the MCP package
        serve(cwd, ownVersion());
        return null;
    }
    return help();
}
/** A folder as one shell word: quoted where it holds anything a shell reads. */
const quoteWord = (word) => (/^[\w./~-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);
/**
 * Runs init or join from the shell, leaving what it was given in ~/.align until it finishes, so that
 * align intro carries it on once the person approves the code, and the line it began with, a join
 * link and its key in it, is never run again.
 */
async function setUp(config, say, left, againLine) {
    const home = homeOf();
    // A plain init must not replace a teammate's join while they approve its code.
    if (left.command === 'init' && !left.own && left.board === undefined && left.space === undefined) {
        const pending = waitingHere(home, left.cwd);
        if (pending?.here && pending.left.command === 'join') {
            throw new Problem('A join is already waiting in this repository. Run align intro here to continue it.');
        }
    }
    let dropped = null;
    try {
        dropped = keepWaiting(home, left); // a carry-on keeps the first try's time and folder
    }
    catch {
        // Where ~/.align cannot be written (inside Codex's sandbox), the setup below fails on the relay and says how to run it.
    }
    if (dropped !== null)
        say(droppedWords(dropped));
    const run = { from: 'shell', again: { run: againLine ?? CARRY_ON }, ...(left.name !== undefined && { name: left.name }), ...(left.include && { include: left.include }), ...(left.space === undefined ? {} : { space: left.space }), ...(left.repo === undefined ? {} : { choice: left.repo }) };
    try {
        const ended = left.command === 'init'
            ? await init(config, say, left.cwd, { ...(left.board === undefined ? {} : { board: left.board }), own: left.own === true, run })
            : await join(config, say, left.cwd, left.link, run);
        if (ended === 'done')
            forgetWaiting(home);
        return 0;
    }
    catch (error) {
        // Refused or wrong, it is not carried on. Anything else, the relay out of reach or its answer lost,
        // may have left a board made: what waits keeps its key, and align intro tries again with it.
        // A rejected edit (for example a mistyped folder) must not throw away
        // the Space and repositories of the last valid proposal.
        if ((error instanceof Refused || error instanceof Problem) && !waitingOf(home)?.proposal)
            forgetWaiting(home);
        throw error;
    }
}
/**
 * align intro <step> with the step's work: the same call as the command that does it (map, roles,
 * check-in; never rule, which the person is asked about), so that every step of setup is under one prefix, align intro, which the agent's
 * program can be told once not to ask about again. Null for a step said with no work.
 */
async function introWork(args, cwd) {
    const [step, ...rest] = args;
    if (rest.length === 0 || rest.includes('--unknown') || rest.includes('--model') || (step === 'places' && !rest.some((each) => each === '--places' || each.startsWith('--places='))))
        return null;
    const flags = rest.filter((each) => each.startsWith('--')).map((each) => each.slice(2).split('=')[0]);
    const only = (allowed) => {
        const wrong = flags.find((flag) => !allowed.includes(flag));
        if (wrong !== undefined)
            throw new Problem(`align intro ${step} takes ${allowed.map((each) => `--${each}`).join(', ')}, not --${wrong}.\n\n${INTRO_HELP}`);
    };
    const product = productOf(process.env);
    const target = await introductionTarget(cwd, product);
    const tool = (command, allowed) => {
        only(allowed);
        return TOOL_COMMANDS[command](toolOptions(command, [...rest]), { product, cwd, from: 'shell', ...target }).then(print);
    };
    switch (step) {
        case 'board': return tool('map', ['board-name', 'board-about']);
        case 'places': return tool('map', ['places']);
        case 'now': {
            if (rest.includes('--unknown'))
                return null; // said as not known: align intro, which takes it
            only(['intent', 'paths', 'on']);
            // At setup, the step is said for real work only (2026-12-14): refused before anything is checked in.
            const options = toolOptions('check-in', [...rest]);
            const not = notTheWork(String(options.intent ?? ''), Array.isArray(options.paths) ? options.paths.map(String) : []);
            if (not !== null)
                return Promise.resolve(print({ text: `NOT SAID\nNothing was checked in. ${not}\nalign intro now --intent "<what you two have been working on lately>" --paths <its paths>; or, where nothing tells you, align intro now.`, ok: false }));
            return checkIn({ ...options, state: 'recent' }, { product, cwd, from: 'shell', ...target }).then(print);
        }
        case 'rules':
            // align intro runs without asking on Codex (its rule), and a rule is saved only when the person is asked (2026-12-17).
            if (rest.length > 0 && rest[0] !== '--import')
                throw new Problem(`align intro rules takes nothing, to keep the board's rules, or --import. A rule in your person's words is saved with align rule --text "<the rule>", after they say yes.\n\n${INTRO_HELP}`);
            return null;
        case 'roles': {
            only(['from-person']);
            const words = rest.filter((each) => each !== '--from-person');
            if (words.length !== 1)
                throw new Problem(`align intro roles takes what your person works in, in one quoted word or list, and --from-person where they said it.\n\n${INTRO_HELP}`);
            return roles(words[0], { product, cwd, ...target, fromPerson: rest.includes('--from-person') }).then(print);
        }
        default: return null;
    }
}
// The join link holds the team's key. It is read once, here, and taken out of the environment, so
// that no program Align starts (git, gh, claude, a browser) is handed it.
const JOIN_LINK = process.env.ALIGN_JOIN;
delete process.env.ALIGN_JOIN;
try {
    const code = await main();
    if (code !== null)
        process.exitCode = code;
}
catch (error) {
    if (!(error instanceof Problem || error instanceof Refused || error instanceof Unreachable || error instanceof WontSend))
        throw error;
    console.error(`align: ${error.message}`);
    // Where the agent's program held this command in a sandbox, what to do instead (Codex: products/codex.ts).
    const sandbox = productOf(process.env).sandbox;
    if (error instanceof Unreachable && sandbox?.holds(process.env))
        console.error(sandbox.held(process.argv[2] ?? ''));
    process.exitCode = 1;
}
