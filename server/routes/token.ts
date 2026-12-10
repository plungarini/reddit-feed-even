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

const REDDIT_ORIGIN = 'https://www.reddit.com';
const TOKEN_URL = `${REDDIT_ORIGIN}/svc/shreddit/token`;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;
/** Waits between attempts of a cookie-less mint: Reddit's bot challenge from shared egress IPs is often transient. */
const RETRY_DELAYS_MS = [400, 800];

/** The endpoint wants a CSRF value that matches in cookie and body; any random value is accepted. */
function randomCsrf(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export type MintResult = { ok: true; token: string; expires: unknown } | { ok: false; error: string; upstreamStatus?: number };

/** One attempt. `retryable` marks the failures worth repeating: a network error or a non-JSON (challenge) answer. */
type Attempt = MintResult & { retryable?: boolean };

/**
 * Asks Reddit for a token. Pass the reddit_session cookie for a logged-in token, omit it for a logged-out one.
 * Without a session, a challenge page or network failure is retried (one attempt per delay, plus the first).
 */
export async function mintToken(session: string | undefined, userAgent: string = 'reddit-feed-even/1.0', retryDelaysMs: number[] = RETRY_DELAYS_MS): Promise<MintResult> {
	const delays = session ? [] : retryDelaysMs;
	for (let attempt = 0; ; attempt++) {
		const { retryable, ...result } = await mintOnce(session, userAgent);
		if (result.ok || !retryable || attempt >= delays.length) return result;
		await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
	}
}

async function mintOnce(session: string | undefined, userAgent: string): Promise<Attempt> {
	const csrf = randomCsrf();
	const init: RequestInit = {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			origin: REDDIT_ORIGIN,
			referer: `${REDDIT_ORIGIN}/`,
			'user-agent': userAgent,
			cookie: session ? `csrf_token=${csrf}; reddit_session=${session}` : `csrf_token=${csrf}`,
		},
		body: JSON.stringify({ csrf_token: csrf }),
		// Reddit answers cookie-less calls with a 302 that fetch would replay as a GET (HTML homepage), so redirects are followed by hand as POSTs.
		redirect: 'manual',
	};

	let upstream: Response;
	let url = TOKEN_URL;
	try {
		upstream = await fetch(url, init);
		for (let hops = 0; REDIRECT_STATUSES.has(upstream.status); hops++) {
			if (hops >= MAX_REDIRECTS) return { ok: false, error: `Token request was redirected more than ${MAX_REDIRECTS} times`, upstreamStatus: upstream.status };
			const location = upstream.headers.get('location');
			if (!location) return { ok: false, error: 'Token request was redirected without a Location', upstreamStatus: upstream.status };
			const next = new URL(location, REDDIT_ORIGIN);
			if (next.origin !== REDDIT_ORIGIN) return { ok: false, error: 'Token request was redirected to an unexpected origin', upstreamStatus: upstream.status };
			url = next.toString();
			upstream = await fetch(url, init);
		}
	} catch (err) {
		return { ok: false, error: `Token request failed: ${err instanceof Error ? err.message : String(err)}`, retryable: true };
	}

	if (!upstream.ok) return { ok: false, error: 'Reddit refused the token request', upstreamStatus: upstream.status };

	// A challenge page ("Prove your humanity") is HTML: report status and content-type only, never the body.
	let data: { token?: unknown; expires?: unknown };
	try {
		data = (await upstream.json()) as { token?: unknown; expires?: unknown };
	} catch {
		const type = upstream.headers.get('content-type') ?? 'unknown';
		return { ok: false, error: `Token request returned a non-JSON response (HTTP ${upstream.status}, ${type})`, retryable: true };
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
