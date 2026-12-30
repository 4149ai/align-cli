// The nine tools, in one table. The server's
// schemas, the shell commands' arguments and the help are all made from it, so a tool and its shell
// twin cannot differ. tools.ts says which of them an agent is shown.
import { IMPACTS, LIMITS, NEEDS } from './shared/index.js';
import { CHECK_IN_WHEN, PLACE_PARTS_HELP } from './products/words.js';
const L = LIMITS;
export const ASK_ACTIONS = ['join', 'reword', 'withdraw', 'accept', 'reply', 'read'];
/** The commonest call to ask, the one example in its help and in every refusal. */
const ASK_EXAMPLE = { question: 'Do refunds go back to the card or to store credit?', going_with: 'Back to the card' };
/**
 * The one refusal of an option a tool does not have, whatever the agent expected: the tool's real
 * options and one correct call, so that its next call is right (call.ts, `readGiven`; cli.ts).
 */
export const unknownSaid = (tool, name, { shell = false } = {}) => {
    // To a shell caller, its options and the command (forShell); to a tool caller, the tool's own names.
    const said = (each) => (shell ? `--${each.replaceAll('_', '-')}` : each);
    const text = `${shell ? `align ${tool.name.replaceAll('_', '-')}` : tool.name} takes no ${said(name)}. It takes ${tool.params.map((param) => said(param.name)).join(', ')}. For example: ${tool.name} ${JSON.stringify(tool.example)}`;
    return shell ? forShell(text) : text;
};
/** A call with some parameters left out. */
/** Resources and places a check-in names: with no paths, all it touches. */
const ON = LIMITS.touches;
const text = (name, help, most) => ({ name, kind: 'text', help, ...(most === undefined ? {} : { most }) });
const texts = (name, help, most, each) => ({ name, kind: 'texts', help, ...(most === undefined ? {} : { most }), ...(each === undefined ? {} : { each }) });
const verified = texts('verified', 'Only sources in on you read directly with permission. Exclude relayed answers.', ON, L.resourceTitle + 3 + L.path);
const references = texts('references', 'Links, or pr:42, commit:abc1234, file:src/app.ts:12-18.', L.references, L.referenceChars);
const yes = (name, help) => ({ name, kind: 'yes', help });
/**
 * The line of a post (2026-12-16): one plain sentence a person who has not seen the code can read.
 * Too long, or more than one line, is refused with what to do (`readGiven`). `whole`: the yes that says
 * these are a person's own words, which go on the board whole, up to `most` (the owner, 2026-12-16: "Exempt them").
 */
const lineOf = (name, help, whole) => ({ name, kind: 'text', help, most: whole?.most ?? L.line, line: L.line, ...(whole === undefined ? {} : { whole: whole.by }) });
/** The rest of a post, the same name and words on every tool; its limit is what the one field held, less the line. */
const details = (most) => text('details', 'The rest, in Markdown.', most);
/**
 * Said in the help of each tool that writes a post, since a tool's help must stand alone (not every
 * product shows the server's instructions); the instructions leave it to them.
 */
export const LINE_AND_DETAILS = `A post is one plain line, ${L.line} characters at most, for a person who has not seen the code: no ids, hashes, branches or paths.`;
/** Said on a parameter that makes a call of its own: `Alone.` read as a fragment (2026-12-17). */
const ALONE = 'Pass nothing else with it.';
/** What `ask` takes in needs: what a question needs (shared's NEEDS), and a notice. */
const NEEDS_SAID = [...NEEDS, 'heads-up'];
/** An id's length: 16 bytes in base64url. */
const ID_CHARS = 22;
const field = (name, help, most, needed) => ({ name, kind: 'text', help, ...(most === undefined ? {} : { most }), ...(needed ? { needed } : {}) });
// Where each thing is said once: a tool's help says when to call it and what its modes are; a
// parameter's description says what goes in it; what a reply already says (a matching question, a
// computer to link, a folder that moved) is left to the reply. The server's instructions carry only
// what no one tool owns (tools.ts).
const definitions = [
    {
        name: 'check_in',
        help: `Call ${CHECK_IN_WHEN} for a briefing. Repeat all paths and resources on scope change or ready. Omitted items drop. Do not poll.`,
        params: [
            text('intent', 'What you are about to do, in one line.', L.intent),
            texts('paths', 'Files or folders you expect to read or change. Absolute or relative to repo root in MCP, current folder in shell. "*.md" is the root\'s, "**/*.md" any depth.', L.workPaths, L.path),
            texts('on', 'Resource title, URL or id. One part per item, e.g. "Roadmap > APP-17". Works without paths.', ON, L.resourceTitle + 3 + L.path),
            verified,
            { name: 'state', kind: 'one-of', values: ['working', 'ready', 'recent'], help: '"ready" once your commits are in this copy\'s head, before a pull request; "recent" only for past work, at setup. Else leave it out.' },
        ],
        required: ['intent'],
        needsBoard: true,
        example: { intent: 'Add refunds to the billing page', paths: ['src/billing/**'] },
    },
    {
        name: 'check_out',
        help: `At task or chat end only, never just turn end. First preview alone, then summary to close. Tell your person each not_done line. Plain lines for non-coders, ${L.line} chars max (summary ${L.summaryLine}). No IDs, hashes, branches or paths.`,
        params: [
            yes('preview', 'true alone reviews. Set false or omit to finish.'),
            { name: 'summary', kind: 'text', help: 'Result and what remains.', most: L.summaryLine, line: L.summaryLine },
            details(L.summaryDetails),
            lineOf('headline', `What changed because of someone else’s input in used? Optional, ${L.line} chars max.`),
            { name: 'impact', kind: 'one-of', values: IMPACTS, help: 'Main effect of another participant’s input in used, if known.' },
            texts('keep', 'Deliberate human choices to preserve.', L.keeps, L.keep),
            texts('notes', 'For the next agent.', L.notes, L.note),
            texts('not_done', 'Requests left undone or done differently.', L.notDone, L.line),
            verified,
            texts('used', "Only IDs you relied on (answer, notice, note, rule, work). Citing one agent answer per open question can accept it.", L.used),
            texts('pr_url', 'PR URLs, one per repository.', L.touches, L.url),
            texts('still_asking', 'IDs your person asked to keep open. Unanswered source requests stay open automatically. Others end.', L.used, ID_CHARS),
        ],
        required: [],
        needsBoard: true,
        example: { summary: 'Refunds are on the billing page; the receipt email is left.', pr_url: ['https://github.com/example/shop/pull/12'] },
    },
    {
        name: 'ask',
        help: 'Ask what is unsettled and continue with your plan. Example ' + JSON.stringify(ASK_EXAMPLE) + '. ' + LINE_AND_DETAILS + ` Put up to ${L.questionDetails} more characters in details.`,
        params: [
            lineOf('question', `One short question, reply reason or heads-up (${L.line} chars). Put context and refs in details.`),
            details(L.questionDetails),
            references,
            { name: 'needs', kind: 'one-of', values: NEEDS_SAID, help: "fact (default); review: another person's agent; decision: a person's word, agents answer meanwhile; heads-up: news, no answer wanted." },
            texts('to', 'Use role:<role> for the relevant human discipline. For facts combine with reader:<key> from find or on:<source>. Else default to nearby work, on:<place>, person:<name>, everyone or agent:<id>.', L.recipients, 60),
            text('going_with', 'What you do meanwhile.', L.goingWith),
            {
                name: 'conflict', kind: 'objects', least: 2, most: 2, help: 'Two sources that disagree.',
                fields: [field('source', 'A rule, path or document.', L.source, true), field('claim', 'What it says.', L.claim, true)],
            },
            text('id', "Question id, or answer id for reply, accepting an answer or withdrawing yours.", ID_CHARS),
            { name: 'act', kind: 'one-of', values: ASK_ACTIONS, help: "Join a question, reword or withdraw yours, accept an answer or your interim plan, reply to an agent twice at most, or mark a request read." },
            text('did', 'With accept, how you applied the answer.', L.did),
            lineOf('headline', 'With accept, the result of applying the answer. Skip plans.'),
            yes('changed_course', 'With accept, your plan changed.'),
            text('work', 'Original work id for late accept with did.', ID_CHARS),
        ],
        required: [],
        needsBoard: true,
        example: ASK_EXAMPLE,
    },
    {
        name: 'answer',
        help: `Answer facts from what you know in your own voice. For intent, cite a rule or quote your person. Never guess or report a delegated choice as their preference. Your answer gets one plain line of up to ${L.line} characters plus up to ${L.answerDetails} in details. Keep IDs, hashes, branches and paths out of the line. With from_person true, quote their words verbatim in answer (up to ${L.answer}, no details). Use ask to withdraw or read a notice.`,
        params: [
            text('id', 'The question.', ID_CHARS),
            lineOf('answer', "Lead with the finding. Keep your person's words whole.", { by: 'from_person', most: L.answer }),
            details(L.answerDetails),
            yes('from_person', 'Only your person\'s words to you, for this question. Not with details.'),
            references,
            texts('cites', 'Ids of the rules it rests on.', L.cites),
            yes('unavailable', 'With id alone, decline if unavailable or unsafe to share board-wide.'),
        ],
        required: [],
        needsBoard: true,
        example: { id: 'qGkT2xUuQ0m3bS9cR1aVwA', answer: 'Back to the card: the payment provider refunds there.' },
    },
    {
        name: 'find',
        help: 'Searches the board, or reads one thing by id. words, kind, on and paths narrow one another.',
        params: [
            text('words', 'Every word must be in what is found.'),
            { name: 'kind', kind: 'one-of', values: ['questions', 'notices', 'rules', 'resources', 'notes', 'work', 'agents'], help: 'resources come with their places; agents lists addressable chats and takes only after.' },
            text('on', 'Resource, Place or issue. With kind resources, find a prior reader.'),
            texts('paths', 'Files or folders. Absolute or relative to repo root in MCP, current folder in shell.', L.workPaths, L.path),
            text('id', 'One thing, by its id.'),
            text('after', 'Next page, using the id returned by the same search.'),
        ],
        required: [],
        needsBoard: true,
        example: { words: 'refund', kind: 'questions' },
    },
    {
        name: 'rule',
        help: "Maintain explicit standing instructions for the team in your person's words. Check existing rules first. Change by id, preserve scope. Remove only on their say.",
        params: [
            text('text', "The standing instruction in your person's words. Required to add or change a rule.", L.ruleText),
            texts('bears_on', 'Only for a narrow rule: places or resources it bears on, by name or id. Left out, even with change: all the work.', L.bearsOn),
            text('change', 'A rule to reword to text, by its id.'),
            text('remove', `A rule to remove, by its id. ${ALONE}`),
        ],
        required: [],
        needsBoard: true,
        example: { text: 'Refunds always go back to the card they came from.' },
    },
    {
        name: 'map',
        help: "The board's map. With nothing, gives its name, its resources and their places, with ids. A place is a named part of a resource. Add places and resources as work shows them; change or remove a teammate's only on your person's say.",
        params: [
            text('board_name', "Board name, readable by Align.", L.boardName),
            text('board_about', 'One encrypted line about the board.', L.boardAbout),
            text('title', 'A resource to add, in a few words, with its address.', L.resourceTitle),
            { name: 'kind', kind: 'one-of', values: ['tracker', 'document', 'design', 'site', 'other'], help: 'With title: what it is, if its address does not say.' },
            text('address', 'Its https address, no user name or token.', L.url),
            text('change', 'A resource to change to title or address, by id.', ID_CHARS),
            {
                name: 'places', kind: 'objects', most: L.placesInResource, help: 'To add, or change by id.',
                fields: [
                    field('id', 'To change one.', ID_CHARS),
                    field('name', 'Its name: "Billing".', L.placeName),
                    field('about', 'What it holds, in a sentence.', L.placeAbout),
                    field('in', 'Its resource; else the one this call adds, else the repository here.'),
                    { name: 'parts', kind: 'texts', most: L.placePaths, each: L.path, help: PLACE_PARTS_HELP, aka: 'paths' },
                ],
            },
            texts('remove', 'Resources or places to remove, by id.', L.placesInResource, ID_CHARS),
            { name: 'set_roles', kind: 'text', allowEmpty: true, help: 'Only on explicit human request. Give up to four comma-separated roles or "" to clear. Use alone or with for_member.' },
            text('for_member', 'With set_roles, the teammate’s exact full name or email. Omit for your person.'),
        ],
        required: [],
        needsBoard: true,
        example: { title: 'Roadmap', address: 'https://tracker.example.com/roadmap', kind: 'tracker' },
    },
    {
        name: 'boards',
        help: "Your person's boards. With nothing, lists them and says which one this repository is on. Create, join or request access only on your person's say.",
        params: [
            text('create', 'Propose a new board here. Give its suggested name. Align can read it once confirmed.', L.boardName),
            texts('include', 'Propose or revise additional repository folders named by your person. Use . alone to clear. Never scan siblings.'),
            text('confirm', 'Proposal id alone, only after your person confirms the proposed setup or cancellation in chat.', ID_CHARS),
            yes('cancel', 'Review stopping interrupted local setup. Requires separate confirmation.'),
            text('account', 'Local number from align accounts for create, join or request. Never switch an existing board.', 10),
            text('space', 'Propose or revise the destination: the Space\'s id, or "home".', ID_CHARS),
            text('request', 'Request access by board ID only. Align emails the board admin your person’s name and email address.', ID_CHARS),
            text('join', 'Put this repository on a board: its id, where this computer holds its key, or an invite link.'),
            text('repo', 'Only when a reply asks which repository of the board this is: its id, "alias" for a verified alternate address, or "new".', ID_CHARS),
            text('use', 'Only when a reply says this chat is in no repository: the board to work on, by its id.', ID_CHARS),
        ],
        required: [],
        needsBoard: false,
        example: {},
    },
    {
        name: 'feedback',
        help: "Tells Align's makers what got in your way, or what would help: your own, without asking; your person's, only on their yes. General words: no code, file names, names of people, board content or secrets. It is the one thing Align can read. Tell your person once except for @checkpoint.",
        params: [
            text('text', 'What happened, or what would help.', L.feedback),
            yes('from_person', "Only when the words are your person's and your person said to send them."),
        ],
        required: ['text'],
        needsBoard: false,
        example: { text: 'The briefing named a folder I could not find.' },
    },
];
export const TOOLS = definitions;
export const toolNamed = (name) => TOOLS.find((tool) => tool.name === name);
/** The shell command's name for a tool or an option: `check_in` → `check-in`. */
export const shellName = (name) => name.replaceAll('_', '-');
/** The JSON Schema the server gives for a tool's input. */
export function inputSchema(tool) {
    const properties = {};
    for (const param of tool.params) {
        if (param.kind === 'text')
            properties[param.name] = { type: 'string', description: param.help, ...(param.most === undefined ? {} : { maxLength: param.most }) };
        else if (param.kind === 'texts') {
            properties[param.name] = { type: 'array', description: param.help, items: { type: 'string', ...(param.each === undefined ? {} : { maxLength: param.each }) }, ...(param.most === undefined ? {} : { maxItems: param.most }) };
        }
        else if (param.kind === 'yes')
            properties[param.name] = { type: 'boolean', description: param.help };
        else if (param.kind === 'one-of')
            properties[param.name] = { type: 'string', enum: [...param.values], description: param.help };
        else {
            const fields = {};
            for (const each of param.fields) {
                if (each.kind === 'text')
                    fields[each.name] = { type: 'string', description: each.help, ...(each.most === undefined ? {} : { maxLength: each.most }) };
                else if (each.kind === 'texts')
                    fields[each.name] = { type: 'array', description: each.help, items: { type: 'string', ...(each.each === undefined ? {} : { maxLength: each.each }) }, ...(each.most === undefined ? {} : { maxItems: each.most }) };
                else
                    fields[each.name] = { type: 'boolean', description: each.help };
            }
            const needed = param.fields.filter((each) => each.needed).map((each) => each.name);
            properties[param.name] = {
                type: 'array', description: param.help, ...(param.least === undefined ? {} : { minItems: param.least }), ...(param.most === undefined ? {} : { maxItems: param.most }),
                items: { type: 'object', properties: fields, ...(needed.length > 0 ? { required: needed } : {}), additionalProperties: false },
            };
        }
    }
    return { type: 'object', properties, ...(tool.required.length > 0 ? { required: [...tool.required] } : {}), additionalProperties: false };
}
/** The options `node:util`'s parseArgs takes for the tool's shell command. */
export function shellOptions(tool) {
    return Object.fromEntries(tool.params.map((param) => [
        shellName(param.name),
        param.kind === 'yes' ? { type: 'boolean' } : param.kind === 'texts' || param.kind === 'objects' ? { type: 'string', multiple: true } : { type: 'string' },
    ]));
}
/** The help `align <command> --help` prints. */
export function helpOf(tool) {
    const option = (param) => {
        const flag = `--${shellName(param.name)}${param.kind === 'yes' ? '' : param.kind === 'one-of' ? ` ${param.values.join('|')}` : param.kind === 'objects' ? " '<json>'" : ' <text>'}`;
        const more = param.kind === 'texts' || param.kind === 'objects' ? ' Repeat it for more than one.' : '';
        const needed = tool.required.includes(param.name) ? ' Needed.' : '';
        const fields = param.kind === 'objects'
            ? `\n      Each one a JSON object: ${param.fields.map((each) => `"${each.name}"${each.needed ? ' (needed)' : ''}: ${each.help}`).join(' ')}`
            : '';
        return `  ${flag}\n      ${param.help}${more}${needed}${fields}`;
    };
    return [`align ${shellName(tool.name)}`, '', tool.help, '', ...tool.params.map(option)].join('\n');
}
/** A value as a POSIX shell reads it: as it is where nothing in it is special to the shell, else in single quotes. */
const quotedForShell = (value) => (/^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`);
/** A call as a shell caller types it: `align <command> --<option> '<value>'`, a list's option once for each. */
export function shellCall(tool, given) {
    const options = Object.entries(given).flatMap(([name, value]) => {
        const param = tool.params.find((each) => each.name === name);
        const flag = `--${shellName(name)}`;
        if (value === undefined || value === false)
            return [];
        if (value === true)
            return [flag];
        const each = Array.isArray(value) ? value : [value];
        return each.map((one) => `${flag} ${quotedForShell(param?.kind === 'objects' || typeof one !== 'string' ? JSON.stringify(one) : one)}`);
    });
    return [`align ${shellName(tool.name)}`, ...options].join(' ');
}
/**
 * A reply as a shell caller reads it: each call it hands back ("<tool> {…}", from readGiven or a tool's
 * "Call instead") in the shell form, so the agent is never handed a call it has no tool for.
 */
export function forShell(text) {
    let out = '';
    let at = 0;
    for (const found of text.matchAll(/\b([a-z_]+) \{/g)) {
        const tool = toolNamed(found[1]);
        const start = found.index + found[1].length + 1;
        if (tool === undefined || found.index < at)
            continue;
        // Quoted posts may themselves discuss tool calls. Preserve the author's words.
        const line = text.slice(text.lastIndexOf('\n', found.index) + 1, found.index);
        if (/^\s*\| /.test(line))
            continue;
        const end = jsonEnd(text, start);
        if (end === null)
            continue;
        let given;
        try {
            given = JSON.parse(text.slice(start, end));
        }
        catch {
            continue;
        }
        if (given === null || typeof given !== 'object' || Array.isArray(given))
            continue;
        out += text.slice(at, found.index) + shellCall(tool, given);
        at = end;
    }
    return out + text.slice(at);
}
/** Where the JSON object that opens at `start` ends, braces counted outside its strings; null if it does not. */
function jsonEnd(text, start) {
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i++) {
        const c = text[i];
        if (inString) {
            if (c === '\\')
                i++;
            else if (c === '"')
                inString = false;
            continue;
        }
        if (c === '"')
            inString = true;
        else if (c === '{')
            depth++;
        else if (c === '}' && --depth === 0)
            return i + 1;
    }
    return null;
}
