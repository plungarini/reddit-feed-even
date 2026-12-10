/**
 * Bearer token for oauth.reddit.com.
 *
 * Reddit's `token_v2` is a JWT that lives about 24 hours. The long-lived `reddit_session`
 * cookie can mint new ones, but only the worker can make that call (see server/routes/token.ts),
 * so this class asks the worker whenever the current token is missing or near expiry.
 * With no session saved it asks for a logged-out token instead, which reads most public listings.
 */

import { describeLoginExpiry, jwtExpiryMs, jwtTokenKind } from '../core/auth-helpers';

export { jwtExpiryMs };

const REFRESH_MARGIN_MS = 5 * 60 * 1000;
/** A token with less than this left is still used right away, but a new one is fetched in the background. */
const BACKGROUND_REFRESH_MS = 4 * 60 * 60 * 1000;
/** Do not retry a failed background refresh more often than this. */
const BACKGROUND_RETRY_MS = 5 * 60 * 1000;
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
	/** Worker base URL (serves /api/token). */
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
	return session ? session.slice(-16) : 'anonymous';
}

export class TokenManager {
	private cached: { token: string; expMs: number } | null = null;
	private inflight: Promise<string> | null = null;
	private lastBackgroundAttempt = 0;
	private loggedToken = '';

	constructor(private readonly deps: TokenManagerDeps) {}

	/** A token valid for at least a few more minutes, refreshing through the worker if needed. */
	async getToken(): Promise<string> {
		if (this.isUsable(this.cached)) {
			const { token } = this.cached!;
			this.logKind(token);
			this.renewSoonIfNeeded();
			return token;
		}
		if (!this.inflight) {
			this.inflight = this.load().finally(() => {
				this.inflight = null;
			});
		}
		const token = await this.inflight;
		this.logKind(token);
		this.renewSoonIfNeeded();
		return token;
	}

	/** Start getting a token now, so the first feed request does not have to wait for one. */
	warmUp(): void {
		void this.getToken().catch((err) => console.warn('[TokenManager] Warm-up failed:', err instanceof Error ? err.message : err));
	}

	/** One line per distinct token handed out. Never logs the token, the session or the account id. */
	private logKind(token: string): void {
		if (token === this.loggedToken) return;
		this.loggedToken = token;
		console.log(`[TokenManager] token kind: ${jwtTokenKind(token)}, session saved: ${Boolean(this.deps.getSession().trim())}`);
	}

	/** A token that is valid but close to expiry is used as is while a new one is fetched in the background. */
	private renewSoonIfNeeded(): void {
		const entry = this.cached;
		if (!entry || entry.expMs - this.now() > BACKGROUND_REFRESH_MS) return;
		if (this.inflight || this.now() - this.lastBackgroundAttempt < BACKGROUND_RETRY_MS) return;
		this.lastBackgroundAttempt = this.now();
		this.inflight = this.refresh()
			.catch((err) => {
				console.warn('[TokenManager] Background renewal failed, keeping the current token:', err instanceof Error ? err.message : err);
				return entry.token;
			})
			.finally(() => {
				this.inflight = null;
			});
	}

	/** Call after a 401: forget every token we hold so the next call mints a fresh one. */
	async invalidate(): Promise<void> {
		this.cached = null;
		await this.deps.store?.clear();
	}

	private now(): number {
		return (this.deps.now ?? Date.now)();
	}

	private isUsable(entry: { token: string; expMs: number } | null): boolean {
		return entry !== null && entry.expMs - this.now() > REFRESH_MARGIN_MS;
	}

	private async load(): Promise<string> {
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

		// Do not bother Reddit with a login we can already tell is dead.
		const expiry = session ? describeLoginExpiry(session, this.now()) : null;
		if (expiry?.tone === 'error') throw new TokenRefreshError(`Your reddit_session has expired. ${expiry.text}`);

		const base = this.deps.getBaseUrl().replace(/\/$/, '');
		const doFetch = this.deps.fetchFn ?? fetch;

		let response: Response;
		try {
			response = await doFetch(`${base}/api/token`, {
				method: 'POST',
				headers: session ? { 'X-Reddit-Session': session } : {},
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
		try {
			await this.deps.store?.write(JSON.stringify({ token, sid: sessionId(session) }));
		} catch {
			/* a failed save only costs one extra refresh next start */
		}
		console.log('[TokenManager] Refreshed token, valid until', new Date(this.cached.expMs).toISOString());
		return token;
	}
}
