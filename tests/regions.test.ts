import { describe, expect, it, vi } from 'vitest';
import { RedditClient } from '../src/api/reddit-client';
import { DEFAULT_CONFIG, mergeConfig } from '../src/core/config';
import { REGIONS, geoFilterFor, isPopularListing, normalizeRegion } from '../src/shared/regions';

describe('regions', () => {
	it('lists GLOBAL first and only verified countries (no US, BR or NL)', () => {
		expect(REGIONS[0].code).toBe('GLOBAL');
		const codes = REGIONS.map((region) => region.code);
		expect(codes).toContain('IT');
		for (const missing of ['US', 'BR', 'NL']) expect(codes).not.toContain(missing);
		expect(new Set(codes).size).toBe(codes.length);
	});

	it('falls back to GLOBAL for unknown values and accepts lower case', () => {
		expect(normalizeRegion('it')).toBe('IT');
		expect(normalizeRegion('XX')).toBe('GLOBAL');
		expect(normalizeRegion(undefined)).toBe('GLOBAL');
	});

	it('recognises only popular listings', () => {
		for (const path of ['/r/popular', '/r/popular.json', '/r/popular/hot', '/r/popular/top.json', '/r/popular/rising/', '/r/popular/new']) {
			expect(isPopularListing(path), path).toBe(true);
		}
		for (const path of ['/r/all/hot', '/hot.json', '/r/popularmemes/hot', '/r/popular/comments/abc', '/comments/abc.json', '/r/AskReddit/hot']) {
			expect(isPopularListing(path), path).toBe(false);
		}
	});

	it('sends geo_filter only for popular', () => {
		expect(geoFilterFor('/r/popular/hot', 'IT')).toBe('IT');
		expect(geoFilterFor('/r/popular.json', undefined)).toBe('GLOBAL');
		expect(geoFilterFor('/r/all/hot', 'IT')).toBeUndefined();
	});
});

describe('region setting', () => {
	it('defaults to GLOBAL and survives a config merge', () => {
		expect(DEFAULT_CONFIG.region).toBe('GLOBAL');
		expect(mergeConfig(DEFAULT_CONFIG, { region: 'IT' }).region).toBe('IT');
		expect(mergeConfig(DEFAULT_CONFIG, {}).region).toBe('GLOBAL');
		expect(mergeConfig(DEFAULT_CONFIG, { region: 'ZZ' }).region).toBe('GLOBAL');
	});
});

describe('RedditClient region', () => {
	async function requestedUrls(region: string, feeds: Array<{ endpoint?: string; subreddit?: string; sort?: string }>) {
		const urls: string[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				urls.push(url);
				return new Response(JSON.stringify({ data: { children: [], after: null } }), { status: 200 });
			}),
		);
		const auth = { getConfig: () => ({ session: '' }), initialize: async () => undefined } as never;
		const limiter = { throttle: async () => undefined, updateFromHeaders: () => undefined, getState: () => ({ resetSeconds: 1 }) } as never;
		const client = new RedditClient(auth, limiter, { baseUrl: 'https://example.test' }, region);
		(client as unknown as { tokens: unknown }).tokens = { getToken: async () => 'tok', invalidate: async () => undefined };
		for (const feed of feeds) await client.fetchFeed({ limit: 25, endpoint: 'hot', ...feed } as never);
		vi.unstubAllGlobals();
		return urls.map((url) => new URL(url));
	}

	it('adds geo_filter to popular listings only', async () => {
		const [popular, popularTop, all, hot, sub] = await requestedUrls('IT', [
			{ endpoint: 'r/popular' },
			{ subreddit: 'popular', sort: 'top' },
			{ endpoint: 'r/all' },
			{ endpoint: 'hot' },
			{ subreddit: 'AskReddit' },
		]);
		expect(popular.searchParams.get('geo_filter')).toBe('IT');
		expect(popularTop.searchParams.get('geo_filter')).toBe('IT');
		for (const url of [all, hot, sub]) expect(url.searchParams.has('geo_filter')).toBe(false);
	});
});
