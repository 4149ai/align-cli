// What the relay stores. Everything here is readable by the service, so nothing
// here may describe what a team is working on. Unknown fields are refused.
import { bool, checkObject, count, list, matching, nullOr, oneOf, optional, required, text } from './check.js';
import { isBytes32, isId } from './ids.js';
import { LIMITS } from './limits.js';
import { LEVELS } from './types.js';
/** Choices on create or change. null means never erase. */
export const RETENTION_DAYS = [30, 60, 90, null];
export const DEFAULT_RETENTION_DAYS = 90;
export const isRetentionChoice = (value) => RETENTION_DAYS.some(days => days === value);
const time = (value) => {
    const toMillis = value?.toMillis;
    if (typeof toMillis !== 'function')
        return 'must be a stored time';
    return Number.isFinite(toMillis.call(value)) ? null : 'must be a stored time';
};
const hash = matching(isBytes32, '32 bytes as base64url');
export const uid = (value) => text(LIMITS.uid)(value) ?? (value.includes('/') ? 'must not contain a slash' : null);
/** A day, as the relay counts feedback and asks: UTC, as 2026-12-14. */
export const dayOf = (at) => at.toISOString().slice(0, 10);
const day = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? null : 'must be a day, as 2026-12-14');
export function validateUserDoc(value) {
    return checkObject({
        createdAt: required(time),
        lastSeenAt: required(time),
        recapZone: optional(text(64)),
        feedbackOff: optional(bool),
        feedbackDay: optional(day),
        feedbackCount: optional(count),
        slackDay: optional(day),
        slackCount: optional(count),
    }, value, 'refuse');
}
export function validateDeviceDoc(value) {
    const checked = checkObject({
        uid: required(nullOr(uid)),
        label: required(text(LIMITS.deviceLabel)),
        client: required(text(LIMITS.deviceClient)),
        code: required(nullOr(text(LIMITS.deviceCode))),
        codeExpiresAt: required(nullOr(time)),
        createdAt: required(time),
        lastUsedAt: required(nullOr(time)),
        agents: optional(list(agentName, LIMITS.agentsPerComputer)),
        agentsSeenAt: optional(list(millis, LIMITS.agentsPerComputer)),
        agentLabels: optional(list((value) => (value === '' ? null : computerName(value)), LIMITS.agentsPerComputer)),
    }, value, 'refuse');
    if (!checked.ok)
        return checked;
    const { agents = [], agentsSeenAt = [] } = checked.value;
    if (agents.length !== agentsSeenAt.length)
        return { ok: false, error: 'agentsSeenAt must have one time for each agent' };
    if (checked.value.agentLabels && checked.value.agentLabels.length !== agents.length) {
        return { ok: false, error: 'agentLabels must have one label for each agent' };
    }
    if (new Set(agents).size !== agents.length)
        return { ok: false, error: 'agents must not name an agent twice' };
    return checked;
}
/** An agent's name, as a linked computer's calls give it. */
export const agentName = (value) => visible(LIMITS.deviceClient)(value);
const millis = (value) => (Number.isSafeInteger(value) && value >= 0 ? null : 'must be a time in milliseconds');
export function validateMemberDoc(value) {
    return checkObject({ uid: required(uid), level: required(oneOf(...LEVELS)), joinedAt: required(time), recapEmails: optional(bool),
        recapSentThrough: optional(count), recapClaimUntil: optional(count) }, value, 'refuse');
}
export function validateRemovedDoc(value) {
    return checkObject({ uid: required(uid), removedAt: required(time) }, value, 'refuse');
}
export function validateCreateBoardBody(value) {
    return checkObject({
        boardId: required(matching(isId, '16 bytes as base64url')),
        accessTokenHash: required(hash),
        spaceId: optional(matching((s) => s === 'auto' || s === 'home' || isId(s), 'Space ID, home or auto')),
        retentionDays: required(oneOf(...RETENTION_DAYS)),
    }, value, 'drop');
}
export function validateAttemptsDoc(value) {
    return checkObject({ count: required(count), expiresAt: required(time) }, value, 'refuse');
}
/** Text a person reads before approving: no control, bidirectional or invisible characters. */
const visible = (max) => (value) => text(max)(value) ?? (/\p{C}/u.test(value) ? 'must hold only visible characters' : null);
export function validateStartLinkingBody(value) {
    return checkObject({
        deviceTokenHash: required(hash),
        label: required(visible(LIMITS.deviceLabel)),
        client: required(visible(LIMITS.deviceClient)),
    }, value, 'drop');
}
/** Letters and digits that are hard to mix up when read aloud or copied by hand. */
export const CODE_ALPHABET = '23456789BCDFGHJKMNPQRSTVWXZ';
const CODE = new RegExp(`^[${CODE_ALPHABET}]{${LIMITS.deviceCode}}$`);
/** Turns what a person typed, such as "khtn-4q2p", into a code, or null. */
export function readCode(typed) {
    if (typeof typed !== 'string' || typed.length > 40)
        return null;
    const code = typed.toUpperCase().replace(/[\s-]/g, '');
    return CODE.test(code) ? code : null;
}
/** KHTN4Q2P is shown as KHTN-4Q2P. */
export const showCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;
export function validateCodeBody(value) {
    return checkObject({ code: required(matching((code) => code !== null && readCode(code) === code, 'a code')) }, value, 'drop');
}
/**
 * A computer's name, as a person typed it on the site: the same limits as the name the computer
 * gives itself, and not only spaces. The relay keeps it without spaces at either end.
 */
const computerName = (value) => visible(LIMITS.deviceLabel)(value) ?? (value.trim() === '' ? 'must not be only spaces' : null);
export function validateApproveBody(value) {
    return checkObject({ code: required(matching((code) => code !== null && readCode(code) === code, 'a code')), label: optional(computerName) }, value, 'drop');
}
export function validateRenameComputerBody(value) {
    return checkObject({ label: required(computerName) }, value, 'drop');
}
export function validateRenameAgentBody(value) {
    return checkObject({ agent: required(agentName), label: required(nullOr(computerName)) }, value, 'drop');
}
