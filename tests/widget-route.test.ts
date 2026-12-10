import { readFileSync } from 'node:fs';
import { WIDGET_KEYS } from '../src/shared/widget-settings';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const listing = { data: { children: [{ kind: 't3', data: { title: 'Hello world', subreddit: 'test', score: 10, num_comments: 2 } }] } };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Minimal in-memory stand-in for caches.default. */
function memoryCache() {
	const store = new Map<string, Response>();
	return {
		store,
		match: async (key: string) => store.get(key)?.clone(),
		put: async (key: string, res: Response) => void store.set(key, res),
	};
}

const TOKEN_KEY = 'https://widget-cache.internal/v1/token';
let cache: ReturnType<typeof memoryCache>;
let reddit: ReturnType<typeof vi.fn>;
let listingOk: boolean;

async function request(path: string, init?: RequestInit) {
	// Fresh module per test so the in-isolate token cache starts empty.
	vi.resetModules();
	const { default: router } = await import('../server/routes/widget');
	const app = new Hono().route('/api/widget', router);
	return app.request(path, init);
}

beforeEach(() => {
	cache = memoryCache();
	listingOk = true;
	vi.stubGlobal('caches', { default: cache });
	reddit = vi.fn(async (url: string) => {
		if (url.includes('/svc/shreddit/token')) return json({ token: 'tok', expires: 1 });
		return listingOk ? json(listing) : json({}, 500);
	});
	vi.stubGlobal('fetch', reddit);
});
afterEach(() => vi.unstubAllGlobals());

const listingCalls = () => reddit.mock.calls.filter(([u]) => String(u).includes('oauth.reddit.com')).length;

describe('GET /api/widget cache', () => {
	it('misses, then serves the next request from cache without calling Reddit', async () => {
		const first = await request('/api/widget?source=hot');
		expect(first.status).toBe(200);
		expect(first.headers.get('x-widget-cache')).toBe('miss');
		const calls = reddit.mock.calls.length;

		const second = await request('/api/widget?source=hot');
		expect(second.status).toBe(200);
		expect(second.headers.get('x-widget-cache')).toBe('hit');
		expect(reddit.mock.calls.length).toBe(calls);
		expect(await second.json()).toEqual(await first.json());
	});

	it('stores a fresh and a stale copy with their max-age', async () => {
		await request('/api/widget?source=hot');
		const keys = [...cache.store.keys()];
		expect(keys).toHaveLength(2);
		const stale = keys.find((k) => k.endsWith('/stale'))!;
		const fresh = keys.find((k) => !k.endsWith('/stale'))!;
		expect(fresh.startsWith('https://widget-cache.internal/v1/')).toBe(true);
		expect(cache.store.get(fresh)!.headers.get('cache-control')).toContain('max-age=900');
		expect(cache.store.get(stale)!.headers.get('cache-control')).toContain('max-age=86400');
	});

	it('serves the stale copy when Reddit fails and the fresh copy is gone', async () => {
		await request('/api/widget?source=hot');
		for (const k of [...cache.store.keys()]) if (!k.endsWith('/stale')) cache.store.delete(k);
		listingOk = false;

		const res = await request('/api/widget?source=hot');
		expect(res.status).toBe(200);
		expect(res.headers.get('x-widget-cache')).toBe('stale');
	});

	it('serves the stale copy when no token can be minted', async () => {
		await request('/api/widget?source=hot');
		for (const k of [...cache.store.keys()]) if (!k.endsWith('/stale')) cache.store.delete(k);
		reddit.mockImplementation(async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }));

		const res = await request('/api/widget?source=hot');
		expect(res.headers.get('x-widget-cache')).toBe('stale');
	}, 10_000);

	it("answers a normal 200 \"Couldn't load posts\" screen on failure with an empty cache, and never stores it", async () => {
		listingOk = false;
		const res = await request('/api/widget?source=hot');
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('no-store');
		const body = await res.json();
		expect(body.logo).toBe('');
		expect(body.hint.trim()).toBe('Try again in a few minutes');
		expect(shown(body).map((l: string) => l.trim())).toEqual(["Couldn't load posts"]);
		expect(cache.store.size).toBeLessThanOrEqual(1); // at most the shared token, never a widget copy
		for (const k of cache.store.keys()) expect(k).toBe(TOKEN_KEY);
	});

	it('replaces the error screen once Reddit answers again (the error was never cached)', async () => {
		listingOk = false;
		await request('/api/widget?source=hot');
		listingOk = true;
		const res = await request('/api/widget?source=hot');
		const body = await res.json();
		expect(res.headers.get('x-widget-cache')).toBe('miss');
		expect(body.logo).toBe('');
		expect(body.hint).toBe('');
		expect(shown(body).join(' ')).toContain('Hello world');
	});

	it('also shows the same friendly screen for a 429, a network failure and a failed token, with no cached copy', async () => {
		reddit.mockImplementation(async (url: string) => (url.includes('/svc/shreddit/token') ? json({ token: 'tok' }) : json({}, 429)));
		let body = await (await request('/api/widget?source=hot')).json();
		expect(body.hint.trim()).toBe('Try again in a few minutes');
		reddit.mockImplementation(async (url: string) => {
			if (url.includes('/svc/shreddit/token')) return json({ token: 'tok' });
			throw new TypeError('network down');
		});
		body = await (await request('/api/widget?source=rising')).json();
		expect(body.hint.trim()).toBe('Try again in a few minutes');
		reddit.mockImplementation(async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }));
		body = await (await request('/api/widget?source=top')).json();
		expect(shown(body).map((l: string) => l.trim())).toEqual(["Couldn't load posts"]);
	}, 10_000);

	it('says so when every post is NSFW and filtered, or the feed is empty, without caching it', async () => {
		reddit.mockImplementation(async (url: string) => (url.includes('/svc/shreddit/token') ? json({ token: 'tok' }) : json({ data: { children: [{ kind: 't3', data: { title: 'x', over_18: true } }] } })));
		let body = await (await request('/api/widget?source=hot')).json();
		expect(shown(body).map((l: string) => l.trim())).toEqual(['Only NSFW posts here']);
		expect(body.hint.trim()).toBe('Show NSFW in Settings');
		reddit.mockImplementation(async (url: string) => (url.includes('/svc/shreddit/token') ? json({ token: 'tok' }) : json({ data: { children: [] } })));
		body = await (await request('/api/widget?source=rising')).json();
		expect(shown(body).map((l: string) => l.trim())).toEqual(['No posts here yet']);
		for (const k of cache.store.keys()) expect(k).toBe(TOKEN_KEY);
	});

	it('shares one cache entry between equivalent sources', async () => {
		await request('/api/widget?source=hot');
		const calls = listingCalls();
		const res = await request('/api/widget?source=HOT');
		expect(res.headers.get('x-widget-cache')).toBe('hit');
		expect(listingCalls()).toBe(calls);
		expect(cache.store.size).toBe(2);
	});

	it('works without the Cache API', async () => {
		vi.stubGlobal('caches', undefined);
		const res = await request('/api/widget?source=hot');
		expect(res.status).toBe(200);
		expect(res.headers.get('x-widget-cache')).toBe('miss');
	});
});

describe('GET /api/widget token cache', () => {
	const TOKEN_KEY = 'https://widget-cache.internal/v1/token';
	const jwt = (expSeconds: number) => `h.${btoa(JSON.stringify({ exp: expSeconds }))}.s`;
	const mints = () => reddit.mock.calls.filter(([u]) => String(u).includes('/svc/shreddit/token')).length;
	const tokenResponse = (token: string, expiresAt: number) =>
		new Response(JSON.stringify({ token, expiresAt }), { headers: { 'content-type': 'application/json' } });

	it('reuses a token stored in the Cache API without minting', async () => {
		cache.store.set(TOKEN_KEY, tokenResponse('shared-tok', Date.now() + 3 * 3600 * 1000));
		const res = await request('/api/widget?source=hot');
		expect(res.status).toBe(200);
		expect(mints()).toBe(0);
		const auth = reddit.mock.calls.find(([u]) => String(u).includes('oauth.reddit.com'))![1].headers.Authorization;
		expect(auth).toBe('Bearer shared-tok');
	});

	it('writes a minted token to the Cache API', async () => {
		const token = jwt(Math.floor(Date.now() / 1000) + 24 * 3600);
		reddit.mockImplementation(async (url: string) => (url.includes('/svc/shreddit/token') ? json({ token, expires: 1 }) : json(listing)));
		await request('/api/widget?source=hot');
		const stored = cache.store.get(TOKEN_KEY)!;
		expect(stored).toBeDefined();
		expect((await stored.clone().json()).token).toBe(token);
		expect(stored.headers.get('cache-control')).toContain('max-age=');
	});

	it('mints and overwrites the cached token after a 401', async () => {
		const fresh = jwt(Math.floor(Date.now() / 1000) + 24 * 3600);
		cache.store.set(TOKEN_KEY, tokenResponse('old-tok', Date.now() + 3 * 3600 * 1000));
		reddit.mockImplementation(async (url: string, init?: { headers?: Record<string, string> }) => {
			if (url.includes('/svc/shreddit/token')) return json({ token: fresh, expires: 1 });
			return init?.headers?.Authorization === 'Bearer old-tok' ? json({}, 401) : json(listing);
		});
		const res = await request('/api/widget?source=hot');
		expect(res.status).toBe(200);
		expect(mints()).toBe(1);
		expect((await cache.store.get(TOKEN_KEY)!.clone().json()).token).toBe(fresh);
	});
});

const post = (body: unknown, raw = false) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ? (body as string) : JSON.stringify(body) });
/** The lines a widget response shows, in field order (blank lines dropped). */
const shown = (body: Record<string, string>, suffix = '') =>
	['post0', 'post1', 'post2', 'post3', 'div0', 'div1', 'div2'].flatMap((name) => (body[`${name}${suffix}`] ?? '').split('\n')).filter((line) => line.trim());
const oauthUrls = () => reddit.mock.calls.map(([u]) => String(u)).filter((u) => u.includes('oauth.reddit.com'));

describe('POST /api/widget', () => {
	it('reads the settings from the JSON body and ignores unknown fields', async () => {
		const res = await request('/api/widget', post({ source: 'popular', region: 'it', style: 'detailed', posts: '2', details: 'score', hideNsfw: '1', extra: 'x' }));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).not.toHaveProperty('footerWide');
		expect(shown(body, 'Wide')).toEqual([' [ 10 ↑ ]', ' > Hello world']);
		expect(body).not.toHaveProperty('thumb');
		expect(oauthUrls()[0]).toContain('/r/popular/hot');
		expect(oauthUrls()[0]).toContain('geo_filter=IT');
	});

	it('shows as many posts as the stored setting says, sent the way manifest.json builds the body', async () => {
		reddit.mockImplementation(async (url: string) =>
			url.includes('/svc/shreddit/token') ? json({ token: 'tok' }) : json({ data: { children: [1, 2, 3, 4, 5, 6].map((n) => ({ kind: 't3', data: { title: `Post ${n}` } })) } }),
		);
		const manifest = JSON.parse(readFileSync(new URL('../public/widget/manifest.json', import.meta.url), 'utf8'));
		expect(manifest.config.posts.source.localStorage).toBe(WIDGET_KEYS.posts);
		expect(manifest.data.request.body.posts.from).toBe('config.posts');
		for (const style of ['compact', 'detailed']) {
			for (const posts of ['1', '2', '3', '4', '5', '6']) {
				const body = await (await request('/api/widget', post({ style, posts }))).json();
				for (const suffix of ['', 'Wide'] as const) expect(shown(body, suffix).filter((l: string) => l.startsWith(' > ')), `${style} ${posts}`).toHaveLength(Math.min(Number(posts), style === 'compact' ? 6 : 4));
			}
		}
	});

	it('applies the region only to popular', async () => {
		await request('/api/widget', post({ source: 'all', region: 'IT' }));
		expect(oauthUrls()[0]).toContain('/r/all/hot');
		expect(oauthUrls()[0]).not.toContain('geo_filter=IT');
	});

	it('falls back to defaults for empty or invalid values', async () => {
		const res = await request('/api/widget', post({ source: '', region: 'zzzz', style: 'x', posts: '99', details: 'nope', hideNsfw: '' }));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).not.toHaveProperty('footer');
		expect(shown(body).length).toBeGreaterThan(0);
	});

	it('rejects bad JSON, non-objects and oversized bodies', async () => {
		expect((await request('/api/widget', post('{nope', true))).status).toBe(400);
		expect((await request('/api/widget', post('[1]', true))).status).toBe(400);
		expect((await request('/api/widget', post({ source: 'x'.repeat(20000) }))).status).toBe(400);
	});

	it('keys the cache on region, style, posts, details and hideNsfw', async () => {
		await request('/api/widget', post({ source: 'popular', region: 'IT' }));
		const calls = listingCalls();
		expect((await request('/api/widget', post({ source: 'popular', region: 'it' }))).headers.get('x-widget-cache')).toBe('hit');
		for (const change of [{ region: 'US' }, { style: 'compact' }, { posts: '1' }, { details: 'age' }, { hideNsfw: '0' }]) {
			const res = await request('/api/widget', post({ source: 'popular', region: 'IT', ...change }));
			expect(res.headers.get('x-widget-cache')).toBe('miss');
		}
		expect(listingCalls()).toBe(calls + 5);
	});

	it('answers a login-needed source with a friendly widget, not an error, without calling Reddit', async () => {
		for (const source of ['new', 'saved', 'user/bob/m/news']) {
			const res = await request('/api/widget', post({ source }));
			expect(res.status).toBe(200);
			const body = await res.json();
			expect(shown(body).map((l: string) => l.trim())).toEqual(['Log in to see this feed']);
			expect(body.hint.trim()).toBe('Open Reddit Feed settings');
			expect(body.logo).toBe('');
		}
		expect(reddit).not.toHaveBeenCalled();
	});

	it('turns a 403 on a private subreddit into the login-needed widget', async () => {
		reddit.mockImplementation(async (url: string) => (url.includes('/svc/shreddit/token') ? json({ token: 'tok' }) : json({}, 403)));
		const res = await request('/api/widget', post({ source: 'privatesub' }));
		expect(res.status).toBe(200);
		expect(shown(await res.json(), 'Wide')[0]).toContain('Log in to see this feed');
	});
});

describe('POST /api/widget logged in', () => {
	const SECRET = 'sess-secret-123';
	let logSpy: ReturnType<typeof vi.spyOn>;
	beforeEach(() => {
		logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
		reddit.mockImplementation(async (url: string, init?: { headers?: Record<string, string> }) => {
			if (url.includes('/svc/shreddit/token')) return json({ token: `tok-for-${(init?.headers?.cookie ?? '').includes(SECRET) ? 'user' : 'anon'}`, expires: 1 });
			if (url.includes('/api/v1/me')) return json({ name: 'bob_1' });
			return json(listing);
		});
	});
	afterEach(() => logSpy.mockRestore());

	it('never touches the Cache API and returns no-store', async () => {
		const spies = { match: vi.spyOn(cache, 'match'), put: vi.spyOn(cache, 'put') };
		const res = await request('/api/widget', post({ source: 'best', session: SECRET }));
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(spies.match).not.toHaveBeenCalled();
		expect(spies.put).not.toHaveBeenCalled();
		expect(cache.store.size).toBe(0);
		const auth = reddit.mock.calls.find(([u]) => String(u).includes('oauth.reddit.com'))![1].headers.Authorization;
		expect(auth).toBe('Bearer tok-for-user');
		expect(await res.text()).not.toContain(SECRET);
	});

	it('reads private sources: multireddit and saved (username from /api/v1/me)', async () => {
		await request('/api/widget', post({ source: 'user/bob_1/m/news', session: SECRET }));
		expect(oauthUrls()[0]).toContain('/user/bob_1/m/news/hot');
		await request('/api/widget', post({ source: 'saved', session: SECRET }));
		expect(oauthUrls().some((u) => u.includes('/user/bob_1/saved'))).toBe(true);
	});

	it('shows a friendly widget when the login does not work, still no-store', async () => {
		reddit.mockImplementation(async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }));
		const res = await request('/api/widget', post({ source: 'best', session: SECRET }));
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(shown(await res.json())[0]).toContain("Couldn't log you in");
	});

	it('explains each logged-in failure in plain words, no-store, without leaking the session', async () => {
		const title = async (status: number, source = 'best') => {
			reddit.mockImplementation(async (url: string) => {
				if (url.includes('/svc/shreddit/token')) return json({ token: 'tok', expires: 1 });
				if (url.includes('/api/v1/me')) return json({}, 500);
				return json({}, status);
			});
			const res = await request('/api/widget', post({ source, session: SECRET }));
			expect(res.status).toBe(200);
			expect(res.headers.get('cache-control')).toBe('no-store');
			const text = await res.text();
			expect(text).not.toContain(SECRET);
			const body = JSON.parse(text);
			return [shown(body)[0].trim(), body.hint.trim()];
		};
		expect(await title(403)).toEqual(['No access to this feed', 'Try another source in Settings']);
		expect(await title(404)).toEqual(['Feed not found', 'Check the source in Settings']);
		expect(await title(500)).toEqual(["Couldn't load posts", 'Try again in a few minutes']);
		expect(await title(200, 'saved')).toEqual(['Your login has expired', 'Sign in again in Settings']);
	});

	it('never logs the session', async () => {
		const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		await request('/api/widget', post({ source: 'best', session: SECRET }));
		expect(JSON.stringify([...logSpy.mock.calls, ...errSpy.mock.calls])).not.toContain(SECRET);
		errSpy.mockRestore();
	});

	it('ignores a session in the GET query', async () => {
		const res = await request(`/api/widget?source=best&session=${SECRET}`);
		expect(res.headers.get('x-widget-cache')).toBe('miss');
		expect(JSON.stringify(reddit.mock.calls)).not.toContain(SECRET);
	});
});

describe('widget payload shape', () => {
	const FIELDS = ['post0', 'post1', 'post2', 'post3', 'post0Wide', 'post1Wide', 'post2Wide', 'post3Wide', 'div0', 'div1', 'div2', 'div0Wide', 'div1Wide', 'div2Wide', 'hint', 'hintWide', 'logo'];
	it('is text only and has exactly the bound fields, for data and for message states', async () => {
		expect(Object.keys(await (await request('/api/widget?source=hot')).json()).sort()).toEqual([...FIELDS].sort());
		expect(Object.keys(await (await request('/api/widget?source=new')).json()).sort()).toEqual([...FIELDS].sort());
		expect(reddit.mock.calls.some(([u]) => /preview\.redd\.it|external-preview/.test(String(u)))).toBe(false);
	});
});
