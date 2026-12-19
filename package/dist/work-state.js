export const isOpen = (work) => work.state === 'working' || work.state === 'ready';
// The local pointer can lag a successful board write. Recover only from this member's
// exact session. Check-in, preview and checkout must choose the same anchor.
export function currentWork(board, member, session, id) {
    const mine = board.agents.find(agent => agent.member === member && agent.session === session)?.work;
    return mine?.find(work => work.id === id && isOpen(work)) ?? mine?.find(isOpen);
}
// A partial claim still owns the recorded commits. It is never ready to open a PR.
export function workState(requested, where, blocked = false) {
    return requested && !blocked && where.some(t => t.repository?.readySha)
        && where.every(t => !t.repository || t.repository.readySha) ? 'ready' : 'working';
}
