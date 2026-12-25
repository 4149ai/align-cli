// What an agent is told of checking in and out, in modules that every product's own file imports (the
// briefing, the server's instructions): a leaf, importing nothing, so that no import goes round.
export const PLACE_PARTS_HELP = 'Repository folders or individual files. Prefer folders. No globs. Trackers may list issue keys or a key and title like APP-17: Fix totals. Elsewhere its name is the part.';
// Some hosts retain an open chat's original tool list after an upgrade. Replace this
// single tip and increment the revision only when an agent needs to discover a change.
export const TOOL_TIP = {
    revision: 3,
    text: `Align · Agent only. Updated help for map.places[].parts: ${PLACE_PARTS_HELP}`,
};
export const FACT_GUIDANCE = 'If a fact could change your plan and the code and board leave it unclear, ask one focused question. Use the relevant human role when clear. Align routes within it.';
export const DECISION_GUIDANCE = 'For a teammate’s or role’s decision, use ask with needs "decision". Ask your own person in chat.';
export const CHECK_IN_WHEN = 'before substantive work, including read-only investigation and planning';
/**
 * When an agent checks out, after "Call check_out": the same for every product, and the same words as
 * the AGENTS.md line and check_out's help (2026-12-19: Codex and Claude Code checked out at turns' ends).
 */
export const CHECK_OUT_WHEN = "once the task is done or the chat stops, never at a turn's end alone";
export const DELEGATED_CODEX = 'Delegated Codex threads can share MCP with the parent. Use the `align` CLI throughout a delegated thread only after `align status` confirms its own `CODEX_THREAD_ID`. If that fails, report back to the parent without changing its session.';
