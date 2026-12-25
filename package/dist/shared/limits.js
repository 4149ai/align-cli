// Every limit, in one place. Text limits count JavaScript string length
// (UTF-16 code units), as the old limits do.
/** A chat ends after a day of silence. */
export const ENDED_MS = 24 * 60 * 60_000;
export const LIMITS = {
    ruleText: 280,
    rulesThatCount: 100,
    roles: 4,
    role: 24,
    placeName: 30,
    placeAbout: 140,
    placePaths: 20,
    placeWas: 20,
    path: 160,
    placesInResource: 20,
    resourceTitle: 60,
    url: 300,
    resources: 50, // every kind, repositories among them
    resourceKind: 24,
    touches: 5, // resources a piece of work, question, note or notice touches: the repository the paths are in and four more
    bearsOn: 5, // resources or places a rule bears on
    subjects: 3, // resources or places a question is asked of
    met: 10, // meetings kept on one piece of work
    ruleOrder: 120,
    recipients: 32,
    references: 4,
    referenceChars: 560, // combined ASCII URL length within the existing encrypted blob budget
    question: 500, // what a question's or notice's body may hold, as stored before 2026-12-16
    // The line of a post an agent writes since 2026-12-16 (a question, notice, answer or check-out
    // summary): one plain sentence. Its details hold the rest, and line and details together fit what
    // the one field held before, so a blob is no larger (`blob-sizes.test.ts`) and the relay is unchanged.
    line: 100,
    // A check-out's summary line is longer: every product's agents overshot 100 there (2026-12-18), and
    // its details are shorter by as much, so that the two still fit what the summary held.
    summaryLine: 200,
    questionDetails: 400,
    answerDetails: 900,
    summaryDetails: 300,
    source: 100,
    claim: 200,
    answer: 1000,
    goingWith: 200,
    did: 200, // what an agent did with the answer it accepted
    wherePaths: 5, // parts across all touches of a question, note or notice
    product: 24,
    model: 40,
    cites: 5,
    used: 10,
    intent: 200,
    recapWeeks: 14, // later check-in weeks on one work, covering the longest fixed retention window
    workPaths: 20, // parts across all touches of a piece of work
    summary: 500,
    keeps: 3,
    keep: 200,
    notes: 3,
    notDone: 3, // at check-out, what the person asked for that was not done (2026-12-16): each one line of `line`
    note: 300,
    members: 200,
    boardName: 60,
    boardAbout: 300,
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
 * `note`) makes room: its oldest blob goes (the writer's own oldest, where that writer holds a quarter
 * of the kind), so an agent is never refused a check-in because the board is old, which matters most
 * on a board set to keep things for good. The board's content (`rule`, `board`, `question`) is refused
 * instead, and the refusal says what to do. `receipt` is a trail whose oldest on the whole board goes,
 * whoever wrote it, so that every receipt gone is older than every receipt kept: that is what lets a
 * reader tell what was delivered once some are gone (`deliveredBefore`, delivery.ts). Why each
 * number: `rule`, the 100 that count and room for two writers at once; `board`, bounded by members
 * times things, since cleaning up deletes what no longer counts; `question`, questions, answers and
 * notices; `receipt`, one or two for each chat a post reaches: ten agents and twenty posts a day write
 * about 400 a day, so 5,000 is some two weeks there and longer on a quieter board, past which a post
 * counts as delivered and read, while every read of the board still opens them all; `agent`, two days
 * of chats; `work`, a person opening ten chats a day that each check in twice writes about 1,800 in
 * 90 days. Chosen as starting numbers.
 */
export const BLOBS_ON_BOARD = {
    rule: { most: 120, atLimit: 'refused' },
    board: { most: 1500, atLimit: 'refused' },
    question: { most: 5000, atLimit: 'refused' },
    receipt: { most: 5000, atLimit: 'oldest of all goes' },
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
    board: 29_000, // an edit of a place: twenty paths now and twenty it used to have
    rule: 6_000, // a rule made from an answer, with the question's words
    question: 40_000, // a conflict, its audience snapshot, interim plan and five touches
    receipt: 2_000,
    work: 42_000, // finished work, every field full: five repository touches, each with what git says, its own last commit and each own commit's patch id, and its meetings
    note: 7_000, // five touches
    agent: 3_000, // an agent entry by a chat that carries on from another: its line and `after`
};
/** How long a kind is kept: for good, the board's window, or two days from its last rewrite. A receipt is kept for the window, as the posts it is of are, and is never older than its post. */
export const KEPT = {
    board: 'for good',
    rule: 'for good',
    question: 'window',
    receipt: 'window',
    work: 'window',
    note: 'window',
    agent: 'two days',
};
/** The roles the site offers a person and setup hands an agent: a start, not a limit (owner, 2026-12-13). */
export const SUGGESTED_ROLES = ['engineering', 'design', 'product', 'marketing', 'copy', 'data', 'support'];
