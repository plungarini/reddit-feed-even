import { G2_FONT_GLYPHS, G2_FONT_KERN } from './g2-font';
import { DEFAULT_REGION } from './regions';
import { HINT_NAME, HINT_TEXT_COLOR, HINT_W, HINT_Y, LOGO_H, LOGO_W, LOGO_Y, hintX, logoX, MESSAGE_VIEWS } from './widget-logo';
import { placeBlocks, placementTexts } from './widget-place';
import type { WidgetDetail, WidgetSettings } from './widget-settings';

/**
 * Pure model behind the settings "Preview" of the glasses widget. It mirrors what the server builds
 * (server/features/widget-core.ts: blocks of text placed into seven containers, no header or footer) and draws the same
 * containers as public/widget/layout.json. The server stays the source of truth; tests compare the rectangles with
 * layout.json and the rendered text with buildWidgetData.
 */

/** Usable text width in px inside a post row (container width minus a 24 px safety margin (the width estimate runs about 3% low); rows have no padding), per view. */
export const CARD_ROW_PX = 312;
export const WIDE_ROW_PX = 528;
/** Container widths in px (a rule line is as wide as its container). */
export const CARD_BOX_PX = 336;
export const WIDE_BOX_PX = 552;
const PX_SAFETY = 0.97;

/** Approximate advance width of one glyph of the proportional 20 px font (mirror of glyphPx in server/features/widget-core.ts). */
export function glyphPx(char: string): number {
	if (char === ' ') return 5;
	if (char >= '─' && char <= '╿') return 20; // box drawing (divider rule): 20 px advance, measured in the simulator
	if (char === '↑') return 14;
	if (char === '·') return 5;
	if ("il.,'`:;!|()[]jtfrI/".includes(char)) return char === 't' || char === 'f' || char === 'r' ? 7 : 5;
	if ('mwMW'.includes(char)) return char === 'm' || char === 'w' ? 14.5 : 17.5;
	if (/[A-Z]/.test(char)) return 11.8;
	if (/[0-9]/.test(char)) return 10.3;
	const code = char.codePointAt(0) ?? 0;
	if (code >= 0x2e80) return code === 0x25b2 || code === 0x25cf ? 12 : 20;
	if (/[a-z]/.test(char)) return 9.6;
	return 10.5;
}

export function textPx(text: string): number {
	let total = 0;
	for (const char of text) total += glyphPx(char);
	return total;
}

/** The device font draws on a 27 px line pitch (LVGL line height), measured in the simulator. */
export const LINE_PX = 27;

// ---- the device font, drawn glyph by glyph (see ./g2-font.ts: captured from the simulator, advances and kerning from @evenrealities/pretext) ----

const PLACEHOLDER_ADV = 4; // the firmware's advance for a glyph it does not have
const kernTable = new Map<string, number>();
for (const [delta, pairs] of Object.entries(G2_FONT_KERN)) for (let i = 0; i + 1 < pairs.length; i += 2) kernTable.set(pairs.slice(i, i + 2), Number(delta));

/** Exact advance in px of `char` when followed by `next` (the device rounds each advance to whole pixels, kerning included). */
export function g2Advance(char: string, next = ''): number {
	const glyph = G2_FONT_GLYPHS[char];
	const base = glyph ? (glyph[0] as number) : (char.codePointAt(0) ?? 0) >= 0x2e80 ? 20 : PLACEHOLDER_ADV;
	return base + (next ? (kernTable.get(char + next) ?? 0) : 0);
}

/** Exact width in px of `text` on one line, as the device lays it out (the server's textPx is a safety-margined estimate of this). */
export function g2TextPx(text: string): number {
	const chars = Array.from(text);
	return chars.reduce((sum, ch, i) => sum + g2Advance(ch, chars[i + 1]), 0);
}

/** The visible grey steps of the display (index = step, 0 = off), as measured in the simulator (green channel 0..255). */
export const GREY_LADDER = [0, 96, 131, 157, 179, 197, 214, 230, 244, 255];
/** What a glyph pixel of step 0..9 becomes at layout textColor 0..4 (4 = default): the colour drops the whole ladder, measured in the simulator. */
const TEXT_COLOR_STEPS: number[][] = [
	[0, 0, 0, 0, 0, 1, 1, 1, 1, 2],
	[0, 0, 1, 1, 1, 2, 2, 3, 3, 4],
	[0, 0, 1, 1, 2, 3, 3, 4, 4, 5],
	[0, 0, 1, 2, 3, 4, 4, 5, 6, 7],
	[0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
];
/** Green channel (0..255) of a glyph pixel of brightness `step` 1..9 in text of the layout textColor (undefined = default). */
export const pixelGrey = (step: number, textColor?: number): number => GREY_LADDER[TEXT_COLOR_STEPS[textColor === undefined ? 4 : Math.max(0, Math.min(4, textColor))][step]];

/** A horizontal run of equally bright pixels. `level` is the brightness step 1..9 (9 = full). */
export interface PixelRun {
	x: number;
	y: number;
	w: number;
	level: number;
}

const glyphRuns = new Map<string, PixelRun[]>();
/** Pixel runs of one glyph relative to its pen position and the top of its line. */
function runsOf(char: string): PixelRun[] {
	const cached = glyphRuns.get(char);
	if (cached) return cached;
	const runs: PixelRun[] = [];
	const glyph = G2_FONT_GLYPHS[char];
	if (glyph && glyph.length > 4) {
		const [, ox, oy, width, packed] = glyph as [number, number, number, number, string];
		const cells: number[] = [];
		for (const code of packed) {
			if (code >= 'a') for (let n = code.charCodeAt(0) - 102; n > 0; n--) cells.push(0);
			else cells.push(Number(code));
		}
		for (let i = 0; i < cells.length; ) {
			const level = cells[i];
			const col = i % width;
			let len = 1;
			while (level && col + len < width && cells[i + len] === level) len++;
			if (level) runs.push({ x: ox + col, y: oy + Math.floor(i / width), w: len, level });
			i += len;
		}
	}
	glyphRuns.set(char, runs);
	return runs;
}

/** Pixel runs of the lines of a container's text (`\n` separated), relative to the container's inner top left. */
export function layoutText(text: string): PixelRun[] {
	const out: PixelRun[] = [];
	text.split('\n').forEach((line, row) => {
		const chars = Array.from(line);
		let pen = 0;
		chars.forEach((ch, i) => {
			for (const run of runsOf(ch)) out.push({ x: pen + run.x, y: row * LINE_PX + run.y, w: run.w, level: run.level });
			pen += g2Advance(ch, chars[i + 1]);
		});
	});
	return out;
}

// ---- layout (same containers as public/widget/layout.json) ----
export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface ContainerBox extends Rect {
	/** Container name in layout.json (bound to the response field of the same name). */
	name: string;
	borderWidth: number;
	/** 0..15 (16 greys). */
	borderColor: number;
	borderRadius: number;
	paddingLength: number;
	/** 0..15, undefined = the default (full brightness). */
	textColor?: number;
}

export type PreviewView = 'card' | 'expanded';

export interface ViewLayout {
	width: number;
	height: number;
	/** The seven post containers and the dim hint container (last), in layout.json order. */
	boxes: ContainerBox[];
	/** The logo image container of the message screens. */
	logo: Rect;
}

/** Geometry of public/widget/layout.json (see server/features/widget-layout.ts for how it works). */
export const CANVAS_H = 288;
export const CONTAINER_NAMES = ['post0', 'post1', 'post2', 'post3', 'div0', 'div1', 'div2'] as const;
export const CONTAINER_TOPS: readonly number[] = [1, 5, 8, 14, 17, 20, 23];
/** Compact shows the posts setting plus this many titles (up to COMPACT_MAX_TITLES); titles wrap to two lines up to the *_WRAP_MAX blocks. */
export const COMPACT_EXTRA_TITLES = 2;
export const COMPACT_MAX_TITLES = 6;
export const COMPACT_WRAP_MAX = 4;
export const DETAILED_WRAP_MAX = 3;

function buildView(view: PreviewView): ViewLayout {
	const { suffix, x, w } = MESSAGE_VIEWS[view];
	const flat = { borderWidth: 0, borderColor: 0, borderRadius: 0, paddingLength: 0 };
	const posts: ContainerBox[] = CONTAINER_NAMES.map((name, i) => ({ name: `${name}${suffix}`, x, y: CONTAINER_TOPS[i], w, h: CANVAS_H - CONTAINER_TOPS[i], ...flat }));
	const hint: ContainerBox = { name: `${HINT_NAME}${suffix}`, x: hintX(view), y: HINT_Y, w: HINT_W, h: CANVAS_H - HINT_Y, ...flat, textColor: HINT_TEXT_COLOR };
	return { width: view === 'card' ? 352 : 576, height: CANVAS_H, boxes: [...posts, hint], logo: { x: logoX(view), y: LOGO_Y, w: LOGO_W, h: LOGO_H } };
}

export const VIEW_LAYOUT: Record<PreviewView, ViewLayout> = { card: buildView('card'), expanded: buildView('expanded') };

// ---- text helpers (mirror of the server's) ----

/** Cut at a word boundary with "..." when over the character or pixel budget (mirror of server truncateWords, without the byte budget). */
export function truncateWords(text: string, maxChars: number, maxPx = Infinity): string {
	const chars = Array.from(text);
	if (chars.length <= maxChars && textPx(text) <= maxPx * PX_SAFETY) return text;
	const dots = textPx('...');
	let width = 0;
	let fit = 0;
	const room0 = Math.max(1, maxChars - 3);
	for (const ch of chars) {
		if (fit >= room0 || width + glyphPx(ch) + dots > maxPx * PX_SAFETY) break;
		width += glyphPx(ch);
		fit++;
	}
	const room = Math.max(1, fit);
	const head = chars.slice(0, room + 1).join('');
	const lastSpace = head.lastIndexOf(' ');
	const cut = lastSpace > room * 0.5 ? head.slice(0, lastSpace) : chars.slice(0, room).join('');
	return `${cut.replace(/[\s,;:.\-]+$/, '')}...`;
}

/** 12345 -> "12.3k". */
export function compactCount(value: number): string {
	const abs = Math.abs(value);
	if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`;
	if (abs >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
	return String(Math.round(value));
}

/** Short name of the feed, with the region on r/popular only (the widget no longer prints it; the preview names itself with it). */
export function widgetHeaderLabel(source: string, region: string): string {
	const fixed: Record<string, string> = {
		hot: 'Hot',
		best: 'Best',
		new: 'New',
		top: 'Top today',
		rising: 'Rising',
		controversial: 'Controversial',
		popular: 'r/popular',
		all: 'r/all',
		saved: 'Saved',
	};
	let label = fixed[source];
	if (!label) {
		const multi = /^user\/[^/]+\/m\/([^/]+)$/.exec(source);
		label = multi ? `m/${multi[1]}` : source || 'Hot';
	}
	if (source === 'popular') label += ` · ${region === DEFAULT_REGION ? 'Global' : region}`;
	return label;
}

/** ` > title` cut to one line of `px`. */
function titleLine(title: string, px: number): string {
	return ` > ${truncateWords(title || '(untitled)', 400, px - textPx(' > '))}`;
}

/** ` > title` on at most `maxLines` lines of `px` (mirror of titleLines on the server). */
export function titleLines(title: string, px: number, maxLines: number): string[] {
	if (maxLines <= 1) return [titleLine(title, px)];
	const limit = px * PX_SAFETY;
	const prefix = ' > ';
	const indent = ' '.repeat(Math.round(textPx(prefix) / textPx(' ')));
	const words = (title || '(untitled)').split(' ').filter(Boolean);
	const fitChars = (word: string, room: number) => {
		let n = 0;
		let w = 0;
		for (const ch of Array.from(word)) {
			if (w + glyphPx(ch) > room) break;
			w += glyphPx(ch);
			n += ch.length;
		}
		return Math.max(1, n);
	};
	const lines: Array<{ text: string; used: number }> = [];
	let cur = prefix;
	let hasWord = false;
	for (let i = 0; i < words.length; ) {
		const word = words[i];
		const cand = hasWord ? `${cur} ${word}` : `${cur}${word}`;
		if (textPx(cand) <= limit) {
			cur = cand;
			hasWord = true;
			i++;
		} else if (hasWord) {
			lines.push({ text: cur, used: i });
			cur = indent;
			hasWord = false;
		} else {
			const n = fitChars(word, limit - textPx(cur));
			lines.push({ text: cur + word.slice(0, n), used: i });
			words[i] = word.slice(n);
			cur = indent;
		}
	}
	if (hasWord) lines.push({ text: cur, used: words.length });
	if (lines.length <= maxLines) return lines.map((l) => l.text);
	const kept = lines.slice(0, maxLines - 1).map((l) => l.text);
	let rest = words.slice(lines[maxLines - 2].used);
	let last = '';
	while (rest.length) {
		const text = indent + rest.join(' ');
		if (textPx(`${text}...`) <= limit) {
			last = text;
			break;
		}
		if (rest.length === 1) {
			last = indent + rest[0].slice(0, fitChars(rest[0], limit - textPx(`${indent}...`)));
			break;
		}
		rest = rest.slice(0, -1);
	}
	return [...kept, `${(last || indent).replace(/[\s,;:.\-]+$/, '')}...`];
}

/** ` r/funny  [ 12.3k ↑  900 c ]  5h`: the picked details, dropping the least important parts until the line fits. */
function detailLine(post: PreviewPost, details: readonly WidgetDetail[], px: number): string {
	const has = (d: WidgetDetail) => details.includes(d);
	const stats = [has('score') ? `${compactCount(post.score)} ↑` : '', has('comments') ? `${compactCount(post.comments)} c` : ''].filter(Boolean);
	const sub = has('subreddit') ? `r/${post.subreddit}` : '';
	const age = has('age') ? `${post.ageHours}h` : '';
	const bracket = stats.length ? `[ ${stats.join('  ')} ]` : '';
	const build = (parts: string[]) => ` ${parts.filter(Boolean).join('  ')}`;
	for (const parts of [[sub, bracket, age], [sub, bracket], [bracket], [sub]]) {
		const line = build(parts);
		if (line.trim() && textPx(line) <= px * PX_SAFETY) return line;
	}
	const only = build([sub || bracket]);
	return only.trim() ? ` ${truncateWords(only.trim(), 400, px - 6)}` : '';
}

/** Thin rule between two rows: a leading space plus as many `─` (20 px each) as fit (mirror of ruleText on the server). */
export function ruleText(px: number): string {
	return ` ${'─'.repeat(Math.max(1, Math.floor((px - glyphPx(' ') * 2) / glyphPx('─'))))}`;
}

/** Blocks shown: detailed = one post each; compact = titles only: the posts setting plus two, up to 6. */
export const previewRowCount = (settings: WidgetSettings) => (settings.style === 'compact' ? Math.min(COMPACT_MAX_TITLES, settings.posts + COMPACT_EXTRA_TITLES) : settings.posts);

/** Lines a title may take when `shown` blocks are on screen (mirror of titleLineLimit on the server). */
export const titleLineLimit = (style: WidgetSettings['style'], shown: number) => (shown <= (style === 'compact' ? COMPACT_WRAP_MAX : DETAILED_WRAP_MAX) ? 2 : 1);

/** Text of the seven containers of one view (mirror of layoutBlocks on the server). */
function layoutBlocks(blocks: string[][], boxPx: number): string[] {
	const wanted = blocks.slice(1).map((_, i) => blocks[i].length > 1 || blocks[i + 1].length > 1);
	const placement = placeBlocks(CONTAINER_TOPS, blocks.map((b) => b.length), wanted);
	if (!placement) return CONTAINER_TOPS.map((_, i) => (i === 0 ? blocks.map((b) => b.join('\n')).join('\n') : ''));
	return placementTexts(placement, CONTAINER_TOPS.length, blocks, ruleText(boxPx));
}

// ---- sample content ----

export interface PreviewPost {
	subreddit: string;
	title: string;
	score: number;
	comments: number;
	ageHours: number;
}

export const SAMPLE_PREVIEW_POSTS: readonly PreviewPost[] = [
	{ subreddit: 'AskReddit', title: 'What is a small thing that instantly improved your day-to-day life?', score: 8400, comments: 3200, ageHours: 3 },
	{ subreddit: 'science', title: 'New battery design charges in under five minutes', score: 12400, comments: 912, ageHours: 5 },
	{ subreddit: 'worldnews', title: 'Talks resume as both sides agree to a ceasefire', score: 6900, comments: 1500, ageHours: 2 },
	{ subreddit: 'pics', title: 'Sunrise over the Dolomites this morning', score: 4200, comments: 233, ageHours: 7 },
	{ subreddit: 'gaming', title: 'Studio confirms the long-awaited sequel is in development', score: 3100, comments: 540, ageHours: 9 },
	{ subreddit: 'movies', title: 'First trailer for the new space epic is finally here', score: 2800, comments: 410, ageHours: 11 },
	{ subreddit: 'food', title: 'Homemade sourdough finally has the crust I wanted', score: 2300, comments: 180, ageHours: 12 },
	{ subreddit: 'space', title: 'Telescope captures the sharpest image of a distant galaxy yet', score: 1900, comments: 150, ageHours: 14 },
];

export interface ViewContent {
	/** Text of the seven containers in layout order (empty string = unused), lines separated by line breaks. */
	containers: string[];
	/** Text of the dim hint container (message screens only). */
	hint?: string;
	/** The app logo is shown (message screens only). */
	logo?: boolean;
}

export interface WidgetPreview {
	label: string;
	view: Record<PreviewView, ViewContent>;
}

/** What the glasses widget shows, per view, for the given settings and sample posts. */
export function buildWidgetPreview(settings: WidgetSettings, posts: readonly PreviewPost[] = SAMPLE_PREVIEW_POSTS): WidgetPreview {
	const single = /^r\/([A-Za-z0-9_]+)$/.exec(settings.source);
	// A single-subreddit widget lists posts of that community.
	const sample = (single ? posts.map((post) => ({ ...post, subreddit: single[1] })) : [...posts]).slice(0, previewRowCount(settings));
	const label = widgetHeaderLabel(settings.source, settings.region);
	const maxLines = titleLineLimit(settings.style, sample.length);
	const content = (rowPx: number, boxPx: number): ViewContent => {
		const blocks = sample.map((post) => {
			const title = titleLines(post.title, rowPx, maxLines);
			const first = settings.style === 'detailed' ? detailLine(post, settings.details, rowPx) : '';
			return first ? [first, ...title] : title;
		});
		return { containers: layoutBlocks(blocks, boxPx) };
	};
	return { label, view: { card: content(CARD_ROW_PX, CARD_BOX_PX), expanded: content(WIDE_ROW_PX, WIDE_BOX_PX) } };
}
