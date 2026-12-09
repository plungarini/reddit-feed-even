import { Hono } from 'hono';
import type { Env } from '../types/env';

/**
 * Token refresh.
 *
 * `token_v2` (the bearer for oauth.reddit.com) lives ~24h, while `reddit_session` lives months.
 * Reddit's own web app swaps one for the other with POST /svc/shreddit/token; this route does
 * the same call server-side, because a WebView cannot (CORS, cookies) and Reddit rejects bare
 * clients that omit Origin/Referer/User-Agent or send no JSON content-type.
 *
 * The session arrives in `X-Reddit-Session` and is never logged or stored here.
 */
const router = new Hono<{ Bindings: Env }>();

const TOKEN_URL = 'https://www.reddit.com/svc/shreddit/token';

/** The endpoint wants a CSRF value that matches in cookie and body; any random value is accepted. */
function randomCsrf(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

router.post('/', async (c) => {
	const session = c.req.header('x-reddit-session')?.trim();
	if (!session) return c.json({ error: 'Missing X-Reddit-Session header' }, 400);

	const csrf = randomCsrf();
	let upstream: Response;
	try {
		upstream = await fetch(TOKEN_URL, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				origin: 'https://www.reddit.com',
				referer: 'https://www.reddit.com/',
				'user-agent': c.req.header('x-reddit-user-agent') || 'reddit-feed-even/1.0',
				cookie: `csrf_token=${csrf}; reddit_session=${session}`,
			},
			body: JSON.stringify({ csrf_token: csrf }),
		});
	} catch (err) {
		return c.json({ error: `Token refresh failed: ${err instanceof Error ? err.message : String(err)}` }, 502);
	}

	if (!upstream.ok) {
		console.error(`[Token] Reddit refused the refresh: ${upstream.status}`);
		return c.json({ error: 'Reddit refused the token refresh', upstreamStatus: upstream.status }, 502);
	}

	let data: { token?: unknown; expires?: unknown };
	try {
		data = (await upstream.json()) as { token?: unknown; expires?: unknown };
	} catch {
		return c.json({ error: 'Token refresh returned an unreadable response' }, 502);
	}
	if (typeof data.token !== 'string' || !data.token) {
		return c.json({ error: 'Token refresh returned no token' }, 502);
	}

	return c.json({ token: data.token, expires: data.expires ?? null }, 200, { 'cache-control': 'no-store' });
});

export default router;
