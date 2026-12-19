// Only setup on the owner's board can copy rules from committed project instructions.
// Match committed text, never free-form agent prose. Resolve every candidate before writing.
import { LIMITS, RULE_FILES, newId } from './shared/index.js';
import { withoutSecrets } from './feedback-call.js';
import { authorFor } from './on-board.js';
import { git } from './paths.js';
import { sameWords } from './things.js';
import { put } from './write.js';
// Some projects lead a long bullet with a complete policy in bold, followed by
// its rationale. Allow that exact lead, never an arbitrary substring of a rule.
function instructions(line) {
    const whole = line.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, '');
    const lead = /^\*\*([^*]+[.!?])\*\*(?=\s|$)/.exec(whole);
    return lead ? [whole, lead[0], lead[1]] : [whole];
}
export async function importRules(here, chat, board, raw) {
    if (board.owner !== here.member)
        return 'Only the board admin can import repository rules during setup.';
    let given;
    try {
        given = JSON.parse(raw);
    }
    catch {
        return 'Expected a JSON array of file and text pairs.';
    }
    if (!Array.isArray(given) || given.length > LIMITS.rulesThatCount)
        return 'Give one array of at most 100 rules.';
    const sources = new Map();
    const batch = [];
    for (const item of given) {
        const file = RULE_FILES.find((name) => name === item?.file);
        if (!file || typeof item.text !== 'string')
            return 'Each rule needs an instruction file name and the exact instruction text.';
        if (!sources.has(file)) {
            const source = here.at === null ? '' : git(here.at.root, 'show', 'HEAD:' + file) ?? '';
            sources.set(file, new Set(source.split(/\r?\n/).flatMap(instructions)));
        }
        const text = item.text.trim();
        if (!text || text.length > LIMITS.ruleText || !sources.get(file).has(text) || withoutSecrets(text, here.home).took) {
            return 'Skipped import. Use a complete instruction line from HEAD without the bullet, or its complete bold opening statement. Keep the exact wording, up to 280 characters. Omit anything uncertain.';
        }
        if (board.rules.some((rule) => sameWords(rule.body, text)) || batch.some((rule) => sameWords(rule.text, text)))
            continue;
        batch.push({ file, text });
    }
    if (board.rules.length + batch.length > LIMITS.rulesThatCount)
        return 'The batch exceeds the board’s rule limit.';
    const author = await authorFor(here, chat);
    const saved = [];
    for (const { file, text } of batch) {
        saved.push(await put(here, { t: 'rule', id: newId(), author, body: text, from: { file } }));
    }
    return saved;
}
