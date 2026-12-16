// The stored types of the board, as docs/design/board-streamline/TYPES.md, sections 2 and 3, write
// them. What the relay stores and can read (section 2), then what is inside the ciphertext
// (section 3). The validators are in validate.ts; what a reader works out from these is in the
// files beside it.
// ---- Section 2: what the relay stores, and can read
export const LEVELS = ['owner', 'member'];
export const RELAY_KINDS = ['board', 'rule', 'question', 'agent', 'work', 'note'];
export const AVATAR_STYLES = ['robots', 'star-puffs', 'jellies', 'prisms'];
/**
 * A rule. `from` points at where its words came from and keeps only what must outlast what it points
 * at; it never copies an author (the owner, 2026-12-13). A rule made from an answer is its writer's
 * own answer, so the answer's author is the rule's.
 */
export const RULE_FILES = ['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'CONTRIBUTING'];
/** The default order in which setup fills the welcome sentence. */
export const INTRO_STEPS = ['agent', 'roles', 'places', 'now', 'board', 'rules'];
export const KIND_OF = {
    edit: 'board',
    removed: 'board',
    repository: 'board',
    'board-name': 'board',
    'board-about': 'board',
    'board-avatars': 'board',
    'board-colour': 'board',
    resource: 'board',
    member: 'board',
    place: 'board',
    'rule-order': 'board',
    rule: 'rule',
    notice: 'question',
    receipt: 'question',
    question: 'question',
    answer: 'question',
    want: 'question',
    accept: 'question',
    agent: 'agent',
    work: 'work',
    note: 'note',
    intro: 'note',
};
export const ENTRY_TYPES = Object.keys(KIND_OF);
