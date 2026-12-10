import { Hono } from 'hono';
import {
	ALL_DETAILS,
	buildWidgetData,
	DEFAULT_DETAILS,
	DEFAULT_OPTIONS,
	clampPosts,
	emptyListingReason,
	messageWidget,
	normalizeRegion,
	parseWidgetSource,
	widgetCacheId,
	withRegion,
	type RawListing,
	type WidgetText,
	type WidgetDetail,
	type WidgetOptions,
} from '../features/widget-core';
import type { Env } from '../types/env';
import { mintToken } from './token';

/**
 * Data for the Even Hub Dashboard widget.
 *
 * The Even app calls this on a timer from the phone (no WebView, no CORS), so it only needs
 * to return short display-ready text. POST carries the widget settings as JSON (the widget has no
 * custom headers, so the optional `session` cookie can only travel in the body). GET takes the same
 * fields in the query, without a session, for debugging.
 *
 * Logged-out answers are shared through the Cache API. Logged-in answers are per request: the
 * session, its token and its results are never cached or kept in module state, never logged, and
 * the response is `no-store`.
 */
const router = new Hono<{ Bindings: Env }>();

const OAUTH_ORIGIN = 'https://oauth.reddit.com';

/** Kept per worker instance so a busy instance does not mint a token for every widget refresh. */
let cached: { token: string; expiresAt: number } | null = null;

function tokenExpiryMs(token: string): number {
	try {
		const payload = token.split('.')[1] ?? '';
		const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
		if (typeof json.exp === 'number') return json.exp * 1000;
	} catch {
		/* fall through to a short default */
	}
	return Date.now() + 30 * 60 * 1000;
}

const TOKEN_CACHE_KEY = 'https://widget-cache.internal/v1/token';
const TOKEN_CACHE_MAX_SECONDS = 12 * 60 * 60;
const TOKEN_MIN_LEFT_MS = 5 * 60 * 1000;

/** The Workers edge cache, absent outside Workers (tests, Node). */
function edgeCache(): Cache | undefined {
	return (globalThis as { caches?: { default?: Cache } }).caches?.default;
}

async function readSharedToken(): Promise<{ token: string; expiresAt: number } | null> {
	try {
		const res = await edgeCache()?.match(TOKEN_CACHE_KEY);
		if (!res) return null;
		const data = (await res.json()) as { token?: unknown; expiresAt?: unknown };
		if (typeof data.token !== 'string' || typeof data.expiresAt !== 'number') return null;
		return { token: data.token, expiresAt: data.expiresAt };
	} catch {
		return null;
	}
}

async function writeSharedToken(entry: { token: string; expiresAt: number }): Promise<void> {
	const cache = edgeCache();
	if (!cache) return;
	const seconds = Math.min(Math.floor((entry.expiresAt - Date.now()) / 1000) - 3600, TOKEN_CACHE_MAX_SECONDS);
	if (seconds <= 0) return;
	await cache
		.put(TOKEN_CACHE_KEY, new Response(JSON.stringify(entry), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${seconds}` } }))
		.catch(() => undefined);
}

async function getToken(force = false): Promise<string | null> {
	if (!force) {
		if (cached && cached.expiresAt - Date.now() > TOKEN_MIN_LEFT_MS) return cached.token;
		const shared = await readSharedToken();
		if (shared && shared.expiresAt - Date.now() > TOKEN_MIN_LEFT_MS) {
			cached = shared;
			return shared.token;
		}
	}
	const minted = await mintToken(undefined);
	if (!minted.ok) return null;
	cached = { token: minted.token, expiresAt: tokenExpiryMs(minted.token) };
	await writeSharedToken(cached);
	return minted.token;
}

const CACHE_FRESH_SECONDS = 15 * 60;
const CACHE_STALE_SECONDS = 24 * 60 * 60;
const MAX_BODY_CHARS = 8192;
const MAX_SESSION_CHARS = 4096;

const cacheKey = (id: string, stale = false) => `https://widget-cache.internal/v1/${encodeURIComponent(id)}${stale ? '/stale' : ''}`;

const withCacheHeader = (res: Response, state: 'hit' | 'miss' | 'stale') => {
	const out = new Response(res.body, res);
	out.headers.set('x-widget-cache', state);
	return out;
};

interface WidgetRequest {
	source: string;
	options: WidgetOptions;
	session?: string;
}

const str = (value: unknown, max: number): string => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '');

/** Manual, forgiving validation: unknown fields ignored, bad or empty values fall back to defaults. */
export function parseWidgetRequest(input: Record<string, unknown>): WidgetRequest {
	const style = str(input.style, 20).toLowerCase() === 'compact' ? 'compact' : 'detailed';
	const postsRaw = parseInt(str(input.posts, 3), 10);
	const picked = str(input.details, 100)
		.toLowerCase()
		.split(',')
		.map((d) => d.trim())
		.filter((d): d is WidgetDetail => (ALL_DETAILS as string[]).includes(d));
	const nsfw = str(input.hideNsfw, 10).toLowerCase();
	const session = str(input.session, MAX_SESSION_CHARS);
	return {
		source: str(input.source, 100),
		session: session || undefined,
		options: {
			region: normalizeRegion(str(input.region, 10)),
			style,
			posts: clampPosts(Number.isNaN(postsRaw) ? DEFAULT_OPTIONS.posts : postsRaw, style),
			// An empty or all-invalid list means "default" (score and comments). Show nothing by choosing no known detail is not possible.
			details: picked.length ? [...new Set(picked)] : [...DEFAULT_DETAILS],
			hideNsfw: !['0', 'false', 'no'].includes(nsfw),
		},
	};
}

const errorResponse = (message: string, status = 502) => new Response(JSON.stringify({ error: message }), { status, headers: { 'content-type': 'application/json' } });
const jsonHeaders = (extra: Record<string, string> = {}) => ({ 'content-type': 'application/json', ...extra });
const respond = (data: WidgetText, headers: Record<string, string>) => new Response(JSON.stringify(data), { headers: jsonHeaders(headers) });
/** A message screen (login needed, not found...): a normal 200 widget payload with a title and a hint. */
const respondMessage = (text: WidgetText, headers: Record<string, string>) => respond(text, headers);
/** Answers about the request itself (login, source): the same for everyone asking for this source, so shared for a while. */
const SHARED_MESSAGE = { 'cache-control': `public, max-age=${CACHE_FRESH_SECONDS}`, 'x-widget-cache': 'miss' };
/** Answers about a passing problem: never kept anywhere, so the next refresh asks Reddit again and a good answer replaces the message. */
const TRANSIENT_MESSAGE = { 'cache-control': 'no-store', 'x-widget-cache': 'miss' };

async function handle(req: WidgetRequest): Promise<Response> {
	const parsed = parseWidgetSource(req.source);
	const source = withRegion(parsed, req.options.region);
	const loggedIn = !!req.session;

	if (loggedIn) return handleLoggedIn(parsed, source, req);
	if (parsed.needsLogin) return respondMessage(messageWidget('login'), SHARED_MESSAGE);

	const cache = edgeCache();
	const id = widgetCacheId(parsed, req.options);

	// Fresh copy first: Reddit is only asked once per source every 15 minutes, however many users share it.
	const fresh = await cache?.match(cacheKey(id)).catch(() => undefined);
	if (fresh) return withCacheHeader(fresh, 'hit');

	const read = async (token: string) => fetchListing(source.path, source.query, token);

	/**
	 * Any failure falls back to the last good copy (up to 24h old). Without one it is a normal 200 "Couldn't load posts" screen
	 * (a 502 would leave the widget on "Loading..." for good the first time). It is no-store and never written to the cache, so
	 * it is never served as fresh data and the next refresh that works replaces it.
	 */
	const fail = async () => {
		const stale = await cache?.match(cacheKey(id, true)).catch(() => undefined);
		if (stale) return withCacheHeader(stale, 'stale');
		return respondMessage(messageWidget('unavailable'), TRANSIENT_MESSAGE);
	};

	let token = await getToken();
	if (!token) return fail();

	let response = await read(token).catch(() => undefined);
	if (response?.status === 401) {
		token = await getToken(true);
		if (!token) return fail();
		response = await read(token).catch(() => undefined);
	}
	if (!response) return fail();
	// A subreddit that is private or quarantined to anonymous readers: tell the user how to unlock it.
	if (response.status === 403) return respondMessage(messageWidget('login'), SHARED_MESSAGE);
	if (response.status === 404) return respondMessage(messageWidget('notFound'), SHARED_MESSAGE);
	if (!response.ok) return fail();

	const listing = (await response.json().catch(() => ({}))) as RawListing;
	const data = buildWidgetData(listing, parsed, req.options);
	if (!data) {
		const reason = emptyListingReason(listing, req.options.hideNsfw);
		return reason === 'invalid' ? fail() : respondMessage(messageWidget(reason), TRANSIENT_MESSAGE);
	}

	const body = JSON.stringify(data);
	if (cache) {
		const store = (stale: boolean) =>
			cache
				.put(cacheKey(id, stale), new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${stale ? CACHE_STALE_SECONDS : CACHE_FRESH_SECONDS}` } }))
				.catch(() => undefined);
		await Promise.all([store(false), store(true)]);
	}

	return new Response(body, { headers: jsonHeaders({ 'cache-control': `public, max-age=${CACHE_FRESH_SECONDS}`, 'x-widget-cache': 'miss' }) });
}

function fetchListing(path: string, query: Record<string, string>, token: string): Promise<Response> {
	const url = new URL(`${OAUTH_ORIGIN}${path}`);
	// Room for up to 6 posts after pinned and (when hidden) NSFW ones are skipped.
	url.searchParams.set('limit', '25');
	url.searchParams.set('raw_json', '1');
	for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
	return fetch(url.toString(), { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'reddit-feed-even/1.0' } });
}

/** Per-request only: nothing here touches the Cache API or module state. */
async function handleLoggedIn(parsed: ReturnType<typeof parseWidgetSource>, source: ReturnType<typeof withRegion>, req: WidgetRequest): Promise<Response> {
	const noStore = { 'cache-control': 'no-store' };
	const minted = await mintToken(req.session);
	if (!minted.ok) return respondMessage(messageWidget('loginFailed'), noStore);

	let path = source.path;
	if (parsed.needsUsername) {
		const me = await fetch(`${OAUTH_ORIGIN}/api/v1/me?raw_json=1`, { headers: { Authorization: `Bearer ${minted.token}`, Accept: 'application/json', 'User-Agent': 'reddit-feed-even/1.0' } }).catch(() => undefined);
		const name = me?.ok ? ((await me.json().catch(() => ({}))) as { name?: unknown }).name : undefined;
		if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{3,20}$/.test(name)) return respondMessage(messageWidget('loginExpired'), noStore);
		path = path.replace('{me}', name);
	}

	const response = await fetchListing(path, source.query, minted.token).catch(() => undefined);
	if (!response) return respondMessage(messageWidget('unavailable'), noStore);
	if (response.status === 401 || response.status === 403) return respondMessage(messageWidget('noAccess'), noStore);
	if (response.status === 404) return respondMessage(messageWidget('notFound'), noStore);
	if (!response.ok) return respondMessage(messageWidget('unavailable'), noStore);

	const listing = (await response.json().catch(() => ({}))) as RawListing;
	const data = buildWidgetData(listing, parsed, req.options);
	if (!data) {
		const reason = emptyListingReason(listing, req.options.hideNsfw);
		return respondMessage(messageWidget(reason === 'invalid' ? 'unavailable' : reason), noStore);
	}
	return respond(data, noStore);
}

router.get('/', (c) => handle(parseWidgetRequest({ ...c.req.query(), session: undefined })));

router.post('/', async (c) => {
	const text = await c.req.text().catch(() => '');
	if (text.length > MAX_BODY_CHARS) return errorResponse('Body too large', 400);
	let body: unknown = {};
	if (text.trim()) {
		try {
			body = JSON.parse(text);
		} catch {
			return errorResponse('Invalid JSON', 400);
		}
	}
	if (typeof body !== 'object' || body === null || Array.isArray(body)) return errorResponse('Body must be a JSON object', 400);
	return handle(parseWidgetRequest(body as Record<string, unknown>));
});

export default router;
