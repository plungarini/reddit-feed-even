import { HINT_ID, HINT_NAME, HINT_TEXT_COLOR, HINT_W, HINT_Y, LOGO_H, LOGO_ID, LOGO_NAME, LOGO_W, LOGO_Y, MESSAGE_VIEWS, hintX, logoX, type MessageView } from '../../src/shared/widget-logo';

/**
 * Source of truth for public/widget/layout.json (regenerate with `npm run widget:layout`; a test keeps the two in sync).
 *
 * The widget has no header or footer: the whole 288 px canvas is feed. Both views (card 352 px, expanded 576 px wide)
 * are made of the same seven text containers, bound to response fields in manifest.json (`postN` / `divN` for the card,
 * `postNWide` / `divNWide` for the expanded view). The names are historical: a container is just "a place text can start".
 *
 * A widget layout is static, but what it shows is not: 1..4 posts, one or two lines of title, a detail line or not. So the
 * containers do not map to posts. Instead each one starts its text at a different phase of the 27 px line grid (their tops
 * are 1, 5, 8, 14, 17, 20 and 23 px; every one runs down to the bottom edge, so text can start on any of its lines),
 * and `placeBlocks` (widget-place.ts) puts every block of text (a post: detail line + title line(s); in compact a title)
 * into the container and blank-line offset that lands closest to an even vertical distribution, with equal margins above
 * and below. A thin rule (`─` on a line of its own) sits in the middle of each gap that is big enough to hold one. The
 * text builder (widget-core.ts) does the placing for every response, so a post count, a wrapped title or a short title
 * only changes the text, never the layout.
 *
 * Besides the feed, the same layout shows the message screens (login needed, nothing found, can't load posts: see
 * src/shared/widget-message.ts): the app logo (an image container, `logo`) above a centred title that goes into one of the
 * seven containers, and a dimmer hint line in an eighth text container (`hint`, textColor 2). Both are empty while posts show, so
 * they cost nothing there: a response with posts sends `logo: ""` (which clears the image) and an empty `hint`.
 *
 * Lines are 27 px apart on the device (LVGL line height), containers may overlap (their backgrounds are transparent).
 */

/**
 * EXPERIMENT: container fields the widget docs do not list (paddingLength, borderWidth). The docs list only
 * id/name/x/y/width/height/content for text containers, so the Even app may ignore or reject these. To go back to the
 * documented fields only, set this to `false` and run `npm run widget:layout`. Nothing else depends on it.
 */
export const EXPERIMENTAL_ROW_STYLE = true;

/**
 * Thin rules between blocks of text (a `─` line in the gap, only where the gap is big enough). Set to `false` to leave
 * the gaps empty. Nothing in the layout changes: the rules are just text.
 */
export const EXPERIMENTAL_DIVIDERS = true;

/** The device font draws on a 27 px line (measured in the simulator). */
export const LINE_H = 27;
/** Height of the widget canvas. */
export const CANVAS_H = 288;

/** Container names (response fields, with `Wide` appended in the expanded view), top to bottom by `CONTAINER_TOPS`. */
export const CONTAINER_NAMES = ['post0', 'post1', 'post2', 'post3', 'div0', 'div1', 'div2'] as const;
/**
 * Top of each container, spread over one 27 px line (about 3-4 px apart) so some container starts a line within
 * 2 px of any y a block needs. Found by search over every block combination the builder can produce (see
 * tests/widget-place.test.ts for the quality bars).
 */
export const CONTAINER_TOPS: readonly number[] = [1, 5, 8, 14, 17, 20, 23];

/** Compact shows the posts setting plus this many titles, one block each, up to COMPACT_MAX_TITLES. */
export const COMPACT_EXTRA_TITLES = 2;
export const COMPACT_MAX_TITLES = 6;
/** Titles wrap to two lines (ellipsis on the second) when at most this many blocks are shown; more than that stay on one line. */
export const COMPACT_WRAP_MAX = 4;
export const DETAILED_WRAP_MAX = 3;

const rowStyle = () => (EXPERIMENTAL_ROW_STYLE ? { borderWidth: 0, paddingLength: 0 } : {});

function view(name: MessageView) {
	const { suffix, x, w } = MESSAGE_VIEWS[name];
	const posts = CONTAINER_NAMES.map((containerName, i) => ({
		containerID: i + 1,
		containerName: `${containerName}${suffix}`,
		xPosition: x,
		yPosition: CONTAINER_TOPS[i],
		width: w,
		height: CANVAS_H - CONTAINER_TOPS[i],
		...rowStyle(),
		content: '',
	}));
	// The eighth (last allowed) text container: the dimmer hint line of the message screens. Empty, so invisible, while posts show.
	const hint = {
		containerID: HINT_ID,
		containerName: `${HINT_NAME}${suffix}`,
		xPosition: hintX(name),
		yPosition: HINT_Y,
		width: HINT_W,
		height: CANVAS_H - HINT_Y,
		...rowStyle(),
		textColor: HINT_TEXT_COLOR,
		content: '',
	};
	// The app logo of the message screens: one shared bound field (`logo`), empty (no image) while posts show.
	const logo = { containerID: LOGO_ID, containerName: LOGO_NAME, xPosition: logoX(name), yPosition: LOGO_Y, width: LOGO_W, height: LOGO_H };
	const textObject = [...posts, hint];
	return { containerTotalNum: textObject.length + 1, textObject, imageObject: [logo] };
}

export const WIDGET_LAYOUT = { card: view('card'), expanded: view('expanded') };
