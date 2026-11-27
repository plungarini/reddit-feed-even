import { describe, expect, it } from 'vitest';
import {
	buildCacheKey,
	clampFreshSeconds,
	fetchWithCache,
	isCacheablePath,
	isStorable,
	LayeredFeedStore,
	MemoryFeedStore,
	type UpstreamResult,
} from '../server/utils/feed-cache';

function upstream(status: number, body = '{"data":1}', contentType = 'application/json'): UpstreamResult {
	return { status, body, contentType, headers: new Headers({ 'content-type': contentType }) };
}

describe('isCacheablePath', () => {
	it('accepts public listings and comment threads', () => {
		for (const path of ['hot.json', 'best.json', 'r/popular/hot.json', 'r/all.json', 'comments/abc123.json', '/new.json']) {
			expect(isCacheablePath(path)).toBe(true);
		}
	});
	it('rejects everything else', () => {
		for (const path of ['api/me.json', 'user/someone/saved.json', 'message/inbox.json', 'hot', 'r/x/../../api/me.json']) {
			expect(isCacheablePath(path)).toBe(false);
		}
	});
});

describe('buildCacheKey', () => {
	it('is stable regardless of parameter order', () => {
		expect(buildCacheKey('hot.json', { limit: '75', after: 't3_x' })).toBe(buildCacheKey('/hot.json', { after: 't3_x', limit: '75' }));
	});
	it('differs per parameter value', () => {
		expect(buildCacheKey('hot.json', { limit: '25' })).not.toBe(buildCacheKey('hot.json', { limit: '75' }));
	});
});

describe('clampFreshSeconds', () => {
	it('defaults and clamps', () => {
		expect(clampFreshSeconds(undefined)).toBe(180);
		expect(clampFreshSeconds('nope')).toBe(180);
		expect(clampFreshSeconds('5')).toBe(30);
		expect(clampFreshSeconds('99999')).toBe(900);
		expect(clampFreshSeconds('240')).toBe(240);
	});
});

describe('isStorable', () => {
	it('stores only JSON 200s', () => {
		expect(isStorable(upstream(200))).toBe(true);
		expect(isStorable(upstream(200, '<html>login</html>', 'text/html'))).toBe(false);
		expect(isStorable(upstream(200, ''))).toBe(false);
		for (const status of [301, 403, 429, 500]) expect(isStorable(upstream(status))).toBe(false);
	});
});

describe('fetchWithCache', () => {
	it('misses, stores, then hits without calling Reddit again', async () => {
		let calls = 0;
		let clock = 1_000_000;
		const store = new MemoryFeedStore(10, () => clock);
		const run = () =>
			fetchWithCache({ key: 'k1', store, now: () => clock, freshSeconds: 60, fetchUpstream: async () => (calls++, upstream(200)) });

		expect((await run()).cacheStatus).toBe('MISS');
		clock += 30_000;
		const hit = await run();
		expect(hit.cacheStatus).toBe('HIT');
		expect(hit.ageSeconds).toBe(30);
		expect(calls).toBe(1);
		clock += 40_000; // 70 s old: past the 60 s fresh window
		expect((await run()).cacheStatus).toBe('MISS');
		expect(calls).toBe(2);
	});

	it('never stores a blocked or rate limited answer', async () => {
		const store = new MemoryFeedStore(10);
		const blocked = await fetchWithCache({ key: 'k2', store, fetchUpstream: async () => upstream(403, '<html>blocked</html>', 'text/html') });
		expect(blocked.status).toBe(403);
		expect(await store.get('k2')).toBeNull();
		const limited = await fetchWithCache({ key: 'k2', store, fetchUpstream: async () => upstream(429, '{}') });
		expect(limited.status).toBe(429);
		expect(await store.get('k2')).toBeNull();
	});

	it('serves the last good copy as STALE when Reddit starts failing', async () => {
		let clock = 5_000_000;
		const store = new MemoryFeedStore(10, () => clock);
		await fetchWithCache({ key: 'k3', store, now: () => clock, freshSeconds: 60, fetchUpstream: async () => upstream(200, '{"good":true}') });
		clock += 120_000;
		const stale = await fetchWithCache({ key: 'k3', store, now: () => clock, freshSeconds: 60, fetchUpstream: async () => upstream(403, 'x', 'text/html') });
		expect(stale.cacheStatus).toBe('STALE');
		expect(stale.status).toBe(200);
		expect(stale.body).toBe('{"good":true}');
		expect(stale.ageSeconds).toBe(120);

		const thrown = await fetchWithCache({
			key: 'k3',
			store,
			now: () => clock,
			freshSeconds: 60,
			fetchUpstream: async () => {
				throw new Error('network down');
			},
		});
		expect(thrown.cacheStatus).toBe('STALE');
	});

	it('propagates the error when there is nothing cached', async () => {
		await expect(
			fetchWithCache({
				key: 'k4',
				store: new MemoryFeedStore(10),
				fetchUpstream: async () => {
					throw new Error('network down');
				},
			}),
		).rejects.toThrow('network down');
	});

	it('shares one upstream call between concurrent identical requests', async () => {
		let calls = 0;
		const store = new MemoryFeedStore(10);
		const slow = async () => {
			calls++;
			await new Promise((resolve) => setTimeout(resolve, 20));
			return upstream(200);
		};
		const results = await Promise.all([1, 2, 3].map(() => fetchWithCache({ key: 'k5', store, fetchUpstream: slow })));
		expect(calls).toBe(1);
		expect(results.every((r) => r.status === 200)).toBe(true);
	});
});

describe('stores', () => {
	it('memory store expires entries and caps its size', async () => {
		let clock = 0;
		const store = new MemoryFeedStore(2, () => clock);
		const entry = { body: 'b', contentType: 'application/json', storedAt: 0 };
		await store.put('a', entry, 10);
		await store.put('b', entry, 10);
		await store.put('c', entry, 10);
		expect(await store.get('a')).toBeNull(); // evicted: oldest beyond the cap
		expect(await store.get('c')).not.toBeNull();
		clock = 11_000;
		expect(await store.get('c')).toBeNull(); // expired
	});

	it('layered store promotes secondary hits and writes to both', async () => {
		const primary = new MemoryFeedStore(10);
		const secondary = new MemoryFeedStore(10);
		const layered = new LayeredFeedStore(primary, secondary);
		const entry = { body: 'b', contentType: 'application/json', storedAt: Date.now() };
		await secondary.put('k', entry, 600);
		expect(await primary.get('k')).toBeNull();
		expect(await layered.get('k')).toEqual(entry);
		expect(await primary.get('k')).toEqual(entry);
		await layered.put('w', entry, 600);
		expect(await secondary.get('w')).toEqual(entry);
	});
});
