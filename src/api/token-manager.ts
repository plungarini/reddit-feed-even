/**
 * Bearer token for oauth.reddit.com.
 *
 * Reddit's `token_v2` is a JWT that lives about 24 hours. The long-lived `reddit_session`
 * cookie can mint new ones, but only the worker can make that call (see server/routes/token.ts),
 * so this class asks the worker whenever the current token is missing or near expiry.
 */

import { describeLoginExpiry, jwtExpiryMs } from '../core/auth-helpers';

export { jwtExpiryMs };

const REFRESH_MARGIN_MS = 5 * 60 * 1000;
/** Used when a refreshed token has no readable `exp` claim. */
const FALLBACK_LIFETIME_MS = 60 * 60 * 1000;

export interface TokenStore {
	read(): Promise<string | null>;
	write(value: string): Promise<void>;
	clear(): Promise<void>;
}

export interface TokenManagerDeps {
	/** The long-lived reddit_session cookie. */
	getSession: () => string;
	/** The token_v2 the user pasted in Settings, used until it nears expiry. */
	getSeedToken: () => string;
	/** Worker base URL (the same one used for the feed proxy). */
	getBaseUrl: () => string;
	store?: TokenStore;
	fetchFn?: typeof fetch;
	now?: () => number;
}

export class TokenRefreshError extends Error {
	constructor(
		message: string,
		readonly status?: number,
	) {
		super(message);
		this.name = 'TokenRefreshError';
	}
}

/** Short stable id of a session, so a saved token is never reused for a different login. */
function sessionId(session: string): string {
	return session.slice(-16);
}

export class TokenManager {
	private cached: { token: string; expMs: number } | null = null;
	private inflight: Promise<string> | null = null;
	private skipSeed = false;

	constructor(private readonly deps: TokenManagerDeps) {}

	/** A token valid for at least a few more minutes, refreshing through the worker if needed. */
	async getToken(): Promise<string> {
		if (this.isUsable(this.cached)) return this.cached!.token;
		if (!this.inflight) {
			this.inflight = this.load().finally(() => {
				this.inflight = null;
			});
		}
		return this.inflight;
	}

	/** Call after a 401: forget every token we hold so the next call mints a fresh one. */
	async invalidate(): Promise<void> {
		this.cached = null;
		this.skipSeed = true;
		await this.deps.store?.clear();
	}

	private now(): number {
		return (this.deps.now ?? Date.now)();
	}

	private isUsable(entry: { token: string; expMs: number } | null): boolean {
		return entry !== null && entry.expMs - this.now() > REFRESH_MARGIN_MS;
	}

	private async load(): Promise<string> {
		const seed = this.deps.getSeedToken().trim();
		if (seed && !this.skipSeed) {
			const entry = { token: seed, expMs: jwtExpiryMs(seed) ?? 0 };
			if (this.isUsable(entry)) {
				this.cached = entry;
				return seed;
			}
		}

		const saved = await this.readSaved();
		if (saved) {
			this.cached = saved;
			return saved.token;
		}

		return this.refresh();
	}

	private async readSaved(): Promise<{ token: string; expMs: number } | null> {
		if (!this.deps.store) return null;
		try {
			const raw = await this.deps.store.read();
			if (!raw) return null;
			const parsed = JSON.parse(raw) as { token?: unknown; sid?: unknown };
			if (typeof parsed.token !== 'string' || parsed.sid !== sessionId(this.deps.getSession())) return null;
			const entry = { token: parsed.token, expMs: jwtExpiryMs(parsed.token) ?? 0 };
			return this.isUsable(entry) ? entry : null;
		} catch {
			return null;
		}
	}

	private async refresh(): Promise<string> {
		const session = this.deps.getSession().trim();
		if (!session) throw new TokenRefreshError('No reddit_session saved. Add your Reddit login in Settings.');

		// Do not bother Reddit with a login we can already tell is dead.
		const expiry = describeLoginExpiry('reddit_session', session, this.now());
		if (expiry?.tone === 'error') throw new TokenRefreshError(`Your reddit_session has expired. ${expiry.text}`);

		const base = this.deps.getBaseUrl().replace(/\/$/, '');
		const doFetch = this.deps.fetchFn ?? fetch;

		let response: Response;
		try {
			response = await doFetch(`${base}/api/token`, {
				method: 'POST',
				headers: { 'X-Reddit-Session': session },
				signal: AbortSignal.timeout(20_000),
			});
		} catch (err) {
			throw new TokenRefreshError(`Could not reach the token service: ${err instanceof Error ? err.message : String(err)}`);
		}

		if (!response.ok) {
			throw new TokenRefreshError(
				`Reddit would not renew the login (${response.status}). Your reddit_session may have expired; paste a fresh one in Settings.`,
				response.status,
			);
		}

		const data = (await response.json().catch(() => null)) as { token?: unknown } | null;
		if (!data || typeof data.token !== 'string' || !data.token) {
			throw new TokenRefreshError('The token service returned no token.');
		}

		const token = data.token;
		this.cached = { token, expMs: jwtExpiryMs(token) ?? this.now() + FALLBACK_LIFETIME_MS };
		this.skipSeed = false;
		try {
			await this.deps.store?.write(JSON.stringify({ token, sid: sessionId(session) }));
		} catch {
			/* a failed save only costs one extra refresh next start */
		}
		console.log('[TokenManager] Refreshed token, valid until', new Date(this.cached.expMs).toISOString());
		return token;
	}
}
