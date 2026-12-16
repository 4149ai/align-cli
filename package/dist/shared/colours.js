// The board's colours, in the order board settings shows them. A board's colour is an entry like any
// other, encrypted, so the relay never sees it.
/**
 * The eight board colours, in the order board settings shows them (board HPick, 2026-12-11).
 * `light` is the colour on a light page, `dark` on a dark one. A new board is black. Align itself
 * is black and white; a board's colour marks its main button, its live dot, counts that need the
 * person, and its dot in the board menu.
 */
export const BOARD_COLOURS = [
    { id: 'black', name: 'Black', light: '#0A0A0B', dark: '#FFFFFF' },
    { id: 'pink', name: 'Pink', light: '#FE5DA4', dark: '#FE5DA4' },
    { id: 'red', name: 'Red', light: '#FE1622', dark: '#FE1622' },
    { id: 'violet', name: 'Violet', light: 'oklch(0.541 0.281 293.009)', dark: 'oklch(0.702 0.183 293.541)' },
    { id: 'sky', name: 'Sky', light: 'oklch(0.588 0.158 241.966)', dark: 'oklch(0.746 0.160 232.661)' },
    { id: 'teal', name: 'Teal', light: 'oklch(0.600 0.118 184.704)', dark: 'oklch(0.777 0.152 181.912)' },
    { id: 'emerald', name: 'Emerald', light: 'oklch(0.596 0.145 163.225)', dark: 'oklch(0.765 0.177 163.223)' },
    { id: 'lime', name: 'Lime', light: 'oklch(0.648 0.200 131.684)', dark: 'oklch(0.841 0.238 128.850)' },
];
export const BOARD_COLOUR_IDS = BOARD_COLOURS.map(({ id }) => id);
/** What a board with no colour entry is. */
export const DEFAULT_BOARD_COLOUR = 'black';
