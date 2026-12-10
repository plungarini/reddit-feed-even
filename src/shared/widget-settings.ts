import { getStoredItem, setStoredItem } from './storage';
import { DEFAULT_REGION, normalizeRegion } from './regions';
import { WIDGET_MAX_POSTS } from './widget-place';
import { normalizeWidgetSource } from './widget-source';

/**
 * Settings of the Dashboard widget. The widget reads each one straight from the saved settings by key
 * (see public/widget/manifest.json), so every value is a plain string and an empty string means "default".
 */
export const WIDGET_KEYS = {
	source: 'widgetSource',
	region: 'widgetRegion',
	style: 'widgetStyle',
	posts: 'widgetPosts',
	details: 'widgetDetails',
	hideNsfw: 'widgetHideNsfw',
	session: 'widgetSession',
	/** '1' once the user picked a source themselves (until then the default follows the login). Not read by the widget. */
	sourceChosen: 'widgetSourceChosen',
} as const;

export type WidgetStyle = 'compact' | 'detailed';

export const WIDGET_DETAILS = ['score', 'comments', 'subreddit', 'age'] as const;
export type WidgetDetail = (typeof WIDGET_DETAILS)[number];

export const WIDGET_DETAIL_LABELS: Record<WidgetDetail, string> = {
	score: 'Upvotes',
	comments: 'Comments',
	subreddit: 'Subreddit',
	age: 'Age',
};

export const MIN_WIDGET_POSTS = 1;
/** The most any style offers; the stored value goes up to this, and each style shows at most its own (see postsFor). */
export const MAX_WIDGET_POSTS = Math.max(...Object.values(WIDGET_MAX_POSTS));
/** The post count a style shows for the stored value: what the settings highlight is what the widget draws. */
export const postsFor = (style: WidgetStyle, posts: number): number => Math.min(posts, WIDGET_MAX_POSTS[style]);

export interface WidgetSettings {
	source: string;
	region: string;
	style: WidgetStyle;
	posts: number;
	details: WidgetDetail[];
	hideNsfw: boolean;
}

export const WIDGET_DEFAULTS: WidgetSettings = {
	source: 'hot',
	region: DEFAULT_REGION,
	style: 'detailed',
	posts: 4,
	details: ['score', 'comments'],
	hideNsfw: true,
};

// ----------------------------------------------------------------------------
// Parsing: stored strings -> typed values (anything unusable falls back to the default)
// ----------------------------------------------------------------------------

export function parseWidgetStyle(raw: string | null | undefined): WidgetStyle {
	const value = (raw ?? '').trim().toLowerCase();
	return value === 'compact' || value === 'detailed' ? value : WIDGET_DEFAULTS.style;
}

export function parseWidgetPosts(raw: string | null | undefined): number {
	const value = Number.parseInt((raw ?? '').trim(), 10);
	if (!Number.isFinite(value)) return WIDGET_DEFAULTS.posts;
	return Math.min(MAX_WIDGET_POSTS, Math.max(MIN_WIDGET_POSTS, value));
}

/** "comments, score,bogus,score" -> ["score", "comments"]: known names only, no repeats, always in display order. */
export function parseWidgetDetails(raw: string | null | undefined): WidgetDetail[] {
	if (!raw?.trim()) return [...WIDGET_DEFAULTS.details];
	const wanted = new Set(raw.split(',').map((part) => part.trim().toLowerCase()));
	const details = WIDGET_DETAILS.filter((detail) => wanted.has(detail));
	return details.length > 0 ? details : [...WIDGET_DEFAULTS.details];
}

export function serializeWidgetDetails(details: readonly WidgetDetail[]): string {
	return WIDGET_DETAILS.filter((detail) => details.includes(detail)).join(',');
}

export function parseWidgetHideNsfw(raw: string | null | undefined): boolean {
	const value = (raw ?? '').trim();
	if (value === '0') return false;
	return true;
}

export function parseWidgetSource(raw: string | null | undefined): string {
	return normalizeWidgetSource(raw ?? '') || WIDGET_DEFAULTS.source;
}

// ----------------------------------------------------------------------------
// Storage
// ----------------------------------------------------------------------------

/** The source used until the user picks one: the personal Best feed when logged in, the public Hot feed otherwise. */
export const defaultWidgetSource = (hasLogin: boolean): string => (hasLogin ? 'best' : WIDGET_DEFAULTS.source);

export async function loadWidgetSettings(): Promise<WidgetSettings> {
	const [source, region, style, posts, details, hideNsfw, session, chosen] = await Promise.all(
		[WIDGET_KEYS.source, WIDGET_KEYS.region, WIDGET_KEYS.style, WIDGET_KEYS.posts, WIDGET_KEYS.details, WIDGET_KEYS.hideNsfw, WIDGET_KEYS.session, WIDGET_KEYS.sourceChosen].map((key) => getStoredItem(key)),
	);
	return {
		source: chosen === '1' ? parseWidgetSource(source) : defaultWidgetSource(Boolean(session?.trim())),
		region: normalizeRegion(region),
		style: parseWidgetStyle(style),
		posts: parseWidgetPosts(posts),
		details: parseWidgetDetails(details),
		hideNsfw: parseWidgetHideNsfw(hideNsfw),
	};
}

/** Writes only the given settings, each under its own key. Picking a source marks it as the user's own choice. */
export async function saveWidgetSettings(patch: Partial<WidgetSettings>): Promise<void> {
	const writes: Promise<boolean>[] = [];
	if (patch.source !== undefined) {
		writes.push(setStoredItem(WIDGET_KEYS.source, normalizeWidgetSource(patch.source) || WIDGET_DEFAULTS.source));
		writes.push(setStoredItem(WIDGET_KEYS.sourceChosen, '1'));
	}
	if (patch.region !== undefined) writes.push(setStoredItem(WIDGET_KEYS.region, normalizeRegion(patch.region)));
	if (patch.style !== undefined) writes.push(setStoredItem(WIDGET_KEYS.style, parseWidgetStyle(patch.style)));
	if (patch.posts !== undefined) writes.push(setStoredItem(WIDGET_KEYS.posts, String(parseWidgetPosts(String(patch.posts)))));
	if (patch.details !== undefined) writes.push(setStoredItem(WIDGET_KEYS.details, serializeWidgetDetails(patch.details) || serializeWidgetDetails(WIDGET_DEFAULTS.details)));
	if (patch.hideNsfw !== undefined) writes.push(setStoredItem(WIDGET_KEYS.hideNsfw, patch.hideNsfw ? '1' : '0'));
	await Promise.all(writes);
}

/**
 * Keeps the widget in step with the app's login, with no setting to switch on. The widget uses the saved
 * reddit_session when there is one (a copy under widgetSession) and is anonymous otherwise, so the copy is
 * written when the login changes and emptied when it is removed. Until the user picks a source, the stored
 * source follows the login too (best when logged in, hot when not). Never logs the value.
 */
export async function syncWidgetAuth(appSession: string): Promise<void> {
	const session = appSession.trim();
	if (((await getStoredItem(WIDGET_KEYS.session)) ?? '') !== session) await setStoredItem(WIDGET_KEYS.session, session);
	if ((await getStoredItem(WIDGET_KEYS.sourceChosen)) === '1') return;
	const source = defaultWidgetSource(Boolean(session));
	if (((await getStoredItem(WIDGET_KEYS.source)) ?? '') !== source) await setStoredItem(WIDGET_KEYS.source, source);
}
