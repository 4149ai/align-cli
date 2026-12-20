// align roles: "These are what I work in." Shell only, run at setup by the agent with the roles it can
// tell of its person (the coordinating session's ruling, 2026-12-14, which the owner may
// overrule), or by the person; after that they change them on the site. A question asked of a
// role waits on whoever carries it, so someone must. The rules are shared's (`rolesGiven`,
// `ownProfile`); this file writes the profile and says the reply.
import { SUGGESTED_ROLES, boardOf, newId, ownProfile, rolesCarried, rolesGiven, some } from './shared/index.js';
import { failed, isReply, openCall, readBoard } from './call.js';
import { authorFor } from './on-board.js';
import { put, withWritten } from './write.js';
import { saySteps } from './intro.js';
export const ROLES_HELP = `align roles
      What your person works in, and who carries what on the board.
align roles "engineering, product" [--from-person]
      Writes your person's roles, at most four: replaces the ones your person had. At setup, while you introduce
      yourself, those you can tell of your person, saved as your own account of them; after that, only on your
      person's say. --from-person only for roles your person told you: saved as their words. Never "owner":
      owning the board is not a role.
      Roles often used: ${SUGGESTED_ROLES.join(', ')}. Any word will do.`;
export async function roles(given, { product, cwd, ready, fromPerson = false }) {
    const wanted = given === undefined ? null : rolesGiven(given);
    if (wanted !== null && !wanted.ok)
        return { text: `NOT SAVED\n${wanted.why}\n\n${ROLES_HELP}`, ok: false };
    const call = await openCall({ tool: 'roles', product, cwd, from: 'shell', ...(ready && { ready }) });
    if (isReply(call))
        return call;
    const got = await readBoard('roles', call);
    if (isReply(got))
        return got;
    const { board, entries, members } = got;
    const { here } = call;
    const carried = (b) => {
        const all = rolesCarried(b.people);
        return all.length === 0 ? 'Nobody on the board carries a role yet.' : `Who carries what: ${some(all.map(({ role, people }) => `${role} (${some(people.map((each) => each.name), 4)})`), 12)}.`;
    };
    const mine = (b) => b.people.find((person) => person.uid === here.member)?.roles ?? [];
    if (wanted === null) {
        const now = mine(board);
        return { text: [`Your person carries ${now.length === 0 ? 'no role yet' : some(now, 4)}.`, carried(board), `Roles often used: ${SUGGESTED_ROLES.join(', ')}.`].join('\n'), ok: true };
    }
    if (got.asOf !== null)
        return { text: 'ALIGN COULD NOT BE REACHED\nThe roles were NOT SAVED: nothing is queued. Run align roles again later.', ok: false };
    try {
        // Human intent outranks agent output: roles in the person's own words, typed on the site or told
        // to an agent, are replaced only on the person's say. They stand, and the introduction goes on.
        if (!fromPerson && board.people.find((person) => person.uid === here.member)?.rolesFrom === 'person') {
            const now = mine(board);
            const introduced = now.length === 0 ? '' : await saySteps(call, { entries, members, board }, [{ step: 'roles' }]);
            return {
                text: [
                    `NOT CHANGED: your person set their roles themselves (${now.length === 0 ? 'no role' : some(now, 4)}). Change them only when your person tells you to, with --from-person and the roles they said.`,
                    carried(board),
                    ...(introduced === '' ? [] : ['', introduced]),
                ].join('\n'),
                ok: true,
            };
        }
        const profile = ownProfile(entries, here.member);
        const saved = await put(here, { t: 'member', id: profile?.id ?? newId(), author: await authorFor(here, call.chat), roles: wanted.roles, voice: fromPerson ? 'person' : 'agent' });
        const after = boardOf(withWritten(entries, [saved]), members, board.now);
        const now = mine(after);
        // Introducing itself, the agent has said its person's roles.
        const introduced = now.length === 0 ? '' : await saySteps(call, { entries: withWritten(entries, [saved]), members, board: after }, [{ step: 'roles' }]);
        return {
            text: [
                now.length === 0 ? 'Saved: your person carries no role now.' : `Saved: your person carries ${some(now, 4)}. ${fromPerson ? "They are saved as your person's words." : 'They are saved as your own account of them, until your person confirms or changes them on the site.'} A question asked of ${now.length === 1 ? 'that role' : 'one of these roles'} waits on your person too, and your person's agents are given it under QUESTIONS FOR YOU.`,
                carried(after),
                ...(introduced === '' ? [] : ['', introduced]),
            ].join('\n'),
            ok: true,
        };
    }
    catch (error) {
        return failed('roles', error);
    }
}
