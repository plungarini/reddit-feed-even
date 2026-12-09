/**
 * Dashboard widget content. The Even app asks for this on a timer, so everything here returns
 * short, display-ready text that fits the widget limits (512 UTF-8 bytes per text container).
 */

export interface WidgetSource {
	/** Listing path on oauth.reddit.com, without query string. */
	path: string;
	/** Extra query parameters the listing needs (for example `t` for top). */
	query: Record<string, string>;
	/** Short name shown in the widget header. */
	label: string;
}

export interface WidgetData {
	header: string;
	title: string;
	meta: string;
	more: string;
}

/** Feeds that work without a login. `new` is left out because Reddit refuses it to logged-out visitors. */
const FEEDS: Record<string, WidgetSource> = {
	best: { path: '/best', query: { geo_filter: 'GLOBAL' }, label: 'Best' },
	hot: { path: '/hot', query: { geo_filter: 'GLOBAL' }, label: 'Hot' },
	rising: { path: '/rising', query: {}, label: 'Rising' },
	top: { path: '/top', query: { t: 'day' }, label: 'Top today' },
	controversial: { path: '/controversial', query: { t: 'day' }, label: 'Controversial' },
	popular: { path: '/r/popular/hot', query: { geo_filter: 'GLOBAL' }, label: 'r/popular' },
	all: { path: '/r/all/hot', query: {}, label: 'r/all' },
};

const SUBREDDIT = /^[A-Za-z0-9_]{2,21}$/;

/** Turns the saved widget setting ("hot", "popular", "r/AskReddit") into a listing to read. Unknown values fall back to hot. */
export function parseWidgetSource(raw: string | null | undefined): WidgetSource {
	const value = (raw ?? '').trim().replace(/^\/?r\//i, '').replace(/^\/+|\/+$/g, '');
	const feed = FEEDS[value.toLowerCase()];
	if (feed) return feed;
	if (SUBREDDIT.test(value)) return { path: `/r/${value}/hot`, query: {}, label: `r/${value}` };
	return FEEDS.hot;
}

/** Cuts text to at most `maxBytes` UTF-8 bytes without splitting a character, adding an ellipsis when it was shortened. */
export function truncateBytes(text: string, maxBytes: number): string {
	const clean = text.replace(/\s+/g, ' ').trim();
	const encoder = new TextEncoder();
	if (encoder.encode(clean).length <= maxBytes) return clean;
	const ellipsis = '…';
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

/** 12345 -> "12.3k". */
export function compactCount(value: number): string {
	if (!Number.isFinite(value)) return '0';
	const abs = Math.abs(value);
	if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`;
	if (abs >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
	return String(Math.round(value));
}

interface RawPost {
	title?: string;
	subreddit?: string;
	score?: number;
	ups?: number;
	num_comments?: number;
	stickied?: boolean;
	over_18?: boolean;
}

export interface RawListing {
	data?: { children?: Array<{ kind?: string; data?: RawPost }> };
}

/** Picks the posts worth showing: real posts, not pinned, not adult. */
function usablePosts(listing: RawListing): RawPost[] {
	const children = listing.data?.children ?? [];
	return children
		.filter((child) => child.kind === 't3' && child.data?.title)
		.map((child) => child.data as RawPost)
		.filter((post) => !post.stickied && !post.over_18);
}

/** Builds the widget text from a Reddit listing, or null when it holds nothing to show. */
export function buildWidgetData(listing: RawListing, source: WidgetSource): WidgetData | null {
	const posts = usablePosts(listing);
	const top = posts[0];
	if (!top) return null;

	const score = compactCount(top.score ?? top.ups ?? 0);
	const comments = compactCount(top.num_comments ?? 0);
	const where = source.label.startsWith('r/') ? '' : top.subreddit ? `r/${top.subreddit} · ` : '';

	return {
		header: truncateBytes(source.label, 40),
		title: truncateBytes(top.title ?? '', 200),
		meta: truncateBytes(`${where}${score} up · ${comments} comments`, 80),
		more: posts
			.slice(1, 4)
			.map((post, index) => `${index + 2}. ${truncateBytes(post.title ?? '', 70)}`)
			.join('\n'),
	};
}
