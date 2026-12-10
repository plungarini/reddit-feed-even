/**
 * Dashboard widget content. The Even app asks for this on a timer and the widget has no logic
 * of its own (fixed 20px font, no conditionals), so everything here returns display-ready text that
 * fits the limits: 512 UTF-8 bytes per live text container.
 *
 * Glyphs are limited to ones the Even font is documented to render (▲ ● plus Latin text and the
 * Latin-1 middle dot). Emoji, flags and markup are stripped from post titles.
 */

import { COMPACT_EXTRA_TITLES, COMPACT_MAX_TITLES, COMPACT_WRAP_MAX, CONTAINER_NAMES, CONTAINER_TOPS, DETAILED_WRAP_MAX, EXPERIMENTAL_DIVIDERS } from './widget-layout';
import { placeBlocks, placementTexts } from './widget-place';
import { LOGO_PNG_BASE64 } from '../../src/shared/widget-logo';
import { WIDGET_MESSAGES, messageViewText, type MessageId } from '../../src/shared/widget-message';

export const MAX_BYTES = 512;
/** Usable text width in px inside a post row (container width minus padding and border), per view. */
export const CARD_ROW_PX = 312;
export const WIDE_ROW_PX = 528;
/** Container widths in px (a rule line is as wide as its container). */
export const CARD_BOX_PX = 336;
export const WIDE_BOX_PX = 552;
const PX_SAFETY = 0.97;

/**
 * Approximate advance width in px of one glyph of the proportional 20 px font. Calibrated on simulator
 * screenshots: a 212 px column holds about 23 lowercase or 18 capital letters.
 */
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
	if (code >= 0x2e80) return code === 0x25b2 || code === 0x25cf ? 12 : 20; // CJK and fullwidth are 20 px wide
	if (/[a-z]/.test(char)) return 9.6;
	return 10.5;
}

/** Estimated width in px of `text` on one line. */
export function textPx(text: string): number {
	let total = 0;
	for (const char of text) total += glyphPx(char);
	return total;
}

/**
 * Fits `text` into `maxLines` lines of `linePx` px using the same greedy word wrap the device applies.
 * Returns it unchanged when it fits, otherwise cut at a word with "..." on the last line. Returns one string
 * (the device wraps it again), not lines.
 */
export function fitWrapped(text: string, linePx: number, maxLines: number, maxBytes = MAX_BYTES): string {
	const clean = text.replace(/\s+/g, ' ').trim();
	const limit = linePx * PX_SAFETY;
	const lines = wrapPx(clean, limit);
	if (lines.length <= maxLines) return truncateBytes(lines.join(' '), maxBytes);
	let kept = lines.slice(0, maxLines);
	let last = kept[maxLines - 1];
	const dots = textPx('...');
	while (last && textPx(last) + dots > limit) last = last.includes(' ') ? last.slice(0, last.lastIndexOf(' ')) : Array.from(last).slice(0, -1).join('');
	kept = [...kept.slice(0, maxLines - 1), `${last.replace(/[\s,;:.\-]+$/, '')}...`];
	return truncateBytes(kept.join(' '), maxBytes);
}

/** Greedy word wrap by estimated width; a word wider than a line is split. */
export function wrapPx(text: string, limit: number): string[] {
	const lines: string[] = [];
	let line = '';
	for (const word of text.split(' ').filter(Boolean)) {
		let rest = word;
		while (textPx(rest) > limit) {
			let n = 0;
			let w = 0;
			for (const ch of rest) {
				if (w + glyphPx(ch) > limit) break;
				w += glyphPx(ch);
				n += ch.length;
			}
			if (line) lines.push(line);
			line = '';
			lines.push(rest.slice(0, Math.max(1, n)));
			rest = rest.slice(Math.max(1, n));
		}
		if (!line) line = rest;
		else if (textPx(`${line} ${rest}`) <= limit) line += ` ${rest}`;
		else {
			lines.push(line);
			line = rest;
		}
	}
	if (line) lines.push(line);
	return lines;
}

export type WidgetStyle = 'compact' | 'detailed';
export type WidgetDetail = 'score' | 'comments' | 'subreddit' | 'age';
export const ALL_DETAILS: WidgetDetail[] = ['score', 'comments', 'subreddit', 'age'];

export interface WidgetOptions {
	/** GLOBAL or an ISO-3166 alpha-2 code. Only applied to /r/popular. */
	region: string;
	style: WidgetStyle;
	/** How many posts to show (1..4). Compact shows two more titles than that (up to 6). */
	posts: number;
	details: WidgetDetail[];
	hideNsfw: boolean;
}

/** Same default as WIDGET_DEFAULTS.details in src/shared/widget-settings.ts: score and comments only. */
export const DEFAULT_DETAILS: WidgetDetail[] = ['score', 'comments'];

export const DEFAULT_OPTIONS: WidgetOptions = { region: 'GLOBAL', style: 'detailed', posts: 4, details: [...DEFAULT_DETAILS], hideNsfw: true };

export interface WidgetSource {
	/** Listing path on oauth.reddit.com, without query string. May contain a `{me}` placeholder for the logged-in username. */
	path: string;
	/** Extra query parameters the listing needs (for example `t` for top). */
	query: Record<string, string>;
	/** Short name shown in the widget header. */
	label: string;
	/** True for sources that only a logged-in user can read (new, saved, multireddits). Subreddits may turn out private at request time. */
	needsLogin?: boolean;
	/** True for the regional /r/popular listing. */
	popular?: boolean;
	/** True when `path` needs the username filled in (saved). */
	needsUsername?: boolean;
}

/**
 * Text containers, bound by name in manifest.json: `post0..post3` and `div0..div2` in the card view, the `*Wide` ones in
 * the expanded view (different width, so different wrapping). They are seven interchangeable places to start text at
 * different heights (see widget-layout.ts): `placeBlocks` decides which one carries which post, title or rule, and what is
 * left over is an empty string.
 */
export interface WidgetText {
	post0: string;
	post1: string;
	post2: string;
	post3: string;
	post0Wide: string;
	post1Wide: string;
	post2Wide: string;
	post3Wide: string;
	div0: string;
	div1: string;
	div2: string;
	div0Wide: string;
	div1Wide: string;
	div2Wide: string;
	/** The dimmer second line of a message screen, in an eighth text container. Empty while posts show. */
	hint: string;
	hintWide: string;
	/** Base64 PNG of the app logo, shown by message screens. Empty while posts show: an empty value clears the image. */
	logo: string;
}

/** Feeds that work without a login. `best` logged out is the generic best; logged in it is the personal home feed. */
const FEEDS: Record<string, WidgetSource> = {
	best: { path: '/best', query: { geo_filter: 'GLOBAL' }, label: 'Best' },
	hot: { path: '/hot', query: { geo_filter: 'GLOBAL' }, label: 'Hot' },
	new: { path: '/new', query: {}, label: 'New', needsLogin: true },
	rising: { path: '/rising', query: {}, label: 'Rising' },
	top: { path: '/top', query: { t: 'day' }, label: 'Top today' },
	controversial: { path: '/controversial', query: { t: 'day' }, label: 'Controversial' },
	popular: { path: '/r/popular/hot', query: { geo_filter: 'GLOBAL' }, label: 'r/popular', popular: true },
	all: { path: '/r/all/hot', query: {}, label: 'r/all' },
};

const SUBREDDIT = /^[A-Za-z0-9_]{2,21}$/;
const MULTI = /^\/?(?:user|u)\/([A-Za-z0-9_-]{3,20})\/m\/([A-Za-z0-9_]{1,50})\/?$/i;

/** Turns the saved widget setting ("hot", "popular", "r/AskReddit", "user/x/m/y", "saved") into a listing to read. Unknown values fall back to hot. */
export function parseWidgetSource(raw: string | null | undefined): WidgetSource {
	const trimmed = (raw ?? '').trim();
	const multi = MULTI.exec(trimmed);
	if (multi) return { path: `/user/${multi[1]}/m/${multi[2]}/hot`, query: {}, label: `m/${multi[2]}`, needsLogin: true };
	const value = trimmed.replace(/^\/?r\//i, '').replace(/^\/+|\/+$/g, '');
	if (value.toLowerCase() === 'saved') return { path: '/user/{me}/saved', query: {}, label: 'Saved', needsLogin: true, needsUsername: true };
	const feed = FEEDS[value.toLowerCase()];
	if (feed) return feed;
	if (SUBREDDIT.test(value)) return { path: `/r/${value}/hot`, query: {}, label: `r/${value}` };
	return FEEDS.hot;
}

/** Applies the region to /r/popular (and nothing else) and returns the source with its final query and header label. */
export function withRegion(source: WidgetSource, region: string): WidgetSource {
	if (!source.popular) return source;
	const code = normalizeRegion(region);
	return { ...source, query: { ...source.query, geo_filter: code }, label: `${source.label} · ${code === 'GLOBAL' ? 'Global' : code}` };
}

export function normalizeRegion(raw: unknown): string {
	const value = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
	return /^[A-Z]{2}$/.test(value) ? value : 'GLOBAL';
}

/** Canonical string for a source plus options; the Cache API key for logged-out requests. */
export function widgetCacheId(source: WidgetSource, options: WidgetOptions): string {
	const final = withRegion(source, options.region);
	const query = new URLSearchParams(final.query).toString();
	const details = ALL_DETAILS.filter((d) => options.details.includes(d)).join(',');
	return `${source.path}${query ? `?${query}` : ''}|${final.label}|${options.style}|${options.posts}|${details}|${options.hideNsfw ? 1 : 0}`;
}

/** Like truncateBytes but keeps line breaks, trimming whole trailing lines (or the last line's characters) until it fits. */
export function clampLines(text: string, maxBytes: number): string {
	const size = (v: string) => new TextEncoder().encode(v).length;
	const lines = text.split('\n');
	while (lines.length > 1 && size(lines.join('\n')) > maxBytes) lines.pop();
	const out = lines.join('\n');
	return size(out) > maxBytes ? truncateBytes(out, maxBytes) : out;
}

/** Cuts text to at most `maxBytes` UTF-8 bytes without splitting a character, adding an ellipsis when it was shortened. */
export function truncateBytes(text: string, maxBytes: number): string {
	const clean = text.replace(/\s+/g, ' ').trim();
	const encoder = new TextEncoder();
	if (encoder.encode(clean).length <= maxBytes) return clean;
	const ellipsis = '...';
	const budget = maxBytes - encoder.encode(ellipsis).length;
	let out = '';
	let used = 0;
	for (const char of clean) {
		const size = encoder.encode(char).length;
		if (used + size > budget) break;
		out += char;
		used += size;
	}
	return `${out.trimEnd()}${ellipsis}`;
}

const ASCII_MAP: Record<string, string> = { '“': '"', '”': '"', '„': '"', '‘': "'", '’': "'", '‚': "'", '–': '-', '—': '-', '…': '...', ' ': ' ', '´': "'", 'µ': 'u' };

/** Removes what the display font cannot render: emoji, flags, joiners, control characters and markdown markup. Normalises typographic punctuation. */
export function cleanText(input: string): string {
	return input
		.replace(/[“”„‘’‚–—… ´µ]/g, (c) => ASCII_MAP[c] ?? c)
		// Missing from the font (docs/display.md): ¨ ¯ ¸, misc symbols and dingbats such as check marks. CJK is drawn by the font, so it stays.
		.replace(/[¨¯¸☀-☿✀-➿]/g, '')
		.replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{1F3FB}-\u{1F3FF}\u{FE00}-\u{FE0F}\u{200B}-\u{200F}\u{2028}-\u{202F}\u{2060}-\u{206F}\u{20E3}\u{E0020}-\u{E007F}]/gu, '')
		.replace(/\p{Cc}/gu, ' ')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/[*_~`#>^|]+/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Shortens to `maxChars` characters and `maxPx` estimated px (when given) at a word boundary with "...", hard-cutting only when one word is longer than the limit. Also respects the byte budget. */
export function truncateWords(text: string, maxChars: number, maxBytes = MAX_BYTES, maxPx = Infinity): string {
	const chars = Array.from(text);
	let out = text;
	if (chars.length > maxChars || textPx(text) > maxPx * PX_SAFETY) {
		let room = Math.max(1, maxChars - 3);
		const dots = textPx('...');
		let width = 0;
		let fit = 0;
		for (const ch of chars) {
			if (fit >= room || width + glyphPx(ch) + dots > maxPx * PX_SAFETY) break;
			width += glyphPx(ch);
			fit++;
		}
		room = Math.max(1, fit);
		const head = chars.slice(0, room + 1).join('');
		const lastSpace = head.lastIndexOf(' ');
		const cut = lastSpace > room * 0.5 ? head.slice(0, lastSpace) : chars.slice(0, room).join('');
		out = `${cut.replace(/[\s,;:.\-]+$/, '')}...`;
	}
	return truncateBytes(out, maxBytes);
}

/** 12345 -> "12.3k". */
export function compactCount(value: number): string {
	if (!Number.isFinite(value)) return '0';
	const abs = Math.abs(value);
	if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`;
	if (abs >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
	return String(Math.round(value));
}

/** 5h, 12m, 3d, 2w, 8mo, 1y. */
export function compactAge(createdUtc: number | undefined, nowMs: number): string {
	if (typeof createdUtc !== 'number' || !Number.isFinite(createdUtc)) return '';
	const s = Math.max(0, Math.floor(nowMs / 1000 - createdUtc));
	if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`;
	if (s < 86400) return `${Math.floor(s / 3600)}h`;
	if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
	if (s < 30 * 86400) return `${Math.floor(s / (7 * 86400))}w`;
	if (s < 365 * 86400) return `${Math.floor(s / (30 * 86400))}mo`;
	return `${Math.floor(s / (365 * 86400))}y`;
}

interface RawPost {
	title?: string;
	subreddit?: string;
	score?: number;
	ups?: number;
	num_comments?: number;
	created_utc?: number;
	stickied?: boolean;
	over_18?: boolean;
}

export interface RawListing {
	data?: { children?: Array<{ kind?: string; data?: RawPost }> };
}

/** Picks the posts worth showing: real posts, never pinned, adult ones only when allowed. */
function usablePosts(listing: RawListing, hideNsfw: boolean): RawPost[] {
	const children = listing.data?.children ?? [];
	return children
		.filter((child) => child.kind === 't3' && child.data?.title)
		.map((child) => child.data as RawPost)
		.filter((post) => !post.stickied && !(hideNsfw && post.over_18));
}

/**
 * Why a listing has nothing to show: every post is NSFW and filtered (`nsfwHidden`), the feed really has no posts (`empty`), or the
 * answer is not a listing at all (`invalid`: treat it as a failure, not as an empty feed).
 */
export function emptyListingReason(listing: RawListing, hideNsfw: boolean): 'nsfwHidden' | 'empty' | 'invalid' {
	if (!Array.isArray(listing?.data?.children)) return 'invalid';
	return hideNsfw && usablePosts(listing, false).length > 0 ? 'nsfwHidden' : 'empty';
}

export const clampPosts = (n: number) => Math.min(4, Math.max(1, Math.trunc(Number.isFinite(n) ? n : 4)));

/** Blocks shown: detailed = one post each; compact = titles only: the posts setting plus two, up to 6. */
export const rowCount = (options: WidgetOptions) => (options.style === 'compact' ? Math.min(COMPACT_MAX_TITLES, clampPosts(options.posts) + COMPACT_EXTRA_TITLES) : clampPosts(options.posts));

/** Lines a title may take when `shown` blocks are on screen: two while they fit with air between them, else one. */
export const titleLineLimit = (style: WidgetStyle, shown: number) => (shown <= (style === 'compact' ? COMPACT_WRAP_MAX : DETAILED_WRAP_MAX) ? 2 : 1);

const emptyText = (): WidgetText => ({ post0: '', post1: '', post2: '', post3: '', post0Wide: '', post1Wide: '', post2Wide: '', post3Wide: '', div0: '', div1: '', div2: '', div0Wide: '', div1Wide: '', div2Wide: '', hint: '', hintWide: '', logo: '' });

/** ` > title` cut to one line of `px`. */
function titleLine(title: string, px: number): string {
	const room = px - textPx(' > ');
	return ` > ${truncateWords(title || '(untitled)', 400, 400, room)}`;
}

/**
 * ` > title` on at most `maxLines` lines of `px`: greedy word wrap, continuation lines indented under the title text, the
 * last line cut at a word with "..." when the title is longer. One line is exactly titleLine.
 */
export function titleLines(title: string, px: number, maxLines: number): string[] {
	if (maxLines <= 1) return [titleLine(title, px)];
	const limit = px * PX_SAFETY;
	const prefix = ' > ';
	const indent = ' '.repeat(Math.round(textPx(prefix) / textPx(' ')));
	const words = (title || '(untitled)').split(' ').filter(Boolean);
	/** Characters of `word` that fit in `room` px (at least one). */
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
	const lines: Array<{ text: string; used: number }> = []; // used = words consumed up to the end of the line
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

/** ` r/funny  [ 12.3k ↑  900 c ]  5h`: the details the user picked, dropping the least important parts until the line fits. */
function detailLine(post: RawPost, options: WidgetOptions, nowMs: number, px: number): string {
	const has = (d: WidgetDetail) => options.details.includes(d);
	const stats = [has('score') ? `${compactCount(post.score ?? post.ups ?? 0)} ↑` : '', has('comments') ? `${compactCount(post.num_comments ?? 0)} c` : ''].filter(Boolean);
	const sub = has('subreddit') && post.subreddit ? `r/${cleanText(post.subreddit)}` : '';
	const age = has('age') ? compactAge(post.created_utc, nowMs) : '';
	const bracket = stats.length ? `[ ${stats.join('  ')} ]` : '';
	const build = (parts: string[]) => ` ${parts.filter(Boolean).join('  ')}`;
	for (const parts of [[sub, bracket, age], [sub, bracket], [bracket], [sub]]) {
		const line = build(parts);
		if (line.trim() && textPx(line) <= px * PX_SAFETY) return line;
	}
	const only = build([sub || bracket]);
	return only.trim() ? ` ${truncateWords(only.trim(), 400, 400, px - 6)}` : '';
}

/**
 * Thin horizontal rule between two blocks: a leading space (aligns with the text) plus as many `─` as fit. The box-drawing
 * glyph is 20 px wide and draws its line 14 px below the top of its line; `placeBlocks` puts that line in the gap.
 */
export function ruleText(px: number): string {
	return ` ${'─'.repeat(Math.max(1, Math.floor((px - glyphPx(' ') * 2) / glyphPx('─'))))}`;
}

/** One text block of a view (a post, a compact title or a message): its lines, top to bottom. */
type Block = string[];

/**
 * Puts the blocks of one view where they belong (see widget-place.ts) and returns the text of each of the seven containers.
 * A rule is wanted in a gap when blocks are more than one line tall (a compact list of one-line titles needs none).
 */
function layoutBlocks(blocks: Block[], boxPx: number): string[] {
	const wanted = blocks.slice(1).map((_, i) => EXPERIMENTAL_DIVIDERS && (blocks[i].length > 1 || blocks[i + 1].length > 1));
	const placement = placeBlocks(CONTAINER_TOPS, blocks.map((b) => b.length), wanted);
	if (!placement) {
		// Unreachable for the block counts the builder makes (a test covers them); stack everything in the first container rather than lose it.
		return CONTAINER_TOPS.map((_, i) => (i === 0 ? blocks.map((b) => b.join('\n')).join('\n') : ''));
	}
	return placementTexts(placement, CONTAINER_TOPS.length, blocks, ruleText(boxPx));
}

/** Writes the container texts of one view into the response (`Wide` fields for the expanded view). */
function assign(out: WidgetText, texts: string[], suffix: '' | 'Wide') {
	CONTAINER_NAMES.forEach((name, i) => {
		out[`${name}${suffix}` as keyof WidgetText] = clampLines(texts[i], MAX_BYTES);
	});
}

/** One view's blocks: detailed = detail line + title lines per post; compact = title lines only. */
function viewBlocks(posts: RawPost[], options: WidgetOptions, nowMs: number, px: number): Block[] {
	const maxLines = titleLineLimit(options.style, posts.length);
	return posts.map((post) => {
		const title = titleLines(cleanText(post.title ?? ''), px, maxLines);
		const first = options.style === 'detailed' ? detailLine(post, options, nowMs, px) : '';
		return first ? [first, ...title] : title;
	});
}

/** Builds the widget text from a Reddit listing, or null when it holds nothing to show. */
export function buildWidgetData(listing: RawListing, _source: WidgetSource, options: WidgetOptions = DEFAULT_OPTIONS, nowMs: number = Date.now()): WidgetText | null {
	const posts = usablePosts(listing, options.hideNsfw).slice(0, rowCount(options));
	if (!posts.length) return null;
	const out = emptyText();
	assign(out, layoutBlocks(viewBlocks(posts, options, nowMs, CARD_ROW_PX), CARD_BOX_PX), '');
	assign(out, layoutBlocks(viewBlocks(posts, options, nowMs, WIDE_ROW_PX), WIDE_BOX_PX), 'Wide');
	return out;
}

/** A message screen (login needed, not found, can't load...): the logo, a centred title and a dimmer hint, in both views. */
export function messageWidget(id: MessageId): WidgetText {
	const out = emptyText();
	const message = WIDGET_MESSAGES[id];
	for (const [view, suffix] of [['card', ''], ['expanded', 'Wide']] as const) {
		const text = messageViewText(message, view);
		CONTAINER_NAMES.forEach((name, i) => {
			out[`${name}${suffix}` as keyof WidgetText] = text.containers[i];
		});
		out[`hint${suffix}`] = text.hint;
	}
	out.logo = LOGO_PNG_BASE64;
	return out;
}
