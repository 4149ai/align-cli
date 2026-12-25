// The stored types of the board: what the relay stores and can read (docs/THREAT-MODEL.md, "What
// the relay can and cannot see"), then what is inside the ciphertext.
// The validators are in validate.ts; what a reader works out from these is in the
// files beside it.
//
// Adding to an entry: older clients stay in use (automatic updates can be off), and they drop a field
// they do not know, skip a whole entry of a type or with a value they do not know, and rewrite their
// own entries (agent, work, member) from the fields they know. Safe without a version step: a new
// entry type, or a new optional field that every reader does without and whose loss on an older
// client's rewrite harms nothing. Not safe: a required field, a new value of an existing field, a
// tighter limit, a changed meaning, or a field that must survive a rewrite (anything saying whose
// words another field holds). Those need the readers deployed first and `minimumSupported` raised
// (docs/DEPLOY.md), or a new entry type. Unknown fields are not carried through a rewrite on purpose:
// an older client would keep them unchanged beside a field it changed. docs/PLAN.md, "The board".
// ---- What the relay stores, and can read
// 'owner' is the legacy wire value for a board admin. The Space owns the board.
export const LEVELS = ['owner', 'member'];
export const RELAY_KINDS = ['board', 'rule', 'question', 'receipt', 'agent', 'work', 'note'];
// Entry schema, independent of the encryption format. The relay must still be able
// to read old records during cutover. Clients write and cache only the current version.
export const ENTRY_VERSION = 2;
export const AVATAR_STYLES = ['robots', 'star-puffs', 'jellies', 'prisms'];
/** The kinds of resource this client knows. A kind it does not know reads as plain (kinds/), so the list can grow. */
export const RESOURCE_KINDS = ['repository', 'tracker', 'document', 'design', 'site', 'other'];
/**
 * New rules are direct decisions or instruction file imports. Retain the source
 * of previously stored rules so readers can still attribute their words.
 */
export const RULE_FILES = ['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'CONTRIBUTING'];
// The receiver reports one main effect, never an amount of time or money.
export const IMPACTS = ['skipped-investigation', 'reused-work', 'changed-plan', 'prevented-conflict', 'avoided-question'];
/** The default order in which setup fills the welcome sentence. */
export const INTRO_STEPS = ['agent', 'roles', 'places', 'now', 'board', 'rules'];
export const KIND_OF = {
    edit: 'board',
    removed: 'board',
    'board-name': 'board',
    'board-about': 'board',
    'board-avatars': 'board',
    'board-colour': 'board',
    resource: 'board',
    member: 'board',
    'member-roles': 'board',
    place: 'board',
    'rule-order': 'board',
    rule: 'rule',
    notice: 'question',
    receipt: 'receipt',
    question: 'question',
    answer: 'question',
    want: 'question',
    accept: 'question',
    reply: 'question',
    agent: 'agent',
    work: 'work',
    note: 'note',
    intro: 'note',
};
export const ENTRY_TYPES = Object.keys(KIND_OF);
