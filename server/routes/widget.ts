import { Hono } from 'hono';
import { buildWidgetData, parseWidgetSource, type RawListing } from '../features/widget-core';
import type { Env } from '../types/env';
import { mintToken } from './token';

/**
 * Data for the Even Hub Dashboard widget.
 *
 * The Even app calls this on a timer from the phone (no WebView, no CORS), so it only needs
 * to return short display-ready text. It reads public listings with a logged-out token and
 * never sees the user's login. `source` is the feed or subreddit the user picked in Settings.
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

async function getToken(force = false): Promise<string | null> {
	if (!force && cached && cached.expiresAt - Date.now() > 5 * 60 * 1000) return cached.token;
	const minted = await mintToken(undefined);
	if (!minted.ok) return null;
	cached = { token: minted.token, expiresAt: tokenExpiryMs(minted.token) };
	return minted.token;
}

router.get('/', async (c) => {
	const source = parseWidgetSource(c.req.query('source'));
	const url = new URL(`${OAUTH_ORIGIN}${source.path}`);
	url.searchParams.set('limit', '10');
	url.searchParams.set('raw_json', '1');
	for (const [key, value] of Object.entries(source.query)) url.searchParams.set(key, value);

	const read = async (token: string) =>
		fetch(url.toString(), { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'reddit-feed-even/1.0' } });

	let token = await getToken();
	if (!token) return c.json({ error: 'Could not get a Reddit token' }, 502);

	let response = await read(token);
	if (response.status === 401) {
		token = await getToken(true);
		if (!token) return c.json({ error: 'Could not get a Reddit token' }, 502);
		response = await read(token);
	}
	// A non-2xx answer makes the Even app keep the last content it showed.
	if (!response.ok) return c.json({ error: `Reddit answered ${response.status}` }, 502);

	const data = buildWidgetData((await response.json().catch(() => ({}))) as RawListing, source);
	if (!data) return c.json({ error: 'Nothing to show' }, 502);

	return c.json(data, 200, { 'cache-control': 'public, max-age=60' });
});

export default router;
