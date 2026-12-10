/**
 * Geometry of the extra containers of the widget's message screens (login needed, nothing found, can't load...): the app logo
 * above a centred title, and a dimmer hint line under it. Pure constants, no imports, so both the server layout
 * (server/features/widget-layout.ts) and the Settings preview (widget-preview.ts) can use them.
 *
 * The logo is the Reddit Feed app icon (public/icon.svg, a 24 x 24 pixel-art Snoo): the lit cells cropped to their bounding box
 * (22 x 20) and scaled 3x with no smoothing, as a 4-bit greyscale PNG (66 x 60 px, full brightness on black). To regenerate it,
 * rasterise the icon's rectangles that way and base64 the PNG.
 */

export const LOGO_PNG_BASE64 =
	'iVBORw0KGgoAAAANSUhEUgAAAEIAAAA8BAMAAAAgUnFqAAAAMFBMVEUAAAAREREiIiIzMzNERERVVVVmZmZ3d3eIiIiZmZmqqqq7u7vMzMzd3d3u7u7///97EBgKAAAAmElEQVR42tWUSw7EIAxDn0ezh/ufEk7gWTAfUKlaqaHSZAexME6cwCxsk+wC8OAojhGaUIzpCJbnHrfPv3EBoQxViyrmzdVSLQsRyUCzViiLptbqEzFakl2wvTcyIVp8b18kKQNQJenvPbYKoa27iN9j9yHeva5d9zPf+8Cp9DiJ/TFQbfu8P9EUxVVsWGK/KLF9mRHFb8sXkrE9WcIGBqoAAAAASUVORK5CYII=';
export const LOGO_W = 66;
export const LOGO_H = 60;
/** Top of the logo on the 288 px canvas: logo, gap, title line and hint line are centred as one group. */
export const LOGO_Y = 85;
export const LOGO_NAME = 'logo';
export const LOGO_ID = 9;

/** The hint line is a text container of its own so it can be dimmer (textColor 2) than the title. It is 272 px wide, centred in the view. */
export const HINT_NAME = 'hint';
export const HINT_ID = 8;
export const HINT_W = 272;
/** Top of the hint container: its first line is the loading placeholder, the hint of a message is two lines down (176 px). */
export const HINT_Y = 122;
export const HINT_TEXT_COLOR = 2;
/** Blank lines in front of the hint of a message inside the hint container (122 + 2 * 27 = 176, right under the title line at 149). */
export const HINT_BLANKS = 2;

/** The title goes into post3 (top 14) after this many blank lines: 14 + 5 * 27 = 149, 4 px under the logo. */
export const TITLE_CONTAINER = 3;
export const TITLE_BLANKS = 5;

/** The two views: field suffix, container x and width. */
export const MESSAGE_VIEWS = {
	card: { suffix: '', x: 8, w: 336 },
	expanded: { suffix: 'Wide', x: 12, w: 552 },
} as const;
export type MessageView = keyof typeof MESSAGE_VIEWS;

export const hintX = (view: MessageView) => MESSAGE_VIEWS[view].x + (MESSAGE_VIEWS[view].w - HINT_W) / 2;
export const logoX = (view: MessageView) => MESSAGE_VIEWS[view].x + (MESSAGE_VIEWS[view].w - LOGO_W) / 2;
