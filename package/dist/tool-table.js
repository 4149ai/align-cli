// The ten tools, in one table. The server's
// schemas, the shell commands' arguments and the help are all made from it, so a tool and its shell
// twin cannot differ. tools.ts says which of them an agent is shown.
import { LIMITS } from './shared/index.js';
const L = LIMITS;
const text = (name, help, most) => ({ name, kind: 'text', help, ...(most === undefined ? {} : { most }) });
const texts = (name, help, most, each) => ({ name, kind: 'texts', help, ...(most === undefined ? {} : { most }), ...(each === undefined ? {} : { each }) });
const references = texts('references', 'HTTPS links, or shortcuts: pr:42, commit:abc1234, branch:main, file:src/app.ts:12-18.', L.references, L.referenceChars);
const yes = (name, help) => ({ name, kind: 'yes', help });
/**
 * The line of a post (2026-12-16): one plain sentence a person who has not seen the code can read.
 * Too long, or more than one line, is refused with what to do (`readGiven`). `whole`: the yes that says
 * these are a person's own words, which go on the board whole, up to `most` (the owner, 2026-12-16: "Exempt them").
 */
const lineOf = (name, help, whole) => ({ name, kind: 'text', help, most: whole?.most ?? L.line, line: L.line, ...(whole === undefined ? {} : { whole: whole.by }) });
/** The rest of a post, the same name and words on every tool; its limit is what the one field held, less the line. */
const details = (most) => text('details', 'More for whoever acts on it, in Markdown.', most);
/**
 * Said in the help of each tool that writes a post, since a tool's help must stand alone (not every
 * product shows the server's instructions); the instructions leave it to them.
 */
export const LINE_AND_DETAILS = `Each post is one plain line of about 15 words, ${L.line} characters at most, for a person who has not seen the code: no ids, hashes, branches or paths. The rest goes in details.`;
/** Said on a parameter that makes a call of its own: `Alone.` read as a fragment (2026-12-17). */
const ALONE = 'Pass nothing else with it.';
/** An id's length: 16 bytes in base64url. */
const ID_CHARS = 22;
const field = (name, help, most, needed) => ({ name, kind: 'text', help, ...(most === undefined ? {} : { most }), ...(needed ? { needed } : {}) });
// Where each thing is said once: a tool's help says when to call it and what its modes are; a
// parameter's description says what goes in it; what a reply already says (a matching question, a
// computer to link, a folder that moved) is left to the reply. The server's instructions carry only
// what no one tool owns (tools.ts).
export const TOOLS = [
    {
        name: 'check_in',
        help: 'Call before your first edit in a task. Replies with the briefing: questions for your person, to put first; who else is in these files; what must survive; the rules; and what is new. Call again when your paths change, and with state "ready" before you open a pull request.',
        params: [
            text('intent', 'What you are about to do, in one line.', L.intent),
            texts('paths', 'Files or folders you expect to change or create, from the repository root. Patterns are fine: "src/billing/**".', L.workPaths, L.path),
            texts('shared', 'Things you use that are not files: "staging-deploy".', L.shared, L.sharedName),
            { name: 'state', kind: 'one-of', values: ['working', 'ready', 'recent'], help: '"ready" just before you open a pull request. "recent" only for past work during setup. Otherwise leave it out.' },
            text('repo', 'Only when this chat works in several repositories of the board: which one, by name.'),
        ],
        required: ['intent', 'paths'],
        needsBoard: true,
    },
    {
        name: 'check_out',
        help: 'Call when you stop, with summary: it marks your work finished and leaves the next agent what you give. Before it, call it with preview true, which closes nothing and lists what still waits for you: answer what you know and acknowledge notices. Say each not_done line to your person too. ' + LINE_AND_DETAILS,
        params: [
            yes('preview', `List what still waits for you, and close nothing. ${ALONE}`),
            lineOf('summary', 'What you did and what is left.'),
            details(L.summaryDetails),
            texts('keep', 'What a person chose on purpose that a later change must not undo: "The gap above the total is deliberate."', L.keeps, L.keep),
            texts('notes', 'What the next agent on these files should know that the code does not show.', L.notes, L.note),
            texts('not_done', 'What your person asked for in this task that you did not do, or did differently. One line each.', L.notDone, L.line),
            texts('used', 'Ids of answers and notes that helped. One agent answer on your own unsettled question accepts it.', L.used),
            text('pr_url', 'The pull request, if you opened one.', L.url),
            yes('merged', 'True once the work is merged.'),
        ],
        required: [],
        needsBoard: true,
    },
    {
        name: 'ask',
        help: 'Ask when something you need is not settled, then carry on without waiting: answers come with later calls. A question takes question, going_with, and exactly one of recipients, person, agents_of, role or everyone. A notice wants no reply. One action a call. ' + LINE_AND_DETAILS,
        params: [
            lineOf('question', 'The question.'),
            lineOf('notice', 'Information only, with no reply wanted. Addressed like a question, but not to a person.'),
            details(L.questionDetails),
            references,
            {
                name: 'conflict', kind: 'objects', most: 2, help: 'With question, two sources that disagree.',
                fields: [field('source', 'A rule, a path or a document.', L.source, true), field('claim', 'What it says, in Markdown.', L.claim, true)],
            },
            texts('recipients', 'Agent ids, from find with kind agents. Each answers on its own.', L.recipients, ID_CHARS),
            text('person', 'A member, by name. Only that person\'s words settle it.'),
            text('agents_of', 'A member\'s agents, by the member\'s name.'),
            text('role', 'Whoever carries this role. When your person says a role decides, ask the role.', L.role),
            yes('everyone', 'Everyone on the board.'),
            text('going_with', 'What you do meanwhile.', L.goingWith),
            text('same_as', 'Join an earlier question that is the same, by its id.'),
            text('change', 'Reword your unanswered question, by its id, to question and details.'),
            text('withdraw', 'Withdraw a question of yours, by its id.'),
            text('accept', 'Go with an answer to a question you asked, by its id. A person\'s answer holds without it.'),
            text('did', 'With accept: what you did with the answer, in one line.', L.did),
            yes('changed_course', 'With accept: true if the answer changed your work.'),
        ],
        required: [],
        needsBoard: true,
        was: { acknowledge: 'acknowledge is on answer now: call answer with acknowledge and the id.', changed: 'changed is called changed_course now.' },
    },
    {
        name: 'answer',
        help: 'Answers a question, or with acknowledge marks a notice read. Of fact about the work: answer from all you know, as your own answer. Of what your person wants: where a rule settles it, answer in your own words and cite it; otherwise put it to your person, or leave it waiting. Never guess. ' + LINE_AND_DETAILS,
        params: [
            text('question_id', 'The question\'s id.'),
            lineOf('answer', `The answer. Your person's words go whole, up to ${L.answer} characters.`, { by: 'from_person', most: L.answer }),
            details(L.answerDetails),
            yes('from_person', 'Only for words your person said to you in this chat, in answer to this question. Never with details.'),
            references,
            texts('cites', 'Ids of the rules it rests on.', L.cites),
            text('withdraw', `An answer of yours to take back, by its id. ${ALONE}`),
            text('acknowledge', `Mark a notice or question you received as read, by its id. It answers nothing. ${ALONE}`, ID_CHARS),
        ],
        required: [],
        needsBoard: true,
        was: { question: 'the question\'s id goes in question_id.', rule: 'answer makes no rule now. Save the answer, then call rule with the rule\'s words and from this answer\'s id.' },
    },
    {
        name: 'find',
        help: 'Searches the board, or reads one thing by its id. words, kind and paths narrow one another.',
        params: [
            text('words', 'Every word must be in what is found.'),
            { name: 'kind', kind: 'one-of', values: ['questions', 'notices', 'rules', 'resources', 'notes', 'places', 'work', 'agents'], help: 'Only this kind. agents lists agent ids and their work, to address a notice or question, and takes nothing else.' },
            texts('paths', 'Files or folders: their place, notes, who works there, what was asked.', L.workPaths, L.path),
            text('id', 'One thing, by its id.'),
        ],
        required: [],
        needsBoard: true,
        was: { agents: 'agents is a kind now: call find with kind agents.' },
    },
    {
        name: 'rule',
        help: "Adds, changes or removes a rule: a person's word for the whole board. Only in your person's words, after saying it back to your person and hearing yes. Only its writer and the board admin change or remove a rule.",
        params: [
            text('text', 'The rule, standing alone: what holds, not the question it answered.', L.ruleText),
            text('from', 'The answer or note it is made from, by its id.'),
            text('change', 'A rule to reword to text, by its id.'),
            text('remove', `A rule to remove, by its id. ${ALONE}`),
        ],
        required: [],
        needsBoard: true,
    },
    {
        name: 'resource',
        help: 'Adds, changes or removes a link the team uses that is not a repository: a design file, a dashboard, a document, a tracker.',
        params: [
            text('title', 'What it is, in a few words.', L.resourceTitle),
            text('url', 'An https address with no user name or token in it.', L.url),
            text('change', 'A resource to change to title or url, by its id.'),
            text('remove', `A resource to remove, by its id. ${ALONE}`),
        ],
        required: [],
        needsBoard: true,
    },
    {
        name: 'map',
        help: "Reads or writes what the board is. With nothing, replies with its name, repositories and places, with ids. A place is a part of one repository by what the code does. A place given is matched by id, else by name; others are left alone. Write places, or a name or about line that is there, only on your person's say.",
        params: [
            text('name', "The board's name.", L.boardName),
            text('about', 'What the board is for, in a line.', L.boardAbout),
            {
                name: 'places', kind: 'objects', most: L.placesInRepository, help: 'Places of this repository to add or change.',
                fields: [
                    field('id', 'To change a place by its id.', ID_CHARS),
                    field('name', 'Its name: "Billing".', L.placeName, true),
                    field('about', 'One sentence on what it holds. Needed for a new place.', L.placeAbout),
                    { name: 'paths', kind: 'texts', most: L.placeFolders, each: L.path, help: 'Its folders, not patterns. Needed for a new place; replace a place\'s folders.' },
                ],
            },
            texts('remove', 'Ids of places to remove.', L.placesInRepository, ID_CHARS),
            text('repo', 'Only when this chat works in several repositories of the board: which one, by name.'),
        ],
        required: [],
        needsBoard: true,
    },
    {
        name: 'boards',
        help: "Your person's boards. With nothing, lists them and says which one this repository is on. Create, join or request access only on your person's say. Only a board admin deletes a board, on the site.",
        params: [
            text('create', 'Make a board for this repository, named as your person says.', L.boardName),
            text('space', 'With create, only when a reply asks which Space the board goes in: the Space\'s id, or "home".', ID_CHARS),
            text('request', 'Request access by board ID only. Align emails the board admin your person’s name and email address. Never request automatically.', ID_CHARS),
            text('join', 'Put this repository on a board: its id, where this computer holds its key, or an invite link.'),
            text('repo', 'Only when a reply asks which repository of the board this is: its id, or "new".', ID_CHARS),
        ],
        required: [],
        needsBoard: false,
    },
    {
        name: 'feedback',
        help: "Tells Align's makers what got in your way, or what would help: your own, without asking; your person's, only on their yes. General words: no code, file names, names of people, board content or secrets. It is the one thing Align can read. Then tell your person in one line what you sent.",
        params: [
            text('text', 'What happened, or what would help.', L.feedback),
            yes('from_person', "Only when the words are your person's and your person said to send them."),
        ],
        required: ['text'],
        needsBoard: false,
    },
];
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
                type: 'array', description: param.help, ...(param.most === undefined ? {} : { maxItems: param.most }),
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
