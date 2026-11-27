import { Hono } from 'hono';
import type { Env } from '../types/env';
import {
	buildCacheKey,
	clampFreshSeconds,
	fetchWithCache,
	isCacheablePath,
	KvFeedStore,
	LayeredFeedStore,
	MemoryFeedStore,
	type UpstreamResult,
} from '../utils/feed-cache';

const router = new Hono<{ Bindings: Env }>();

// One memory layer per isolate; KV (when bound) shares copies between isolates.
const memoryStore = new MemoryFeedStore();
const FORWARDED_HEADERS = ['content-type', 'retry-after', 'x-ratelimit-used', 'x-ratelimit-remaining', 'x-ratelimit-reset'];

function buildProxyHeaders(response: Response): Headers {
	const headers = new Headers();

	for (const headerName of FORWARDED_HEADERS) {
		const value = response.headers.get(headerName);
		if (value) headers.set(headerName, value);
	}

	return headers;
}

// ─── Auth test endpoint ─────────────────
router.get('/test-auth', async (c) => {
	try {
		const token = c.req.header('x-reddit-token');
		const session = c.req.header('x-reddit-session');

		const cookies: string[] = [];
		if (token) cookies.push(`token_v2=${token}`);
		if (session) cookies.push(`reddit_session=${session}`);

		const headers: Record<string, string> = {
			'User-Agent': c.req.header('x-reddit-user-agent') || 'reddit-feed-even/1.0',
			Accept: 'application/json',
		};
		if (cookies.length > 0) {
			headers['Cookie'] = cookies.join('; ');
		}

		const response = await fetch('https://www.reddit.com/api/me.json', {
			headers,
			redirect: 'manual',
		});

		const text = await response.text();

		if (response.status === 305 || response.status === 302 || response.status === 301) {
			return c.json({
				status: response.status,
				authenticated: false,
				username: null,
				error: `Redirect to: ${response.headers.get('location')}`,
			});
		}

		let data;
		try {
			data = JSON.parse(text);
		} catch (e) {
			return c.json({
				status: response.status,
				authenticated: false,
				username: null,
				error: 'Not valid JSON response',
				bodyPreview: text.slice(0, 200),
			});
		}

		const username = data.name || data.data?.name || null;
		return c.json({
			status: response.status,
			authenticated: !!username,
			username: username,
			rawKeys: Object.keys(data),
			error: data.error || null,
		});
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return c.json({ error: message }, 500);
	}
});

// ─── Reddit API proxy ───────────────────
async function fetchFromReddit(url: string, headers: Record<string, string>): Promise<UpstreamResult> {
	const response = await fetch(url, { headers, redirect: 'follow' });
	const body = await response.text();
	if (!response.ok) {
		console.error(
			`[Proxy] Reddit API error: ${response.status} retry-after=${response.headers.get('retry-after')} reset=${response.headers.get('x-ratelimit-reset')}`,
			body.slice(0, 300),
		);
	}
	return {
		status: response.status,
		body,
		contentType: response.headers.get('content-type') ?? '',
		headers: buildProxyHeaders(response),
	};
}

router.all('/:proxyPath{.+}', async (c) => {
	try {
		const path = c.req.param('proxyPath');
		const redditUrl = new URL(`${c.env?.REDDIT_ORIGIN ?? 'https://www.reddit.com'}/${path}`);
		const query = c.req.query();
		for (const [k, v] of Object.entries(query)) {
			redditUrl.searchParams.set(k, String(v));
		}

		const token = c.req.header('x-reddit-token');
		const session = c.req.header('x-reddit-session');
		const ua = c.req.header('x-reddit-user-agent') || 'reddit-feed-even/1.0';

		const cookies: string[] = [];
		if (token) cookies.push(`token_v2=${token}`);
		if (session) cookies.push(`reddit_session=${session}`);

		const headers: Record<string, string> = {
			'User-Agent': ua,
			Accept: 'application/json',
		};
		if (cookies.length > 0) {
			headers['Cookie'] = cookies.join('; ');
		}

		// Anonymous public listings are shared between users; anything with cookies is personal and bypasses the cache.
		const shareable = c.req.method === 'GET' && cookies.length === 0 && isCacheablePath(path);

		let result: UpstreamResult & { cacheStatus: string; ageSeconds: number };
		if (shareable) {
			const store = new LayeredFeedStore(memoryStore, c.env?.FEED_CACHE ? new KvFeedStore(c.env.FEED_CACHE) : null);
			const cached = await fetchWithCache({
				key: buildCacheKey(path, query),
				store,
				freshSeconds: clampFreshSeconds(c.env?.FEED_CACHE_TTL_SECONDS),
				fetchUpstream: () => fetchFromReddit(redditUrl.toString(), headers),
			});
			result = {
				status: cached.status,
				body: cached.body,
				contentType: cached.contentType,
				headers: cached.headers ?? new Headers({ 'content-type': cached.contentType }),
				cacheStatus: cached.cacheStatus,
				ageSeconds: cached.ageSeconds,
			};
		} else {
			result = { ...(await fetchFromReddit(redditUrl.toString(), headers)), cacheStatus: 'BYPASS', ageSeconds: 0 };
		}

		const responseHeaders = new Headers(result.headers);
		responseHeaders.set('x-cache', result.cacheStatus);
		if (result.cacheStatus === 'HIT' || result.cacheStatus === 'STALE') {
			responseHeaders.set('x-cache-age', String(result.ageSeconds));
		}
		return new Response(result.body || (result.status >= 400 ? JSON.stringify({ error: `Reddit API error: ${result.status}` }) : ''), {
			status: result.status,
			headers: responseHeaders,
		});
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return c.json({ error: message }, 500);
	}
});

export default router;
