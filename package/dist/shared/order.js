// The one order every reader puts ids, keys and times in: plain code units, as `<` and `>` compare
// strings. Never `localeCompare`, which a browser in another language may order differently from Node,
// so that two readers of one board could draw it in two orders.
/** Code-unit order: negative when `a` comes first, positive when `b` does, 0 when they are one. */
export const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** A name in alphabetical order, case aside, then by code units, so that the order is total. */
export const byName = (a, b) => byCode(a.toLowerCase(), b.toLowerCase()) || byCode(a, b);
