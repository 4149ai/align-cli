// The board as it reads now, from its entries and its member list.
// Pure: no clock but the `now` it is given, and the same board whatever
// order the entries arrived in. The client's briefing and the site both read this, so they agree.
import { agentKey, deliveryIndex, keyOf, needsReply, receiptsFrom, waitsFor, waitsOn } from './delivery.js';
import { DEFAULT_BOARD_COLOUR } from './colours.js';
import { ENDED_MS, LIMITS } from './limits.js';
import { authorOf, nameOf } from './names.js';
import { byCode, byName } from './order.js';
import { ticket, heldWhere, placesByResource, placesOf, rulesFor, workMerged } from './kinds/index.js';
import { cameFrom, whoseAnswer } from './words.js';
/** An agent at work, or active without work, was heard from in the last ten minutes; one not heard from for a day has ended. */
const AT_WORK_MS = 10 * 60_000;
/** Newest by `changed`; of two at the same instant, the one whose id sorts first. */
export const newestFirst = (a, b) => byCode(b.changed, a.changed) || byCode(a.id, b.id);
/** First by `at`, which is what decides what counts where a limit counts things. */
const firstFirst = (a, b) => byCode(a.at, b.at) || byCode(a.id, b.id);
/** The words an edit carries, and nothing else: who wrote a thing, when and how stay the first entry's. */
function wordsOf(edit) {
    switch (edit.what) {
        case 'rule': return { body: edit.body, bearsOn: edit.bearsOn };
        case 'place': return { name: edit.name, about: edit.about, parts: edit.parts, was: edit.was };
        case 'resource': return { title: edit.title, address: edit.address };
    }
}
/** Any member’s agent can edit rules. Keep the writer/admin check for legacy site edits. */
export const mayEdit = (edit, thing, owner) => edit.what === thing.t && (thing.t !== 'rule' || edit.author.agent !== undefined
    || edit.author.member === thing.author.member || edit.author.member === owner);
/**
 * A member's own edit of a thing, which that member rewrites rather than writing another: "a member has
 * one `edit` of a thing at most and rewrites it". The newest, if a race left two.
 */
export const ownEdit = (entries, member, of) => entries.filter((entry) => entry.t === 'edit' && entry.of === of && entry.author.member === member).sort(newestFirst)[0];
/** `removed` counts on a place or a resource from any writer, and on a note from a person on the site. */
export const mayRemove = (removed, thing) => removed.what === thing.t && (thing.t !== 'note' || removed.author.agent === undefined) && !(thing.t === 'resource' && thing.kind === 'repository');
/**
 * A thing with the words of the newest edit of it from someone who may. A member's older edit never
 * counts over their newer, so the newest of all that may count is the one. `edits` are this thing's.
 */
function edited(thing, edits, owner, members) {
    let newest;
    for (const edit of edits)
        if (mayEdit(edit, thing, owner) && (newest === undefined || newestFirst(edit, newest) < 0))
            newest = edit;
    if (newest === undefined)
        return { ...thing, edited: null };
    // An edit's words replace the first entry's; a word the edit leaves out is gone: a repository's address,
    // or what a rule bears on, which is then all the work.
    const by = { ...authorOf(newest, members), at: newest.changed };
    const out = { ...thing, ...wordsOf(newest), edited: by };
    for (const [name, value] of Object.entries(out))
        if (value === undefined)
            delete out[name];
    return out;
}
/**
 * The answers that count toward a question's current answer: on it, not withdrawn, and not one in an
 * agent's own words from the asking chat, nor from a chat in its line (`lineOf`: the chats that carry
 * on from one another, after a `/clear`, are one asker).
 */
function answersThatCount(question, answers, lineOf) {
    const asker = lineOf(keyOf(question));
    return answers.filter((answer) => !answer.withdrawn && answer.parent === question.id &&
        !(whoseAnswer(answer) === 'agent' && answer.author.agent !== undefined && lineOf(keyOf(answer)) === asker));
}
/**
 * The accepts that count on a question, oldest first, the newest of them, and how many of the question's
 * accepts count for nothing. One counts from the chat that asked it or one in its line (`lineOf`: every
 * entry of a chat that carries on from another names its line), of the asker's account, naming an
 * answer that counts on that question (not withdrawn, not the asking line's own), or naming none: its
 * asker went on alone, with did. The client lets only the asking line write one (`mayAccept`).
 */
function choicesOf(question, answers, accepts, lineOf) {
    const named = new Set(answersThatCount(question, answers, lineOf).map(answer => answer.id));
    // Only the asking chat, or one that carries on from it, accepts: as the client refuses any other.
    const asker = lineOf(keyOf(question));
    const acceptances = accepts.filter(a => a.parent === question.id && (a.answer === undefined || named.has(a.answer)) && a.author.member === question.author.member && lineOf(keyOf(a)) === asker)
        .sort((a, b) => newestFirst(b, a));
    return { acceptances, accepted: acceptances.at(-1) ?? null, leftOut: accepts.length - acceptances.length };
}
/**
 * The replies an asker may make inside one question, saying why an answer does not settle it (the
 * owner, 2026-12-18: "Build the reply"). A first try, like `WIDENING`: change it after real use. Past
 * it the asker decides and carries on: it accepts an answer, or goes on with what it said it would.
 */
export const REPLIES_MOST = 2;
/**
 * The replies that count on a question: from the chat that asked it or one in its line, each naming an
 * agent's answer that counts there; the first `REPLIES_MOST`, oldest first. A person's answer takes none.
 */
function repliesOf(question, answers, replies, lineOf) {
    const asker = lineOf(keyOf(question));
    const agents = new Set(answersThatCount(question, answers, lineOf).filter((answer) => whoseAnswer(answer) === 'agent').map((answer) => answer.id));
    return replies.filter((each) => each.parent === question.id && agents.has(each.answer) && each.author.member === question.author.member && lineOf(keyOf(each)) === asker)
        .sort(firstFirst).slice(0, REPLIES_MOST);
}
/**
 * People take precedence. An explicit choice stands until replaced, even as new suggestions come in. An
 * agent's answer its asker replied to does not settle it, so it is not current unless accepted after all.
 */
export function currentAnswer(question, answers, lineOf, accepted, replies) {
    const those = answersThatCount(question, answers, lineOf);
    const repliedTo = new Set(replies.map((each) => each.answer));
    const newest = (words) => those.filter((answer) => whoseAnswer(answer) === words && (words === 'person' || !repliedTo.has(answer.id))).sort(newestFirst)[0];
    const person = newest('person');
    if (person !== undefined)
        return person;
    const since = accepted === null ? undefined : replies.find((each) => each.answer === accepted.answer && each.at > accepted.at);
    const chosen = accepted === null || since !== undefined ? undefined : those.find((answer) => answer.id === accepted.answer);
    return chosen ?? newest('agent') ?? null;
}
/** `ended`: how and when the asking line went on (the rule above), or null while it has not. */
function threadState(question, current, choice, people, members, ended) {
    if (question.withdrawn)
        return { status: 'withdrawn', authority: null, attention: null };
    // A person's answer settles it; else the asker's accept of an agent's answer, a decision too, as the
    // agents' agreement, which its asker going later does not undo.
    const human = current !== null && whoseAnswer(current) === 'person';
    const decision = current === null ? null : human ? current : choice?.answer === current.id ? choice : null;
    if (decision)
        return {
            status: 'settled', authority: human ? 'human' : 'agent', attention: null,
            decisionId: decision.id, answerId: current.id, settledBy: decision.author, settledAt: decision.at,
        };
    if (ended !== null)
        return { status: 'ended', authority: null, attention: null, how: ended.how, interim: ended.interim, endedAt: ended.at };
    if (!current) {
        const attention = waitsOn(question.asked, people, members, question.audience);
        // No matching reader or role is not a request to the whole board.
        if (question.sourceVersion && attention.on === 'everyone')
            attention.on = [];
        return { status: 'open', authority: null, attention };
    }
    return {
        status: 'discussing', authority: null,
        // A decision with an agent's answer still shows to its people, whose word overrules it; the asker may accept it meanwhile.
        attention: question.needs === 'decision' ? waitsOn(question.asked, people, members, question.audience) : { choose: keyOf(question) },
    };
}
export function threadLabel(thread) {
    switch (thread.status) {
        case 'withdrawn': return 'Withdrawn';
        case 'open': return 'Open';
        case 'discussing': return 'Discussing';
        case 'settled': return thread.authority === 'human' ? 'Settled · Human decision' : 'Settled · Agent agreement';
        case 'ended': return thread.how === 'source-answered' ? 'Answered after the session' : thread.how === 'source-changed' ? 'Source changed' : 'Went on';
    }
}
/**
 * Whether a question is asked of a person, by uid: it is open, it needs a decision, and the person is in
 * its audience, named, by a role they carry, by the board's routing, or as everyone. A question of fact,
 * to a person or a role, goes to those people's agents and never waits on the person. The one test, for
 * every reader: the briefing, the wake and the site (the coordinating session, after the site's review).
 */
export function askedOfPerson(thread, uid) {
    return (thread.status === 'open' || thread.status === 'discussing') && thread.question.needs === 'decision' && needsReply(thread) && waitsFor(thread.attention, uid);
}
export function outcomeOf(board, thread) {
    const { question } = thread;
    const agreed = (accepted) => {
        const answer = accepted?.answer === undefined ? undefined : thread.answers.find((each) => each.id === accepted.answer);
        return accepted === null || answer === undefined || whoseAnswer(answer) !== 'agent' ? null
            : { is: 'agreed', answer, accepted, agents: [keyOf(answer), keyOf(accepted)] };
    };
    switch (thread.status) {
        case 'withdrawn': return { is: 'withdrawn' };
        case 'ended': return { is: 'went-on', how: thread.how, interim: thread.interim, at: thread.endedAt };
        case 'open':
        case 'discussing': {
            const line = board.agents.find((each) => each.key === keyOf(question))?.line;
            const askerAtWork = board.agents.some((each) => each.line === line && (each.state === 'at work' || each.state === 'active'));
            return { is: 'open', askerAtWork, interim: question.goingWith ?? null };
        }
        case 'settled': {
            const answer = thread.current;
            if (thread.authority === 'agent')
                return agreed(thread.accepted);
            // What the agents had settled before the person's word, by the same rule just before it.
            const prior = thread.prior?.state;
            const before = prior === undefined ? null : prior.status === 'ended' ? { is: 'went-on', how: prior.how, interim: prior.interim, at: prior.endedAt }
                : prior.status === 'settled' && prior.authority === 'agent' ? agreed(thread.prior.accepted) : null;
            return { is: 'person', answer, by: answer.author.member, before };
        }
    }
}
export function agentState(entry, work, now) {
    if (entry === null || entry.ended)
        return 'ended';
    const since = Date.parse(now) - Date.parse(entry.changed);
    if (since >= ENDED_MS)
        return 'ended';
    if (since >= AT_WORK_MS)
        return 'quiet';
    // The hooks say "still here" at most every five minutes on any step (on-board.ts), so a chat at work
    // in its turn is heard from well within the window, whether or not it has checked in.
    return work.some((each) => each.state === 'working' || each.state === 'ready') ? 'at work' : 'active';
}
export const profileMember = (profile) => profile.t === 'member' ? profile.author.member : profile.forMember;
const rolesFromOf = (profile) => profile === undefined ? null : profile.t === 'member-roles' || profile.author.agent === undefined ? 'person' : profile.voice ?? 'agent';
// Updated clients reuse an ID only within the same voice, so a delayed
// estimate cannot overwrite an explicit choice. Older clients can still reuse
// the same ID across voices.
export const ownProfile = (entries, member, voice) => entries.filter((entry) => entry.t === 'member' && entry.author.member === member && rolesFromOf(entry) === voice).sort(newestFirst)[0];
function takesPrecedence(profile, before) {
    const voice = rolesFromOf(profile);
    if (voice !== rolesFromOf(before))
        return voice === 'person';
    return newestFirst(profile, before) < 0;
}
/** Reading and cleanup must agree. The newest explicit choice wins, including
 * a teammate's assignment or an empty list. Only fall back to estimates. */
export function currentProfiles(profiles) {
    const current = new Map();
    for (const profile of profiles) {
        const uid = profileMember(profile);
        const before = current.get(uid);
        if (!before || takesPrecedence(profile, before))
            current.set(uid, profile);
    }
    return current;
}
/** The things whose first entry is what they are: its blob is written once, and an edit changes it. */
const WRITTEN_ONCE = new Set(['rule', 'place', 'resource']);
/**
 * Whether an entry's blob was rewritten where it may not be: a thing, or a note,
 * or an accept or a reply, at all; an answer but to withdraw it. An intro, a question, work, a profile and the like are
 * rewritten by design.
 */
const rewritten = (entry) => entry.changed !== entry.at && (WRITTEN_ONCE.has(entry.t) || entry.t === 'note' || entry.t === 'notice' || entry.t === 'receipt' || entry.t === 'accept' || entry.t === 'reply' || (entry.t === 'answer' && entry.withdrawn !== true));
const firstOf = (things, most) => [...things].sort(firstFirst).slice(0, most);
// Other writers' references cannot be rewritten by a handoff. Follow only complete,
// same-member chains. A missing target or a cycle never redirects a reference.
function workRedirects(work) {
    const byId = new Map(work.map(w => [w.id, w]));
    const redirects = new Map();
    const invalid = new Set();
    for (const source of work) {
        const seen = new Set();
        let target = source;
        while (target?.state === 'finished' && target.joinedInto !== undefined && !redirects.has(target.id)) {
            if (seen.has(target.id) || invalid.has(target.id)) {
                target = undefined;
                break;
            }
            seen.add(target.id);
            target = byId.get(target.joinedInto);
            if (target?.author.member !== source.author.member)
                target = undefined;
        }
        for (const id of seen) {
            if (target)
                redirects.set(id, redirects.get(target.id) ?? target.id);
            else
                invalid.add(id);
        }
    }
    return redirects;
}
/** Each item under its key, in the order given. */
function grouped(items, key) {
    const out = new Map();
    for (const item of items) {
        const k = key(item);
        if (k === undefined)
            continue;
        const list = out.get(k);
        if (list === undefined)
            out.set(k, [item]);
        else
            list.push(item);
    }
    return out;
}
/**
 * The board as it reads now. `now` is the relay's time. Linear in the entries, but for the sorts: every
 * entry is put under its type once, and what hangs on another entry is grouped by it once and looked up.
 */
export function boardOf(entries, members, now) {
    let leftOut = 0;
    // Each entry under its type, and by id. A thing whose blob was rewritten is left out: kinds `rule`
    // and `board` are kept for good, so its `changed` moves only when its writer rewrote it, and what it
    // says then (another text, another voice, another source) is not what was first written.
    const byType = new Map();
    const all = new Map();
    for (const entry of entries) {
        if (rewritten(entry)) {
            leftOut += 1;
            continue;
        }
        const list = byType.get(entry.t);
        if (list === undefined)
            byType.set(entry.t, [entry]);
        else
            list.push(entry);
        all.set(entry.id, entry);
    }
    const of = (t) => (byType.get(t) ?? []);
    const owner = members.find((member) => member.level === 'owner')?.uid ?? null;
    const edits = of('edit');
    for (const edit of edits) {
        const thing = all.get(edit.of);
        if (thing === undefined || !isThing(thing) || !mayEdit(edit, thing, owner))
            leftOut += 1;
    }
    const editsOf = grouped(edits, (edit) => edit.of);
    const withEdits = (thing) => edited(thing, editsOf.get(thing.id) ?? [], owner, members);
    const gone = new Set();
    for (const removed of of('removed')) {
        const thing = all.get(removed.of);
        if (thing !== undefined && mayRemove(removed, thing))
            gone.add(removed.of);
        else
            leftOut += 1;
    }
    const present = (things) => things.filter((thing) => !gone.has(thing.id));
    const profiles = currentProfiles([...of('member'), ...of('member-roles')]);
    // In the order of their names, then account ids, so that the member list's own order changes nothing.
    const people = members.map((member) => {
        const profile = profiles.get(member.uid);
        return {
            uid: member.uid,
            name: nameOf({ member: member.uid, name: '' }, members),
            level: member.level,
            roles: profile?.roles ?? [],
            rolesFrom: rolesFromOf(profile),
            ...(profile?.t === 'member-roles' && { rolesSetBy: profile.author.member }),
        };
    }).sort((a, b) => byName(a.name, b.name) || byCode(a.uid, b.uid));
    // Resources, every kind: of two of one kind with the same address as first written, the earlier counts.
    // An edit changes a label and never makes another resource leave the board. A repository's id is
    // committed in its files, so it is never the one left out: of two resources with one address the
    // repository counts, and the first `LIMITS.resources` are counted after every repository.
    const everyResource = firstOf(present(of('resource')), Number.POSITIVE_INFINITY);
    const kept = [];
    for (const resource of [...everyResource.filter((each) => each.kind === 'repository'), ...everyResource.filter((each) => each.kind !== 'repository')]) {
        const address = resource.address;
        if (address !== undefined && kept.some((each) => each.address !== undefined && rulesFor(each.kind).sameAddress(each.address, address)))
            continue;
        kept.push(resource);
    }
    const repositories = kept.filter((each) => each.kind === 'repository');
    const counted = new Set([...repositories, ...kept.filter((each) => each.kind !== 'repository').slice(0, Math.max(0, LIMITS.resources - repositories.length))].map((each) => each.id));
    const resources = everyResource.filter((each) => counted.has(each.id)).map(withEdits);
    const placesByResourceId = grouped(present(of('place')), (place) => place.resource);
    const places = [];
    // One order of places everywhere: by resource, then name, then id, as Places draws them. A repository's
    // place holds paths, and one whose path the kind refuses is left out; every other kind's place is
    // its name, which is its one part.
    for (const resource of resources) {
        const here = [];
        const rules = rulesFor(resource.kind);
        const repository = resource.kind === 'repository';
        for (const place of firstOf(placesByResourceId.get(resource.id) ?? [], LIMITS.placesInResource)) {
            const now = withEdits(place);
            const parts = repository ? now.parts : resource.kind === 'tracker' ? [now.name, ...now.parts ?? []] : [now.name];
            if (parts === undefined || parts.some((part) => rules.partProblem(part, true) !== null)) {
                leftOut += 1;
                continue;
            }
            here.push({ ...now, parts, was: now.was ?? [] });
        }
        places.push(...here.sort((a, b) => byName(a.name, b.name) || byCode(a.id, b.id)));
    }
    const map = { resources, places };
    /** An entry's `where` held to the kinds of its resources; a touch that does not hold is left out. */
    const held = (entry) => {
        if (entry.where === undefined)
            return entry;
        const { where, leftOut: out } = heldWhere(entry.where, map);
        leftOut += out;
        if (where === null) {
            const { where: _gone, ...rest } = entry;
            return rest;
        }
        return out === 0 ? entry : { ...entry, where };
    };
    // Questions and what hangs on them. A child whose parent is not held is left out.
    const questionsById = new Map(of('question').map((question) => [question.id, question]));
    const answers = of('answer').filter((answer) => questionsById.has(answer.parent));
    const wants = of('want').filter((want) => questionsById.has(want.parent));
    const accepts = of('accept').filter((accept) => questionsById.has(accept.parent));
    const replies = of('reply').filter((reply) => questionsById.has(reply.parent));
    leftOut += of('answer').length - answers.length + of('want').length - wants.length + of('accept').length - accepts.length + of('reply').length - replies.length;
    const answersOf = grouped(answers, (answer) => answer.parent);
    const wantsOf = grouped(wants, (want) => want.parent);
    const acceptsOf = grouped(accepts, (accept) => accept.parent);
    const repliesTo = grouped(replies, (reply) => reply.parent);
    const notes = [...present(of('note'))].map((note) => held(note)).sort(firstFirst);
    const notesIn = new Map();
    for (const note of notes) {
        if (note.where === undefined)
            continue;
        for (const place of placesOf(note.where, map)) {
            if (place === null)
                continue;
            const list = notesIn.get(place);
            if (list === undefined)
                notesIn.set(place, [note]);
            else
                list.push(note);
        }
    }
    // Rules: a rule removed is a blob deleted, so what is here counts; the first hundred by `at`.
    let order;
    for (const each of of('rule-order'))
        if (order === undefined || newestFirst(each, order) < 0)
            order = each;
    const counting = firstOf(of('rule'), LIMITS.rulesThatCount);
    const countingById = new Map(counting.map((rule) => [rule.id, rule]));
    const rulesBeyond = of('rule').filter((rule) => !countingById.has(rule.id));
    const numbered = [];
    const placed = new Set();
    for (const id of [...(order?.rules ?? []), ...counting.map((rule) => rule.id)]) {
        const rule = countingById.get(id);
        if (rule === undefined || placed.has(id))
            continue;
        placed.add(id);
        numbered.push(rule);
    }
    const holding = {
        answers: new Map(answers.map((answer) => [answer.id, answer])),
        questions: questionsById,
        notes: new Map(notes.map((note) => [note.id, note])),
        members,
    };
    const rules = numbered.map((rule, i) => ({ ...withEdits(rule), number: i + 1, cameFrom: cameFrom(rule, holding) }));
    const newest = (t) => {
        let found;
        for (const each of of(t))
            if (found === undefined || newestFirst(each, found) < 0)
                found = each;
        return found;
    };
    // A piece of work whose every touch fails its kind is no work the board can place: left out, once.
    const work = of('work').flatMap((each) => {
        const { where, leftOut: out } = heldWhere(each.where, map);
        if (where === null) {
            leftOut += 1;
            return [];
        }
        leftOut += out;
        return [out === 0 ? each : { ...each, where }];
    });
    const chats = new Map();
    // A chat's line, from what it wrote: an `agent` entry's `after`, or the `line` any of its entries names.
    const before = new Map();
    for (const entry of [...of('agent'), ...of('notice'), ...of('question'), ...of('answer'), ...wants, ...accepts, ...replies, ...work]) {
        // Work carried on in another of its chat's (`joinedInto`) is that work's: no work of its own anywhere.
        if (entry.t === 'work' && 'joinedInto' in entry && entry.joinedInto !== undefined)
            continue;
        const agent = entry.author.agent;
        if (agent === undefined)
            continue;
        const key = agentKey(entry.author.member, agent.session);
        let chat = chats.get(key);
        if (chat === undefined) {
            chat = { member: entry.author.member, session: agent.session, entry: null, newest: null, work: [], began: entry.at, last: entry.changed };
            chats.set(key, chat);
        }
        const line = agent.line !== undefined && agent.line !== agent.session ? agent.line : undefined;
        if (line !== undefined)
            before.set(key, agentKey(entry.author.member, line));
        if (entry.t === 'agent') {
            if (chat.entry === null || newestFirst(entry, chat.entry) < 0)
                chat.entry = entry;
        }
        else if (chat.newest === null || newestFirst(entry, chat.newest) < 0)
            chat.newest = entry;
        if (entry.t === 'work')
            chat.work.push(entry);
        if (entry.at < chat.began)
            chat.began = entry.at;
        if (entry.changed > chat.last)
            chat.last = entry.changed;
    }
    // A chat that carries on from another (`after`, the same person's) is in its line: one asker.
    for (const [key, chat] of chats)
        if (!before.has(key) && chat.entry?.after !== undefined)
            before.set(key, agentKey(chat.member, chat.entry.after));
    const lineOf = (key) => {
        const seen = new Set([key]);
        let at = key;
        for (let next = before.get(at); next !== undefined && !seen.has(next); next = before.get(at)) {
            seen.add(next);
            at = next;
        }
        return at;
    };
    const agents = [...chats.entries()].sort(([a], [b]) => byCode(a, b)).map(([key, chat]) => {
        const mine = chat.work.sort(newestFirst);
        const state = agentState(chat.entry, mine, now);
        const open = state === 'ended' ? [] : mine.filter((each) => each.state === 'working' || each.state === 'ready');
        const newest = mine[0];
        // Only work that changed paths in a repository: a task that read, or was on a tracker alone, overlaps nothing.
        const changedFiles = newest?.where.some((touch) => touch.parts.length > 0 && map.resources.some((each) => each.id === touch.resource && each.kind === 'repository')) === true;
        const held = state !== 'ended' && open.length === 0 && newest?.state === 'finished' && newest.checkedOut === true && newest.movedOn !== true && changedFiles && !workMerged(newest) ? newest : null;
        const shown = open.length > 0 ? open : mine.slice(0, 1);
        const where = new Map();
        for (const each of shown) {
            for (const { resource, places: touched } of placesByResource(each.where, map)) {
                const here = where.get(resource) ?? new Set();
                for (const place of touched)
                    here.add(place);
                where.set(resource, here);
            }
        }
        return {
            key,
            line: lineOf(key),
            member: chat.member,
            session: chat.session,
            client: (chat.entry ?? chat.newest).author.agent.client,
            entry: chat.entry,
            state,
            work: mine,
            open,
            held,
            where: [...where].map(([resource, here]) => ({ resource, places: [...places.map((place) => place.id).filter((id) => here.has(id)), ...(here.has(null) ? [null] : [])] })),
            began: chat.began,
            last: chat.last,
        };
    });
    // "Used by": for each answer, the agents whose finished work used it.
    const usedBy = new Map();
    for (const each of work) {
        if (each.state !== 'finished' || each.used === undefined)
            continue;
        for (const id of each.used) {
            const users = usedBy.get(id) ?? new Set();
            users.add(keyOf(each));
            usedBy.set(id, users);
        }
    }
    const questions = [...of('question')].map((question) => held(question)).sort(newestFirst).map((question) => {
        const every = answersOf.get(question.id) ?? [];
        // Only new exact-source requests outlive their chat. Never reopen ordinary
        // questions or reassign a pending request to a replaced document or section.
        const touch = question.where?.[0];
        const resource = question.sourceVersion && touch ? resources.find(r => r.id === touch.resource) : undefined;
        const part = touch?.parts[0];
        const obsolete = question.sourceVersion !== undefined && (!resource || !touch ||
            (resource.edited?.at ?? resource.at) !== question.sourceVersion || touch.parts.length > 1 ||
            (part !== undefined && !(resource.kind === 'tracker' && ticket(part)?.key === part) &&
                !places.some(p => p.resource === resource.id && p.id === part)));
        // A reply and an edit can cross in flight: only answers to this wording can settle it.
        const mine = every.filter((answer) => !answer.withdrawn && answer.revision === question.changed).sort(newestFirst);
        const asker = lineOf(keyOf(question));
        const ofLine = (entry) => entry.author.member === question.author.member && lineOf(keyOf(entry)) === asker;
        const stillAsking = (wantsOf.get(question.id) ?? []).filter(ofLine);
        // The thread as it stood at a time, by its entries up to it: what it is now, and what it was just before a person's answer.
        const standing = (until) => {
            const upTo = (list) => (until === null ? list : list.filter((each) => each.changed < until));
            const answers = until === null ? mine : upTo(mine).filter((answer) => whoseAnswer(answer) !== 'person');
            const choices = choicesOf(question, answers, upTo(acceptsOf.get(question.id) ?? []), lineOf);
            const replied = repliesOf(question, answers, upTo(repliesTo.get(question.id) ?? []), lineOf);
            const current = currentAnswer(question, answers, lineOf, choices.accepted, replied);
            const at = until ?? now;
            // The asking line's acts on it, and the last of them.
            // The question counts at its last rewording, or where that came after, its first writing.
            const asked = { changed: until === null || question.changed < until ? question.changed : question.at, author: question.author };
            const acts = [asked, ...upTo((repliesTo.get(question.id) ?? []).filter(ofLine)), ...choices.acceptances, ...upTo(stillAsking)];
            const last = acts.reduce((newest, each) => (each.changed > newest.changed ? each : newest));
            const choice = choices.accepted;
            const quietAt = new Date(Date.parse(last.changed) + ENDED_MS).toISOString();
            const lastChat = agents.find((each) => each.key === keyOf(last));
            const carriedOn = [...before.values()].includes(keyOf(last));
            const said = lastChat?.entry?.ended === true && lastChat.entry.changed >= last.changed && lastChat.entry.changed <= at && !carriedOn ? lastChat.entry.changed : null;
            const ended = choice !== null && choice.answer === undefined && choice === last ? { how: 'went-on', at: choice.at, interim: choice.did ?? null }
                : obsolete ? { how: 'source-changed', at: resource?.edited?.at ?? question.changed, interim: null }
                    : question.sourceVersion && !current ? null
                        : question.sourceVersion && current && ((said !== null && said <= current.at) || quietAt <= current.at)
                            ? { how: 'source-answered', at: current.at, interim: question.goingWith ?? null }
                            : said !== null ? { how: 'chat-ended', at: said, interim: question.goingWith ?? null }
                                : quietAt <= at ? { how: 'quiet', at: quietAt, interim: question.goingWith ?? null }
                                    : null;
            return { ...choices, replied, current, state: threadState(question, current, choice, people, members, ended) };
        };
        const { accepted, acceptances, leftOut: notCounted, replied, current, state } = standing(null);
        leftOut += notCounted;
        const personAt = state.status === 'settled' && state.authority === 'human' ? current.at : null;
        const prior = personAt === null ? null : (({ state, accepted }) => ({ state, accepted }))(standing(personAt));
        // Agents that want it too: one a line, the asker's own line left out; each named by its earliest key.
        const wanting = new Map();
        for (const want of wantsOf.get(question.id) ?? []) {
            const key = keyOf(want);
            const line = lineOf(key);
            const held = wanting.get(line);
            if (line === asker)
                continue;
            if (!held || (byCode(key, keyOf(held)) || firstFirst(want, held)) < 0)
                wanting.set(line, want);
        }
        const first = every.reduce((at, answer) => (at === null || answer.at < at ? answer.at : at), null);
        return {
            question,
            answers: mine,
            ...state,
            acceptances,
            replies: replied,
            usage: new Map(mine.map(answer => [answer.id, [...(usedBy.get(answer.id) ?? [])].sort(byCode)])),
            current,
            accepted,
            prior,
            joins: [...wanting.values()].sort(firstFirst),
            wants: [...wanting.values()].map(keyOf).sort(byCode),
            usedBy: current === null ? [] : [...(usedBy.get(current.id) ?? [])].sort(byCode),
            places: placesOf(question.where, map),
            resources: (question.where ?? []).map((each) => each.resource),
            edited: !question.withdrawn && first !== null && question.changed > first,
        };
    });
    const notices = [...of('notice')].map((notice) => held(notice)).sort(newestFirst);
    const receipts = of('receipt');
    const receiptsKept = receiptsFrom(receipts);
    const deliveries = deliveryIndex({ questions, notices, agents, people, resources, places, receiptsFrom: receiptsKept }, receipts);
    // Keep explicit requests on each recipient's briefing until that agent answers.
    // Only the asker choosing a response or a human decision settles the thread.
    for (const thread of questions) {
        if (thread.status !== 'discussing' || thread.question.asked.to !== 'selected')
            continue;
        const pending = deliveries.get(thread.question.id)?.filter(r => r.stage !== 'Answered');
        if (pending?.length)
            thread.attention = { on: [...new Set(pending.map(r => r.member))], why: null };
    }
    return {
        workRedirects: workRedirects(work),
        deliveries,
        receiptsFrom: receiptsKept,
        now,
        owner,
        name: newest('board-name')?.text ?? null,
        about: newest('board-about')?.text ?? null,
        avatars: newest('board-avatars')?.style ?? 'robots',
        colour: newest('board-colour')?.colour ?? DEFAULT_BOARD_COLOUR,
        people,
        resources,
        places,
        rules,
        rulesBeyond,
        notices,
        questions,
        agents,
        notes,
        notesIn,
        setup: {
            projects: of('intro').filter(i => i.author.member === owner).sort(newestFirst).flatMap(i => i.step === 'project' ? [{ session: i.author.agent.session, repositories: i.repositories }] : []),
            connected: [...new Set(of('intro').flatMap(i => i.step === 'connection' && i.author.member === owner ? [i.resource] : []))].sort(),
        },
        intros: of('intro').filter(i => i.step !== 'connection' && i.step !== 'project').sort(firstFirst),
        leftOut,
    };
}
const isThing = (entry) => WRITTEN_ONCE.has(entry.t);
