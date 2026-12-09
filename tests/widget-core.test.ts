import { describe, expect, it } from 'vitest';
import { buildWidgetData, compactCount, parseWidgetSource, truncateBytes } from '../server/features/widget-core';

const post = (over: Record<string, unknown> = {}) => ({
	kind: 't3',
	data: { title: 'A post', subreddit: 'pics', score: 1500, num_comments: 42, ...over },
});

describe('parseWidgetSource', () => {
	it('maps feed names, subreddits and bad values', () => {
		expect(parseWidgetSource('hot').path).toBe('/hot');
		expect(parseWidgetSource('Popular').path).toBe('/r/popular/hot');
		expect(parseWidgetSource('top')).toMatchObject({ path: '/top', query: { t: 'day' } });
		expect(parseWidgetSource('r/AskReddit')).toMatchObject({ path: '/r/AskReddit/hot', label: 'r/AskReddit' });
		expect(parseWidgetSource('/r/pics/')).toMatchObject({ path: '/r/pics/hot' });
		expect(parseWidgetSource('AskReddit').path).toBe('/r/AskReddit/hot');
		expect(parseWidgetSource('new').path).toBe('/r/new/hot'); // not a feed we offer logged out: treated as a subreddit name
		expect(parseWidgetSource('../etc').path).toBe('/hot');
		expect(parseWidgetSource('').path).toBe('/hot');
		expect(parseWidgetSource(undefined).path).toBe('/hot');
	});
});

describe('truncateBytes', () => {
	it('keeps short text, cuts long text and never splits a character', () => {
		expect(truncateBytes('short', 20)).toBe('short');
		const cut = truncateBytes('é'.repeat(50), 21);
		expect(new TextEncoder().encode(cut).length).toBeLessThanOrEqual(21);
		expect(cut.endsWith('…')).toBe(true);
		expect(truncateBytes('  a \n b  ', 20)).toBe('a b');
	});
});

describe('compactCount', () => {
	it('shortens big numbers', () => {
		expect(compactCount(999)).toBe('999');
		expect(compactCount(1500)).toBe('1.5k');
		expect(compactCount(12000)).toBe('12k');
		expect(compactCount(2_300_000)).toBe('2.3m');
	});
});

describe('buildWidgetData', () => {
	it('shows the top post and the next three, skipping pinned and adult posts', () => {
		const listing = {
			data: {
				children: [
					post({ title: 'Pinned', stickied: true }),
					post({ title: 'Adult', over_18: true }),
					post({ title: 'First post', subreddit: 'funny', score: 12345, num_comments: 900 }),
					post({ title: 'Second' }),
					post({ title: 'Third' }),
					post({ title: 'Fourth' }),
					post({ title: 'Fifth' }),
				],
			},
		};
		const data = buildWidgetData(listing, parseWidgetSource('hot'))!;
		expect(data.header).toBe('Hot');
		expect(data.title).toBe('First post');
		expect(data.meta).toBe('r/funny · 12.3k up · 900 comments');
		expect(data.more).toBe('2. Second\n3. Third\n4. Fourth');
	});

	it('does not repeat the subreddit when the widget is already one subreddit', () => {
		const data = buildWidgetData({ data: { children: [post()] } }, parseWidgetSource('r/pics'))!;
		expect(data.meta).toBe('1.5k up · 42 comments');
	});

	it('keeps every field within the widget byte limits and returns null when empty', () => {
		const long = 'word '.repeat(200);
		const data = buildWidgetData({ data: { children: [post({ title: long }), post({ title: long }), post({ title: long })] } }, parseWidgetSource('hot'))!;
		const enc = new TextEncoder();
		for (const value of Object.values(data)) expect(enc.encode(value).length).toBeLessThanOrEqual(512);
		expect(buildWidgetData({ data: { children: [] } }, parseWidgetSource('hot'))).toBeNull();
		expect(buildWidgetData({}, parseWidgetSource('hot'))).toBeNull();
	});
});

import { normalizeWidgetSource } from '../src/shared/widget-source';

describe('normalizeWidgetSource', () => {
	it('cleans what the user typed and rejects the rest', () => {
		expect(normalizeWidgetSource(' Hot ')).toBe('hot');
		expect(normalizeWidgetSource('R/AskReddit')).toBe('AskReddit');
		expect(normalizeWidgetSource('/r/pics/')).toBe('pics');
		expect(normalizeWidgetSource('')).toBe('');
		expect(normalizeWidgetSource('not a sub!')).toBe('');
		expect(normalizeWidgetSource('a')).toBe('');
	});
});
