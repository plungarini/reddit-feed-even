/**
 * Geometry of the widget's message screens (login needed, nothing found, can't load...): a centred title and a dimmer hint
 * line under it, vertically centred. Pure constants, no imports, so both the server layout (server/features/widget-layout.ts)
 * and the Settings preview (widget-preview.ts) can use them.
 */

/** The hint line is a text container of its own so it can be dimmer (textColor 2) than the title. It is 272 px wide, centred in the view. */
export const HINT_NAME = 'hint';
export const HINT_ID = 8;
export const HINT_W = 272;
/** Top of the hint container: its first line is the loading placeholder, the hint of a message is one line down (149 px). */
export const HINT_Y = 122;
export const HINT_TEXT_COLOR = 2;
/** Blank lines in front of the hint of a message inside the hint container (122 + 27 = 149). */
export const HINT_BLANKS = 1;

/** The title goes into post2 (top 8) after this many blank lines: 8 + 4 * 27 = 116, so title and hint sit in the middle of the canvas. */
export const TITLE_CONTAINER = 2;
export const TITLE_BLANKS = 4;

/** The two views: field suffix, container x and width. */
export const MESSAGE_VIEWS = {
	card: { suffix: '', x: 8, w: 336 },
	expanded: { suffix: 'Wide', x: 12, w: 552 },
} as const;
export type MessageView = keyof typeof MESSAGE_VIEWS;

export const hintX = (view: MessageView) => MESSAGE_VIEWS[view].x + (MESSAGE_VIEWS[view].w - HINT_W) / 2;
