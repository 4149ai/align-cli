/** The lines every section with something gets, in turn, before any section takes more. */
const FIRST_LINES = 2;
/** An item as the briefing gives it: its first line marked, the rest beneath it. */
const itemSaid = (line) => `${line.split('\n').map((each, j) => (j === 0 ? `  - ${each}` : `  ${each}`)).join('\n')}\n`;
/** A group's heading above a line, where the line before it is not in the same group. */
const groupAbove = (section, i, before) => {
    const group = section.groups?.[i];
    return group === undefined || (before >= 0 && section.groups[before] === group) ? '' : `  ${group}\n`;
};
/** A section's name, without the words under its heading: what a section none of whose lines fit says. */
const sectionName = (title) => title.split('\n')[0].split(' · ')[0];
/**
 * Sections joined, within the budget; what does not fit is counted. A `whole` section is given all of
 * itself first. Then every section with something gets its first FIRST_LINES lines, one round at a
 * time, before any section takes more; then each, in order, takes what fits up to its `most`. Every
 * line that is said is charged to the budget, the counts too: where the text runs over, the lines
 * taken last are let go first. A section none of whose lines are said is one line, its name and how
 * many more, where it says how to get them, and nothing where it cannot. Returns the ids of the lines
 * shown and of those cut, where a section names them.
 */
export function laidOut(sections, budget) {
    const live = sections.filter((section) => section.title !== '' && (section.lines.length > 0 || section.after !== undefined));
    const taken = new Map(live.map((section) => [section, section.lines.map(() => false)]));
    const last = new Map(live.map((section) => [section, -1]));
    // What was taken, in order, but what a whole section must say: let go from the end when the text runs over.
    const order = [];
    let size = 0;
    const take = (section, i) => {
        if (i >= Math.min(section.lines.length, section.whole ? Infinity : section.most ?? Infinity) || taken.get(section)[i])
            return;
        const before = last.get(section);
        const cost = (before < 0 ? section.title.length + 2 : 0) + groupAbove(section, i, before).length + itemSaid(section.lines[i]).length;
        if (!section.whole && size > 0 && size + cost > budget)
            return;
        taken.get(section)[i] = true;
        last.set(section, i);
        if (!section.whole)
            order.push([section, i]);
        size += cost;
    };
    for (const section of live)
        if (section.whole)
            section.lines.forEach((_, i) => take(section, i));
    for (let round = 0; round < FIRST_LINES; round++)
        for (const section of live)
            take(section, round);
    for (const section of live)
        for (let i = FIRST_LINES; i < section.lines.length; i++)
            take(section, i);
    const said = (section) => {
        if (!taken.has(section))
            return '';
        const { title, lines, rest, after } = section;
        const hidden = lines.flatMap((_, i) => (taken.get(section)[i] ? [] : [i]));
        const how = typeof rest === 'function' ? rest(hidden) : rest;
        const more = hidden.length === 0 ? '' : `${hidden.length} more did not fit${how ? `: ${how}` : '.'}`;
        if (hidden.length === lines.length && after === undefined)
            return how === undefined ? '' : `${sectionName(title)} · ${more}\n\n`;
        let text = `${title}\n`;
        let before = -1;
        lines.forEach((line, i) => {
            if (!taken.get(section)[i])
                return;
            text += groupAbove(section, i, before) + itemSaid(line);
            before = i;
        });
        if (after !== undefined)
            text += `  ${after}\n`;
        if (more !== '')
            text += `  (${more})\n`;
        return `${text}\n`;
    };
    const parts = new Map(sections.map((section) => [section, said(section)]));
    let total = [...parts.values()].reduce((sum, part) => sum + part.length, 0);
    // The first line taken stays, as it always has: one line is said, however long.
    while (total > budget && order.length > 1) {
        const [section, i] = order.pop();
        taken.get(section)[i] = false;
        total -= parts.get(section).length;
        parts.set(section, said(section));
        total += parts.get(section).length;
    }
    const shown = [];
    const cutIds = [];
    for (const section of live)
        section.ids?.forEach((id, i) => {
            if (id !== undefined)
                (taken.get(section)[i] ? shown : cutIds).push(id);
        });
    const text = sections.map((section) => parts.get(section));
    return { text: text.join(''), parts: text, shown, cut: cutIds };
}
