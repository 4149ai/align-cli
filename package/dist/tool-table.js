// The ten tools, in one table (CLIENT-STATE.md, section 8; CHANGES.md, section 2.2). The server's
// schemas, the shell commands' arguments and the help are all made from it, so a tool and its shell
// twin cannot differ. The tools arrive with the pushes that build them (tools.ts says which are out);
// push U11 changes these words by what real agents get wrong. The set is the coordinating session's
// and is not yet agreed tool by tool.
import { LIMITS } from './shared/index.js';
const L = LIMITS;
const text = (name, help, most) => ({ name, kind: 'text', help, ...(most === undefined ? {} : { most }) });
const texts = (name, help, most, each) => ({ name, kind: 'texts', help, ...(most === undefined ? {} : { most }), ...(each === undefined ? {} : { each }) });
const references = texts('references', 'Keep the message short. Attach HTTPS links or GitHub shortcuts here (pr:42, commit:HEAD, commit:abc1234, branch:main, file:src/app.ts:12-18 at clean HEAD). Up to ' +
    L.references + ' links, ' + L.referenceChars + ' URL characters total.', L.references, L.referenceChars);
const yes = (name, help) => ({ name, kind: 'yes', help });
/**
 * The line of a post (2026-12-16): one plain sentence a person who has not seen the code can read.
 * Too long, or more than one line, is refused with what to do (`readGiven`). `whole`: the yes that says
 * these are a person's own words, which go on the board whole, up to `most` (the owner, 2026-12-16: "Exempt them").
 */
const lineOf = (name, help, whole) => ({ name, kind: 'text', help, most: whole?.most ?? L.line, line: L.line, ...(whole === undefined ? {} : { whole: whole.by }) });
/** The rest of a post, the same name and words on every tool; its limit is what the one field held, less the line. */
const details = (most) => text('details', 'More for the agent who acts on it, in Markdown.', most);
/** Said once, in each tool that writes a post, and in the instructions. */
export const LINE_AND_DETAILS = `Write each post as one plain line of at most ${L.line} characters, for a person who has not seen the code (no ids, hashes, branches or paths), and put anything more in details.`;
/** An id's length: 16 bytes in base64url. */
const ID_CHARS = 22;
const field = (name, help, most, needed) => ({ name, kind: 'text', help, ...(most === undefined ? {} : { most }), ...(needed ? { needed } : {}) });
export const TOOLS = [
    {
        name: 'check_in',
        help: 'Call before your first edit in a task: "I am starting this, in these files." The reply is the briefing: questions for your person, to put to your person first; who else is in these files; what must survive; questions for you; answers to your questions; questions asked before that match your intent; and what is new. Call it again when your paths change, and with state "ready" before you open a pull request.',
        params: [
            text('intent', 'What you are about to do, in one line.', L.intent),
            texts('paths', 'The files or folders you expect to change, relative to the repository root. Patterns are fine: "src/billing/**". Include files you may create.', L.workPaths, L.path),
            texts('shared', 'Things you will use that are not files, such as "staging-deploy" or "ios-simulator".', L.shared, L.sharedName),
            { name: 'state', kind: 'one-of', values: ['working', 'ready', 'recent'], help: '"recent" only for past work during setup. It does not open work. "ready" just before you open a pull request. Otherwise leave it out.' },
            text('repo', 'Only when this chat works in more than one repository of the board: which one, by name.'),
        ],
        required: ['intent', 'paths'],
        needsBoard: true,
    },
    {
        name: 'check_out',
        help: 'Before stopping, call with preview true alone to see outstanding requests. Answer facts or acknowledge notices first. Call when you stop: "I have stopped." Leave what a later change must not undo in keep, what the next agent on these files should know in notes, the ids of answers and notes you relied on in used, and what your person asked for that you did not do in not_done. ' + LINE_AND_DETAILS,
        params: [
            yes('preview', 'Show outstanding requests without closing work. Use alone.'),
            lineOf('summary', 'What you did and what is left, for whoever picks it up.'),
            details(L.summaryDetails),
            texts('keep', 'What a later change must not undo, in your person\'s terms. Example: "The gap above the total is deliberate."', L.keeps, L.keep),
            texts('notes', 'What the next agent on these files should know that the code does not show.', L.notes, L.note),
            texts('not_done', 'What your person asked for in this task that you did not do, or did differently: one plain line each. Say each to your person too.', L.notDone, L.line),
            texts('used', 'Answer and note ids you relied on. Using one eligible agent response on your own unsettled thread accepts it. Multiple responses from one thread record usage only.', L.used),
            text('pr_url', 'The pull request, if you opened one.', L.url),
            yes('merged', 'True once the work is merged.'),
        ],
        required: [],
        needsBoard: true,
    },
    {
        name: 'ask',
        help: 'Send a notice for awareness only. Use a question for a reply, or a conflict for competing claims. Put agent IDs in recipients. Acknowledge receipt with acknowledge alone. Ask a question when what you need is not settled by what you know: of a person, by name; of one person\'s agents; of a role; or of everyone. Give exactly one of recipients, person, agents_of, role or everyone, and say in going_with what you will do meanwhile; then carry on without waiting. The answer comes in the reply to a later call. The reply shows earlier questions that match: if one is the same, withdraw yours and join that one with same_as. Or join a question with same_as alone; change one of yours while it has no answer; or withdraw one. Your choice among agent replies stands until you accept a different answer or a person decides. To settle a conflict, choose the answer you follow: accept with the answer\'s id, and say in did, in one line, what you did with it; if it differs from what you went with, change your work first, and give changed true. An answer in a person\'s words holds with no accept; accepting it still says what you did. ' + LINE_AND_DETAILS,
        params: [
            lineOf('notice', 'Information only. Address active agents via recipients, agents_of, role or everyone.'),
            references,
            texts('recipients', 'One or more agent IDs from find with agents true. Each selected agent gets its own request for a reply to a question.', L.recipients, ID_CHARS),
            text('acknowledge', 'ID of a notice or question you received. This alone never answers or settles it.', ID_CHARS),
            lineOf('question', 'The question.'),
            details(L.questionDetails),
            text('source_a', 'For a conflict, give both sources and claims with the question. First source, such as a rule or path.', L.source),
            text('claim_a', 'What the first source says, in Markdown.', L.claim),
            text('source_b', 'Second conflicting source.', L.source),
            text('claim_b', 'What the second source says, in Markdown.', L.claim),
            text('person', 'Ask this member, by name.'),
            text('agents_of', 'Ask this member\'s agents, by the member\'s name. It waits on the member too.'),
            text('role', 'Ask whoever carries this role. When your person says a role decides something, ask the role, not the one person who carries it now.', L.role),
            yes('everyone', 'Ask everyone on the board.'),
            text('going_with', 'What you will do meanwhile.', L.goingWith),
            text('same_as', 'The id of a question already asked that is the same as yours.'),
            text('change', 'The id of a question of yours with no answer yet, to change it to the words in question and details.'),
            text('withdraw', 'The id of a question of yours that you no longer need answered.'),
            text('accept', 'The id of an answer to a question you asked, that you go with. Give did with it.'),
            text('did', 'With accept: what you did with the answer, in one line.', L.did),
            yes('changed', 'With accept: true when the answer made you change your work, or what you went with.'),
        ],
        required: [],
        needsBoard: true,
    },
    {
        name: 'answer',
        help: "Answers a question, by its id. A question of fact about the work: answer it from all you know, as your own answer. What your person wants: where a rule settles it, answer in your own words and give the rule's id in cites; otherwise put the question to your person, or leave it waiting. from_person true is only for words your person said to you in this chat, in answer to this question. Never guess at what a person wants. An answer is a new answer: to change one, give a new one, or withdraw yours. " + LINE_AND_DETAILS,
        params: [
            text('question', 'The id of the question.'),
            lineOf('answer', `The answer. Your person's words with from_person go whole, as said, up to ${L.answer} characters, without details.`, { by: 'from_person', most: L.answer }),
            details(L.answerDetails),
            yes('from_person', 'True only for words your person said to you in this chat, in answer to this question. Leave it out for your own answer, and for one that rests on a rule: give the rule in cites.'),
            references,
            texts('cites', 'The ids of rules this answer rests on.', L.cites),
            text('rule', "Only with from_person, and only when your person says this answer should hold for the whole board: the rule's words, which stand alone without the question. Say them back to your person first.", L.ruleText),
            text('withdraw', 'The id of an answer of yours to take back. Nothing else with it.'),
        ],
        required: [],
        needsBoard: true,
    },
    {
        name: 'find',
        help: 'Searches the board: by words, by kind, or for what is known about some files (the place they are in, its notes, who is in those files, what was asked there); or reads one thing by its id. Words, kind and paths can be given together; each narrows the rest.',
        params: [
            yes('agents', 'List available agent IDs and their work for addressing a notice or question. Use alone.'),
            text('words', 'What to look for: every word given must be in what is found.'),
            { name: 'kind', kind: 'one-of', values: ['questions', 'notices', 'rules', 'resources', 'notes', 'places', 'work'], help: 'Only this kind.' },
            texts('paths', 'Files or folders, for what is known about them.', L.workPaths, L.path),
            text('id', 'One thing, by its id.'),
        ],
        required: [],
        needsBoard: true,
    },
    {
        name: 'rule',
        help: "Adds, changes or removes a rule: a person's word that holds for the whole board, for every agent. Only as your person said, in your person's words: say the rule back to your person in one sentence and ask whether it goes on the board before you save it. Only a rule's writer and the board's owner change or remove it. To make one from an answer your person gave, give the answer's id in from, or use answer with rule.",
        params: [
            text('text', "The rule, in your person's words, standing alone: what holds, not the question it answered.", L.ruleText),
            text('from', 'The id of the answer or note it is made from, if any.'),
            text('change', 'The id of a rule to change to the words in text.'),
            text('remove', 'The id of a rule to remove. Nothing else with it.'),
        ],
        required: [],
        needsBoard: true,
    },
    {
        name: 'resource',
        help: 'Adds, changes or removes a link the team uses that is not a repository: a design file, a dashboard, a document, a tracker. With title and url, adds one; with change and its id, changes its title or url; with remove and its id, removes it.',
        params: [
            text('title', 'What it is, in a few words.', L.resourceTitle),
            text('url', 'Where it is: an https address, with no user name or token in it.', L.url),
            text('change', 'The id of a resource to change.'),
            text('remove', 'The id of a resource to remove. Nothing else with it.'),
        ],
        required: [],
        needsBoard: true,
    },
    {
        name: 'map',
        help: "Says what the board is, or reads it back. With nothing, replies with the map: the board's name, every repository and place, each with its id. Given name, about or places, writes them, then replies with what changed and with the map. A place is a part of one repository by what the code does, with its folders; it is matched to the one there by id, else by name in this repository, and changed; a place you do not give is left alone. Nothing is removed but what remove names. When a folder has moved, give the place its new folders: the old ones are kept as folders it used to have, so earlier work stays in its place. Write places on your person's say; write the board's name or about line only where there is none, or on your person's say.",
        params: [
            text('name', "The board's name.", L.boardName),
            text('about', 'What the board is for, in a line.', L.boardAbout),
            {
                name: 'places', kind: 'objects', most: L.placesInRepository, help: 'Places of this repository to add or change.',
                fields: [
                    field('id', 'A place that is there, to change it by its id. Leave it out to match by name, or to add one.', ID_CHARS),
                    field('name', 'Its name: "Billing".', L.placeName, true),
                    field('about', 'One sentence on what it holds, whose first words stand alone. Needed for a new place.', L.placeAbout),
                    { name: 'paths', kind: 'texts', most: L.placeFolders, each: L.path, help: 'Its folders, relative to the repository root: folders, not patterns. Needed for a new place. Given for a place that is there, they replace its folders.' },
                ],
            },
            texts('remove', 'The ids of places to remove.', L.placesInRepository, ID_CHARS),
            text('repo', 'Only when this chat works in more than one repository of the board: which one the places are in, by name.'),
        ],
        required: [],
        needsBoard: true,
    },
    {
        name: 'boards',
        help: 'Your person\'s Align boards. With nothing, lists them and says which one this repository is on. create makes a board for this repository, named as your person says; join puts this repository on a board, by its id where this computer holds its key, or by the invite link a teammate sent. Either links this computer first if it is not linked: the reply gives a code for your person, and you call boards again with the same arguments. The reply then says what to do next. Never make or join a board your person did not ask for. To delete a board, tell your person: only its owner can, on the site, under "Manage", "Delete this board".',
        params: [
            text('create', 'The new board\'s name, as your person says it.', L.boardName),
            text('join', 'A board\'s id this computer holds the key for, or an invite link.'),
            text('repo', 'Only when a reply asked which repository of the board this one is: its id, or "new" to add it as another.', ID_CHARS),
        ],
        required: [],
        needsBoard: false,
    },
    {
        name: 'feedback',
        help: "Tells Align's makers what got in your way, or what would make Align better for your work. Send your own when you have some, without asking; your person's words only on their yes. Say what happened in general words: leave out code, file names, people's names, the board's content and anything secret. It is the one thing Align sends that Align can read. Then tell your person in one line that you sent it and what it was about.",
        params: [
            text('text', 'What happened, or what would help.', L.feedback),
            yes('from_person', "True only when the words are your person's and your person said to send them."),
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
