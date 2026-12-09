import { getStoredItem, setStoredItem } from './storage';

/**
 * The Dashboard widget reads this value straight from the saved settings (see public/widget/manifest.json),
 * so it is stored as plain text under its own key rather than inside the app's config object.
 */
export const WIDGET_SOURCE_KEY = 'widgetSource';

const FEEDS = ['best', 'hot', 'rising', 'top', 'controversial', 'popular', 'all'];

/** Normalises what the user typed: "R/AskReddit " -> "AskReddit", "Hot" -> "hot", anything unusable -> "". */
export function normalizeWidgetSource(input: string): string {
	const value = input.trim().replace(/^\/?r\//i, '').replace(/^\/+|\/+$/g, '');
	if (FEEDS.includes(value.toLowerCase())) return value.toLowerCase();
	return /^[A-Za-z0-9_]{2,21}$/.test(value) ? value : '';
}

export async function loadWidgetSource(): Promise<string> {
	return (await getStoredItem(WIDGET_SOURCE_KEY)) ?? '';
}

export async function saveWidgetSource(value: string): Promise<void> {
	await setStoredItem(WIDGET_SOURCE_KEY, value);
}
