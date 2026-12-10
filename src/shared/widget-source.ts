import { getStoredItem, setStoredItem } from './storage';

/**
 * The Dashboard widget reads this value straight from the saved settings (see public/widget/manifest.json),
 * so it is stored as plain text under its own key rather than inside the app's config object.
 */
export const WIDGET_SOURCE_KEY = 'widgetSource';

export interface WidgetFeed {
	value: string;
	label: string;
	/** Reddit only serves this to logged-in users (or it is personal). */
	needsLogin: boolean;
}

/** Feeds the widget can show, in the order they are offered. */
export const WIDGET_FEEDS: readonly WidgetFeed[] = [
	{ value: 'hot', label: 'Hot', needsLogin: false },
	{ value: 'best', label: 'Best', needsLogin: true },
	{ value: 'new', label: 'New', needsLogin: true },
	{ value: 'top', label: 'Top today', needsLogin: false },
	{ value: 'rising', label: 'Rising', needsLogin: false },
	{ value: 'controversial', label: 'Controversial', needsLogin: false },
	{ value: 'popular', label: 'Popular (r/popular)', needsLogin: false },
	{ value: 'all', label: 'All (r/all)', needsLogin: false },
	{ value: 'saved', label: 'My saved posts', needsLogin: true },
];

const SUBREDDIT = /^[A-Za-z0-9_]{2,21}$/;
const USER = /^[A-Za-z0-9_-]{3,20}$/;
const MULTI = /^[A-Za-z0-9_]{2,50}$/;

/**
 * Normalises what the user typed or pasted into the stored form, or "" when it is unusable:
 * "Hot" -> "hot", "/r/AskReddit/" -> "r/AskReddit", "AskReddit" -> "r/AskReddit",
 * "https://www.reddit.com/user/me/m/news/" -> "user/me/m/news", "saved" -> "saved".
 */
export function normalizeWidgetSource(input: string): string {
	let value = (input ?? '').trim();
	value = value.replace(/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)?reddit\.com(?=\/|$)/i, '');
	value = value.split(/[?#]/)[0].replace(/^\/+|\/+$/g, '');
	if (!value) return '';

	const parts = value.split('/');
	const first = parts[0].toLowerCase();

	if (parts.length === 1) {
		if (WIDGET_FEEDS.some((feed) => feed.value === first)) return first;
		return SUBREDDIT.test(parts[0]) ? `r/${parts[0]}` : '';
	}

	if (first === 'r') {
		const name = parts[1];
		if (name.toLowerCase() === 'popular' || name.toLowerCase() === 'all') return name.toLowerCase();
		return SUBREDDIT.test(name) ? `r/${name}` : '';
	}

	if ((first === 'user' || first === 'u') && parts[2]?.toLowerCase() === 'm') {
		return USER.test(parts[1]) && MULTI.test(parts[3] ?? '') ? `user/${parts[1]}/m/${parts[3]}` : '';
	}

	return '';
}

export type WidgetSourceKind = 'feed' | 'subreddit' | 'multireddit';

export function widgetSourceKind(source: string): WidgetSourceKind {
	if (source.startsWith('user/')) return 'multireddit';
	if (source.startsWith('r/')) return 'subreddit';
	return 'feed';
}

/** Best, New, saved posts and multireddits only work with a login; a subreddit may be private, which cannot be known here. */
export function sourceNeedsLogin(source: string): boolean {
	if (source.startsWith('user/')) return true;
	return WIDGET_FEEDS.some((feed) => feed.value === source && feed.needsLogin);
}

/** Short name for the widget header and the settings, e.g. "Hot", "r/AskReddit", "news (multireddit)". */
export function describeWidgetSource(source: string): string {
	const feed = WIDGET_FEEDS.find((item) => item.value === source);
	if (feed) return feed.label;
	const multi = /^user\/[^/]+\/m\/([^/]+)$/.exec(source);
	if (multi) return `${multi[1]} (multi)`;
	return source || 'Hot';
}

export async function loadWidgetSource(): Promise<string> {
	return (await getStoredItem(WIDGET_SOURCE_KEY)) ?? '';
}

export async function saveWidgetSource(value: string): Promise<void> {
	await setStoredItem(WIDGET_SOURCE_KEY, value);
}
