// Every limit, in one place. Text limits count JavaScript string length
// (UTF-16 code units), as the old limits do.
export const LIMITS = {
    ruleText: 280,
    rulesThatCount: 100,
    roles: 4,
    role: 24,
    placeName: 30,
    placeAbout: 140,
    placeFolders: 20,
    placeWas: 20,
    path: 160,
    placesInRepository: 20,
    resourceTitle: 60,
    url: 300,
    resources: 50,
    repositoryUrl: 300,
    ruleOrder: 120,
    recipients: 32,
    references: 4,
    referenceChars: 560, // combined ASCII URL length within the existing encrypted blob budget
    question: 500, // what a question's or notice's body may hold, as stored before 2026-12-16
    // The line of a post an agent writes since 2026-12-16 (a question, notice, answer or check-out
    // summary): one plain sentence. Its details hold the rest, and line and details together fit what
    // the one field held before, so a blob is no larger (`blob-sizes.test.ts`) and the relay is unchanged.
    line: 100,
    questionDetails: 400,
    answerDetails: 900,
    summaryDetails: 400,
    source: 100,
    claim: 200,
    answer: 1000,
    goingWith: 200,
    did: 200, // what an agent did with the answer it accepted
    wherePaths: 5,
    product: 24,
    model: 40,
    cites: 5,
    used: 10,
    intent: 200,
    workPaths: 20,
    shared: 10,
    sharedName: 40,
    summary: 500,
    keeps: 3,
    keep: 200,
    notes: 3,
    notDone: 3, // at check-out, what the person asked for that was not done (2026-12-16): each one line of `line`
    note: 300,
    members: 200,
    boardName: 60,
    boardAbout: 300,
    repositoryName: 60,
    introAgent: 40,
    introNow: 60,
    introAnswer: 120, // an answer to a plain question of the app config
    feedback: 1000,
    feedbackPerAccount: 10,
    feedbackPerDay: 2000,
    feedbackDays: 365, // how long the relay keeps one
    clientVersion: 40, // the client's version, sent with feedback
    // The Slack ask.
    email: 254, // an email address, as the standard bounds it
    slackEmails: 20, // in one ask
    slackEmailsGiven: 100, // entries in one ask's list, refused by its length before any other work
    slackAsksPerAccount: 5, // in a day
    slackAsksPerDay: 500, // over every account, since an account is free to make
    slackDays: 90, // how long the relay keeps an ask
    pageBlobs: 500,
    pageBytes: 4 * 1024 * 1024,
    markerDays: 30,
    // An account's and a computer's, which the relay's documents hold (once the old limits.ts).
    boardsPerAccount: 20,
    computersPerAccount: 10,
    deviceLabel: 60, // a computer's name
    deviceClient: 30, // the agent product that linked it, and each agent that has called from it
    agentsPerComputer: 8,
    deviceCode: 8,
    uid: 128, // as the relay's documents hold it today
    memberName: 80, // a person's display name, on an author or an addressee
    session: 64, // a product's own id for a chat
    branch: 120,
    sha: 64,
};
/**
 * How many blobs of a kind a board holds, and what happens at the limit. A trail (`agent`, `work`,
 * `note`) makes room: its oldest blob goes, so an agent is never refused a check-in because the
 * board is old, which matters most on a board set to keep things for good. The board's content
 * (`rule`, `board`, `question`) is refused instead, and the refusal says what to do. Why each
 * number: `rule`, the 100 that count and room for two writers at once; `board`, bounded by members
 * times things, since cleaning up deletes what no longer counts; `question`, notices and receipts
 * included; `agent`, two days of chats; `work`, a person opening ten chats a day that each check
 * in twice writes about 1,800 in 90 days. Chosen as starting numbers.
 */
export const BLOBS_ON_BOARD = {
    rule: { most: 120, atLimit: 'refused' },
    board: { most: 1500, atLimit: 'refused' },
    question: { most: 5000, atLimit: 'refused' },
    agent: { most: 300, atLimit: 'oldest goes' },
    work: { most: 8000, atLimit: 'oldest goes' },
    note: { most: 4000, atLimit: 'oldest goes' },
};
/**
 * The most characters one blob of a kind may hold, as base64url. Worked out from the largest entry
 * each type allows (every field at its limit, in the characters that take the most bytes), encrypted,
 * and rounded up to the next thousand: `blob-sizes.test.ts` builds those entries and holds these
 * numbers to them, so a limit above cannot be raised past what a blob carries without that test
 * failing.
 */
export const BLOB_CHARS = {
    board: 28_000, // an edit of a place: twenty folders now and twenty it used to have
    rule: 5_000, // a rule made from an answer, with the question's words
    question: 39_000, // a conflict, its audience snapshot, interim plan and paths
    work: 22_000, // finished work, every field full
    note: 6_000,
    agent: 2_000,
};
/** How long a kind is kept: for good, the board's window, or two days from its last rewrite. */
export const KEPT = {
    board: 'for good',
    rule: 'for good',
    question: 'window',
    work: 'window',
    note: 'window',
    agent: 'two days',
};
/** The roles the site offers a person and setup hands an agent: a start, not a limit (owner, 2026-12-13). */
export const SUGGESTED_ROLES = ['engineering', 'design', 'product', 'marketing', 'copy', 'data', 'support'];
