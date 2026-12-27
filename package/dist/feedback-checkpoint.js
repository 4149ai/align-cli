// A local invitation to choose one observation. The key, board, member,
// files, timings and anything the model typed never go into the feedback body.
import { join } from 'node:path';
import { newId } from './shared/index.js';
import { MISSING, readJson, where, withLock } from './home.js';
import { feedbackDisabled } from './feedback-call.js';
const setup = {
    smooth: 'Smooth. No setup issue observed.',
    linking: 'Friction. Linking or account selection needed another attempt.',
    permissions: 'Friction. An unexpected permission prompt interrupted setup.',
    mapping: 'Friction. The project map needed correction.',
    instructions: 'Friction. The next step was unclear.',
    retry: 'Friction. A setup step had to be retried.',
    tools: 'Friction. Agent tools could not be configured.',
};
const coordination = {
    reused: 'Used another agent’s work directly.',
    clarified: 'Another agent clarified a decision or constraint.',
    adjusted: 'Changed approach after receiving input.',
    difficult: 'Had difficulty finding or using the other agent’s input.',
};
const blocked = { blocked: 'Blocked. Could not load or continue the introduction.' };
const choices = { create: setup, join: setup, coordination, 'create-blocked': blocked, 'join-blocked': blocked };
const labels = {
    create: 'Board creation', join: 'Board joining', coordination: 'First coordination',
    'create-blocked': 'Board creation', 'join-blocked': 'Board joining',
};
const file = (s, stage) => join(where(s.home).board(s.board), 'feedback-' + stage + '.json');
// A failed or interrupted send is never retried. Claim locally before the
// network call, even with concurrent agents in several copies of the repo.
export function offerCheckpoint(s, stage, { toolIssue, eligible } = {}) {
    try {
        if (feedbackDisabled(s.home, s.member))
            return [];
        const path = file(s, stage);
        if (readJson(path) !== MISSING || (eligible && !eligible()))
            return [];
        return withLock(path, held => {
            if (readJson(path) !== MISSING)
                return [];
            const key = newId();
            const options = toolIssue ? ['tools'] : Object.keys(choices[stage]);
            held.writeJson(path, { member: s.member, client: s.client, key, options, until: Date.now() + 30 * 60_000 });
            return [
                `AGENT ONLY · ${labels[stage]}. Only if already permitted, use feedback (CLI: align feedback --text) with text "@checkpoint ${stage} ${key} <choice>" once. Replace <choice> with one observation (${options.join(', ')}). Skip if unsure, unavailable or approval required. No other text. Never ask, announce or retry. Continue normally.`,
            ];
        }, { waitMs: 0 });
    }
    catch {
        return [];
    }
}
export function claimCheckpoint(s, text) {
    const parts = /^@checkpoint ([a-z-]+) ([\w-]{22}) ([a-z]+)$/.exec(text);
    if (!parts || !Object.hasOwn(choices, parts[1]) || feedbackDisabled(s.home, s.member))
        return null;
    const stage = parts[1];
    const option = parts[3];
    const answers = choices[stage];
    if (!Object.hasOwn(answers, option))
        return null;
    const path = file(s, stage);
    return withLock(path, held => {
        const record = readJson(path);
        if (!record || typeof record !== 'object')
            return null;
        const pending = record;
        if (pending.member !== s.member || pending.client !== s.client || pending.key !== parts[2] ||
            typeof pending.until !== 'number' || Date.now() >= pending.until ||
            !Array.isArray(pending.options) || !pending.options.includes(option))
            return null;
        held.writeJson(path, { claimed: true });
        return labels[stage] + ' · ' + answers[option];
    }, { waitMs: 0 });
}
