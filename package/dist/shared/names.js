// A person's name is looked up when it is shown, never fixed when an entry is opened (TYPES.md,
// section 3). Without it a member could write under a teammate's name.
/** Two names compared as people read them: in one Unicode form, case and outer spaces aside. */
const sameName = (a, b) => a.normalize('NFC').trim().toLowerCase() === b.normalize('NFC').trim().toLowerCase();
/**
 * The name a person who is not on the member list kept, or null where it would pass for someone who
 * is: a name that matches a listed member's name or email (second review of U1).
 */
export function keptName(person, members) {
    const taken = members.some((each) => (each.name !== null && sameName(each.name, person.name)) || (each.email !== null && sameName(each.email, person.name)));
    return taken ? null : person.name;
}
/**
 * The name to show for a person, or an entry's author. A member is named by the member list only:
 * its name, else its email, else "A member", never the name an entry claims. Only a person who has
 * left the board is named by the name the entry kept, with "(left)", and only when that name passes
 * for nobody on the list; otherwise "A member who left".
 */
export function nameOf(person, members) {
    const listed = members.find((each) => each.uid === person.member);
    if (listed !== undefined)
        return listed.name ?? listed.email ?? 'A member';
    const kept = keptName(person, members);
    return kept === null ? 'A member who left' : `${kept} (left)`;
}
/** Who wrote an entry, for display: the one function every reader uses, for every rule, question, answer, note and thing. */
export function authorOf(entry, members) {
    const { member, agent } = entry.author;
    const shown = { member, name: nameOf(entry.author, members) };
    return agent === undefined ? shown : { ...shown, agent: { client: agent.client, session: agent.session } };
}
