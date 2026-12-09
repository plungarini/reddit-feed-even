import { Hono } from 'hono';
import type { Env } from '../types/env';

/**
 * Token service.
 *
 * Reddit's bearer token for oauth.reddit.com (`token_v2`) lives ~24h. Reddit's own web app gets
 * one with POST /svc/shreddit/token: with a `reddit_session` cookie it returns a logged-in token,
 * without one a logged-out token that can read most public listings (everything except /new).
 * A WebView cannot make this call (CORS, cookies) and Reddit rejects bare clients that omit
 * Origin/Referer/User-Agent or a JSON content type, so this route does it server-side.
 *
 * The session arrives in `X-Reddit-Session` (optional) and is never logged or stored here.
 */
const router = new Hono<{ Bindings: Env }>();

const TOKEN_URL = 'https://www.reddit.com/svc/shreddit/token';

/** The endpoint wants a CSRF value that matches in cookie and body; any random value is accepted. */
function randomCsrf(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export type MintResult = { ok: true; token: string; expires: unknown } | { ok: false; error: string; upstreamStatus?: number };

/** Asks Reddit for a token. Pass the reddit_session cookie for a logged-in token, omit it for a logged-out one. */
export async function mintToken(session: string | undefined, userAgent: string = 'reddit-feed-even/1.0'): Promise<MintResult> {
	const csrf = randomCsrf();
	let upstream: Response;
	try {
		upstream = await fetch(TOKEN_URL, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				origin: 'https://www.reddit.com',
				referer: 'https://www.reddit.com/',
				'user-agent': userAgent,
				cookie: session ? `csrf_token=${csrf}; reddit_session=${session}` : `csrf_token=${csrf}`,
			},
			body: JSON.stringify({ csrf_token: csrf }),
		});
	} catch (err) {
		return { ok: false, error: `Token request failed: ${err instanceof Error ? err.message : String(err)}` };
	}

	if (!upstream.ok) return { ok: false, error: 'Reddit refused the token request', upstreamStatus: upstream.status };

	let data: { token?: unknown; expires?: unknown };
	try {
		data = (await upstream.json()) as { token?: unknown; expires?: unknown };
	} catch {
		return { ok: false, error: 'Token request returned an unreadable response' };
	}
	if (typeof data.token !== 'string' || !data.token) return { ok: false, error: 'Token request returned no token' };
	return { ok: true, token: data.token, expires: data.expires ?? null };
}

router.post('/', async (c) => {
	const session = c.req.header('x-reddit-session')?.trim() || undefined;
	const result = await mintToken(session, c.req.header('x-reddit-user-agent') || undefined);

	if (!result.ok) {
		console.error(`[Token] ${result.error}${result.upstreamStatus ? ` (${result.upstreamStatus})` : ''}`);
		return c.json({ error: result.error, upstreamStatus: result.upstreamStatus }, 502);
	}
	return c.json({ token: result.token, expires: result.expires }, 200, { 'cache-control': 'no-store' });
});

export default router;
