import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
vi.mock('../src/shared/storage', () => ({
	getStoredItem: async (key: string) => store.get(key) ?? null,
	setStoredItem: async (key: string, value: string) => {
		store.set(key, value);
		return true;
	},
}));

import {
	loadWidgetSettings,
	parseWidgetDetails,
	parseWidgetHideNsfw,
	parseWidgetPosts,
	postsFor,
	parseWidgetStyle,
	saveWidgetSettings,
	serializeWidgetDetails,
	defaultWidgetSource,
	syncWidgetAuth,
	WIDGET_DEFAULTS,
} from '../src/shared/widget-settings';
import { normalizeWidgetSource, sourceNeedsLogin } from '../src/shared/widget-source';

beforeEach(() => store.clear());

describe('normalizeWidgetSource', () => {
	it.each([
		['Hot', 'hot'],
		[' best ', 'best'],
		['saved', 'saved'],
		['AskReddit', 'r/AskReddit'],
		['r/AskReddit', 'r/AskReddit'],
		['/r/AskReddit/', 'r/AskReddit'],
		['R/AskReddit', 'r/AskReddit'],
		['https://www.reddit.com/r/AskReddit/top/?t=week', 'r/AskReddit'],
		['old.reddit.com/r/news', 'r/news'],
		['https://reddit.com/r/popular/', 'popular'],
		['https://www.reddit.com/hot', 'hot'],
		['user/jane/m/news', 'user/jane/m/news'],
		['/u/jane/m/news/', 'user/jane/m/news'],
		['https://www.reddit.com/user/jane/m/tech_news/', 'user/jane/m/tech_news'],
	])('%s -> %s', (input, expected) => {
		expect(normalizeWidgetSource(input)).toBe(expected);
	});

	it.each(['', '   ', 'a', 'has space', 'r/', 'r/a', 'user/jane', 'user/jane/m', 'u/x/m/news', 'https://example.com/r/news', 'a'.repeat(30)])(
		'rejects %j',
		(input) => {
			expect(normalizeWidgetSource(input)).toBe('');
		},
	);

	it('knows which sources need a login', () => {
		for (const source of ['best', 'new', 'saved', 'user/jane/m/news']) expect(sourceNeedsLogin(source)).toBe(true);
		for (const source of ['hot', 'top', 'popular', 'all', 'r/AskReddit']) expect(sourceNeedsLogin(source)).toBe(false);
	});
});

describe('parsing', () => {
	it('parses style, posts, nsfw with defaults', () => {
		expect(parseWidgetStyle('compact')).toBe('compact');
		expect(parseWidgetStyle('weird')).toBe(WIDGET_DEFAULTS.style);
		expect(parseWidgetPosts('2')).toBe(2);
		expect(parseWidgetPosts('9')).toBe(6);
		expect([postsFor('compact', 6), postsFor('detailed', 6), postsFor('detailed', 2)]).toEqual([6, 4, 2]);
		expect(parseWidgetPosts('0')).toBe(1);
		expect(parseWidgetPosts('')).toBe(WIDGET_DEFAULTS.posts);
		expect(WIDGET_DEFAULTS.posts).toBe(4);
		expect(parseWidgetHideNsfw('')).toBe(true);
		expect(parseWidgetHideNsfw('1')).toBe(true);
		expect(parseWidgetHideNsfw('0')).toBe(false);
	});

	it('parses the details list in display order and ignores junk', () => {
		expect(parseWidgetDetails('age, score,bogus,score')).toEqual(['score', 'age']);
		expect(parseWidgetDetails('')).toEqual(WIDGET_DEFAULTS.details);
		expect(parseWidgetDetails('nothing')).toEqual(WIDGET_DEFAULTS.details);
		expect(serializeWidgetDetails(['age', 'comments'])).toBe('comments,age');
	});
});

describe('storage', () => {
	it('loads defaults when nothing is saved', async () => {
		expect(await loadWidgetSettings()).toEqual(WIDGET_DEFAULTS);
	});

	it('saves each setting as a plain string under its own key', async () => {
		await saveWidgetSettings({ source: 'AskReddit', region: 'IT', style: 'compact', posts: 2, details: ['age', 'score'], hideNsfw: false });
		expect(Object.fromEntries(store)).toEqual({
			widgetSource: 'r/AskReddit',
			widgetRegion: 'IT',
			widgetStyle: 'compact',
			widgetPosts: '2',
			widgetDetails: 'score,age',
			widgetHideNsfw: '0',
			widgetSourceChosen: '1',
		});
		expect(await loadWidgetSettings()).toMatchObject({ source: 'r/AskReddit', region: 'IT', style: 'compact', posts: 2, hideNsfw: false });
	});

	it('writes only the keys it is given', async () => {
		await saveWidgetSettings({ style: 'detailed' });
		expect([...store.keys()]).toEqual(['widgetStyle']);
	});

	it('does not mark a source as chosen when other settings change', async () => {
		await saveWidgetSettings({ style: 'compact', posts: 3 });
		expect(store.has('widgetSourceChosen')).toBe(false);
	});
});

describe('login and default source', () => {
	it('defaults to best when logged in and hot when not', () => {
		expect(defaultWidgetSource(true)).toBe('best');
		expect(defaultWidgetSource(false)).toBe('hot');
	});

	it('copies the saved login to the widget and follows it when it changes', async () => {
		await syncWidgetAuth(' abc ');
		expect(store.get('widgetSession')).toBe('abc');
		await syncWidgetAuth('new-session');
		expect(store.get('widgetSession')).toBe('new-session');
	});

	it('empties the widget login when the login is removed', async () => {
		await syncWidgetAuth('abc');
		await syncWidgetAuth('');
		expect(store.get('widgetSession')).toBe('');
	});

	it('follows the login for the source until the user picks one', async () => {
		await syncWidgetAuth('abc');
		expect(store.get('widgetSource')).toBe('best');
		expect((await loadWidgetSettings()).source).toBe('best');
		await syncWidgetAuth('');
		expect(store.get('widgetSource')).toBe('hot');
		expect((await loadWidgetSettings()).source).toBe('hot');
	});

	it('keeps a manual choice when the login changes later', async () => {
		await syncWidgetAuth('abc');
		await saveWidgetSettings({ source: 'hot' });
		await syncWidgetAuth('');
		await syncWidgetAuth('abc');
		expect(store.get('widgetSource')).toBe('hot');
		expect((await loadWidgetSettings()).source).toBe('hot');
		await saveWidgetSettings({ source: 'r/AskReddit' });
		await syncWidgetAuth('');
		expect((await loadWidgetSettings()).source).toBe('r/AskReddit');
	});

	it('shows the login-based default even before the first sync wrote it', async () => {
		store.set('widgetSession', 'abc');
		expect((await loadWidgetSettings()).source).toBe('best');
	});
});
