import { buildWidgetData, DEFAULT_OPTIONS, parseWidgetSource, type WidgetText } from './widget-core';

/**
 * Source of truth for public/widget/fixture.json (regenerate with `npm run widget:layout`; a test keeps the two in sync): the
 * feed the Even app shows on the Add Widget card. Without the file it shows manifest defaultData ("Loading..."). The posts are
 * invented and go through the real builder with the default settings. The docs limit defaultData text to 32 bytes per
 * container but state no limit for this file, so it holds an ordinary live answer (at most 512 bytes per container).
 */
const SAMPLE_POSTS = [
	{ title: 'Which habit improved your day?', score: 8400, num_comments: 3200 },
	{ title: 'A battery that fills in minutes', score: 12400, num_comments: 912 },
	{ title: 'Sunrise over the hills today', score: 4200, num_comments: 233 },
	{ title: 'My first sourdough worked', score: 2300, num_comments: 180 },
];

/** `config` is the manifest's defaultData.config, so both samples describe the same settings. */
export function buildWidgetFixture<T>(config: T): { config: T; response: Omit<WidgetText, 'logo'> } {
	const listing = { data: { children: SAMPLE_POSTS.map((data) => ({ kind: 't3', data })) } };
	const { logo: _unbound, ...response } = buildWidgetData(listing, parseWidgetSource('hot'), DEFAULT_OPTIONS, 0)!;
	return { config, response };
}
