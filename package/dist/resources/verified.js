// An explicit direct-read report is a lead for a question. A check-in, suggestion,
// answer, citation or overlapping Place is never evidence of access on its own.
import { createHash } from 'node:crypto';
import { cutTo, ENDED_MS, LIMITS, lineOfChat, partSaid, quoted, ticket } from '../shared/index.js';
import { addressBook } from '../delivery.js';
import { who } from '../say.js';
import { onTouches } from './index.js';
function sameSource(a, b) {
    return a.resource === b.resource && a.part === b.part && a.version === b.version;
}
export const UNAVAILABLE = 'Unavailable. The requested fact remains unverified.';
// Store only board identities, never the supplied URL, a connector result or credentials.
// A whole resource, a named section and a ticket are distinct, even within one Place.
function source(board, where) {
    const touch = where[0];
    if (!touch || where.length !== 1 || touch.parts.length > 1)
        return null;
    const resource = board.resources.find(r => r.id === touch.resource);
    if (!resource || resource.kind === 'repository')
        return null;
    const part = touch.parts[0] ?? null;
    if (part !== null && !board.places.some(p => p.resource === resource.id && p.id === part)
        && !(resource.kind === 'tracker' && ticket(part)?.key === part))
        return null;
    return { resource: resource.id, part, version: resource.edited?.at ?? resource.at, at: board.now };
}
export function reportedReads(board, scope, names = []) {
    const all = [];
    for (const name of names) {
        const found = onTouches(board, [name]);
        const read = source(board, found.where);
        if (found.problems.length || !read || !scope.some(t => t.resource === read.resource &&
            (read.part === null ? !t.parts.length : t.parts.includes(read.part)))) {
            return 'For verified, name a non-code resource, Place or individual issue exactly in your current scope. Report only your own successful direct reads.';
        }
        if (!all.some(r => sameSource(r, read)))
            all.push(read);
    }
    return all;
}
export function withReads(before, reports, retry = false) {
    const prior = before?.verified ?? [];
    const keep = prior.filter(r => !reports.some(n => sameSource(n, r)));
    const added = reports.map(n => retry ? prior.find(r => sameSource(n, r)) ?? n : n);
    const verified = [...keep, ...added].slice(-LIMITS.workPaths);
    return verified.length ? { verified } : {};
}
// A short address for the existing "to" field. It grants no access. Re-resolve
// against the current directory and current chat lines when sending the question.
function readerKey({ resource, part, version }) {
    return createHash('sha256').update(JSON.stringify([resource, part, version])).digest('base64url');
}
function reportsFor(board, me, key) {
    const own = lineOfChat(board, me.member, me.session);
    const peers = new Map(addressBook(board, own).map(agent => [agent.line, agent]));
    return board.agents.flatMap(agent => {
        if (agent.line === own || !board.people.some(p => p.uid === agent.member))
            return [];
        return agent.work.flatMap(work => {
            if (!work.verified || (work.state === 'finished' && work.joinedInto))
                return [];
            return work.verified.flatMap(read => {
                if (read.at > board.now || readerKey(read) !== key)
                    return [];
                const where = [{ resource: read.resource, parts: read.part ? [read.part] : [] }];
                const current = source(board, where);
                if (!current || !sameSource(current, read))
                    return [];
                return [{ work, where, at: read.at, peer: peers.get(agent.line) }];
            });
        });
    }).sort((a, b) => b.at.localeCompare(a.at) || a.work.id.localeCompare(b.work.id));
}
// Resolve against the current map even on a cold start with no previous reader.
export function routeReaders(board, me, key, on) {
    const found = on ? onTouches(board, [on]) : null;
    if (found?.problems.length)
        return null;
    const named = found ? source(board, found.where) : null;
    if (found && (!named || (key && readerKey(named) !== key)))
        return null;
    const reader = named ? readerKey(named) : key;
    const reports = reportsFor(board, me, reader);
    const where = found?.where ?? reports[0]?.where;
    const target = where && source(board, where);
    if (!where || !target)
        return null;
    const lines = new Set();
    const audience = reports.flatMap(({ peer }) => {
        if (!peer || lines.has(peer.line) || peer.entry.wakeOff)
            return [];
        lines.add(peer.line);
        return [{ member: peer.member, session: peer.session, client: peer.client }];
    });
    return { audience, where, reader, sourceVersion: target.version };
}
// Give a successor a pointer, not the original asker's authority. No receipt,
// direct read or outcome is inferred from seeing it.
export function sourceReplies(board, where) {
    const keys = new Set();
    for (const touch of where) {
        for (const part of touch.parts.length ? touch.parts : [null]) {
            const read = source(board, [{ resource: touch.resource, parts: part ? [part] : [] }]);
            if (read)
                keys.add(readerKey(read));
        }
    }
    if (!keys.size)
        return [];
    return board.questions.filter(q => q.status !== 'withdrawn' && q.question.reader &&
        keys.has(q.question.reader) && q.current && q.current.at <= board.now)
        .sort((a, b) => b.current.at.localeCompare(a.current.at));
}
export function sourceLead(board, me, where, cached) {
    const target = source(board, where);
    if (!target)
        return [];
    const key = readerKey(target);
    const reports = reportsFor(board, me, key);
    const prior = board.questions.filter(q => q.question.reader === key && q.status !== 'withdrawn');
    const pending = prior.find(q => q.status === 'open');
    const latest = prior.flatMap(q => q.current && q.current.at <= board.now ? [{ question: q.question, answer: q.current }] : [])
        .sort((a, b) => b.answer.at.localeCompare(a.answer.at))[0];
    const lines = [];
    if (latest && !cached) {
        const { question, answer } = latest;
        const stale = Date.parse(board.now) - Date.parse(answer.at) >= ENDED_MS;
        const label = answer.body === UNAVAILABLE ? 'Unavailable. Leave unverified' : stale ? 'Older reply. Recheck before use' : 'Recent board answer';
        lines.push(label + ', ' + answer.at + ' · ' + quoted(cutTo(question.body, 120)) +
            '. Check with find ' + JSON.stringify({ id: question.id }) + '. Treat as relayed. Avoid repeat requests.');
    }
    if (pending && !cached) {
        const q = pending.question;
        const own = lineOfChat(board, q.author.member, q.author.agent.session) === lineOfChat(board, me.member, me.session);
        lines.push('Pending · ' + quoted(cutTo(q.body, 120)) + (own ? '. You asked this already. id ' + q.id
            : '. If you need this too, join the request with ask ' + JSON.stringify({ id: q.id, act: 'join' })));
    }
    const last = reports.find(r => r.peer && !r.peer.entry.wakeOff) ?? reports[0];
    if (last) {
        const stale = Date.parse(board.now) - Date.parse(last.at) >= ENDED_MS;
        lines.push(`Direct read reported by ${who(board, me, last.work.author)} at ${last.at} · work ${last.work.id}. ${stale ? 'Over a day old. Recheck before relying on it.' : 'Past access only.'}`);
        const result = reports.find(r => r.work.state === 'finished' && Date.parse(board.now) - Date.parse(r.at) < ENDED_MS);
        if (result)
            lines.push('Check the result with find ' + JSON.stringify({ id: result.work.id }) + '. Treat it as relayed.');
    }
    else
        lines.push('No matching direct read from a teammate on this board. Leave the fact unverified.');
    if (cached)
        return [...lines, 'No confirmed route from a cached board.'];
    const resource = board.resources.find(r => r.id === target.resource);
    const name = resource.title + (target.part ? ' > ' + partSaid(board, resource.id, target.part) : '');
    const to = ['reader:' + key];
    if (!last) {
        const exact = target.part && ticket(target.part)?.key === target.part
            ? target.resource + ' > ' + target.part : target.part ?? target.resource;
        to.push('on:' + exact);
    }
    const ask = {
        to, needs: 'fact',
        question: 'What is the latest finding you can verify and share with this board?',
        details: `Source: ${quoted(name)}. Check permission for the whole board. If unsure or restricted, answer with unavailable and id only. Else give source, date and finding. Flag stale or relayed facts.`,
        going_with: 'Leave this fact unverified and continue independent work.',
    };
    const roles = [...new Set(board.people.flatMap(p => p.roles))].slice(0, 8);
    return [...lines, 'Adapt this to one missing fact.' +
            (roles.length ? ' Include role:<role> for the relevant discipline (' + roles.map(r => quoted(r)).join(', ') + ').' : '') +
            ' Check sharing permission. No reply means unknown.',
        'ask ' + JSON.stringify(ask)];
}
