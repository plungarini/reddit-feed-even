/**
 * Pure helpers for the Reddit login (token_v2 + reddit_session cookies).
 * Kept free of IO so the setup guide, the settings form and the glasses copy can share them.
 */

import type { AuthConfig } from './types';

/** True when the user saved both cookies, i.e. they are NOT on the shared connection. */
export function hasCustomAuth(auth: Partial<AuthConfig> | null | undefined): boolean {
	return Boolean(auth?.tokenV2?.trim() && auth?.session?.trim());
}

/**
 * Clean up what people paste from the browser: surrounding quotes/whitespace, a leading
 * `token_v2=` style name, and a trailing `;` all show up when copying cookies.
 */
export function normalizeCookieValue(raw: string, cookieName?: string): string {
	let value = raw.trim();
	if (cookieName) {
		const prefix = new RegExp(String.raw`^${cookieName}\s*=\s*`, 'i');
		value = value.replace(prefix, '');
	}
	value = value.replace(/;+\s*$/, '').trim();
	value = value.replace(/^["']+|["']+$/g, '').trim();
	return value;
}

export type CookieCheck = { ok: true } | { ok: false; message: string };

/** token_v2 is a long JWT that starts with "eyJ". */
export function checkTokenV2(value: string): CookieCheck {
	if (!value) return { ok: false, message: 'Paste the value of the token_v2 cookie.' };
	if (/\s/.test(value)) return { ok: false, message: 'That has spaces in it. Copy only the Value column.' };
	if (!value.startsWith('eyJ') || value.length < 100) {
		return { ok: false, message: 'token_v2 should be a long text starting with "eyJ". Re-copy it from the Value column.' };
	}
	return { ok: true };
}

/** reddit_session is also a long token; we only check it is not obviously wrong. */
export function checkSession(value: string): CookieCheck {
	if (!value) return { ok: false, message: 'Paste the value of the reddit_session cookie.' };
	if (/\s/.test(value)) return { ok: false, message: 'That has spaces in it. Copy only the Value column.' };
	if (value.length < 40) return { ok: false, message: 'That looks too short. Re-copy the whole value.' };
	return { ok: true };
}

/** Message shown on the glasses while Reddit is rate limiting the app. */
export function rateLimitMessage(retryInSeconds: number, customAuth: boolean): string {
	if (customAuth) return `Rate limited. Retrying in ${retryInSeconds}s...`;
	return [
		'The shared Reddit connection is busy.',
		'Add your own Reddit login in the phone app (Settings) for a reliable, personal feed.',
		`Retrying in ${retryInSeconds}s...`,
	].join('\n');
}

// ============================================================================
// Expiry and account checks (the cookies are JWTs, so their dates can be read offline)
// ============================================================================

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
	try {
		const payload = jwt.split('.')[1];
		if (!payload) return null;
		const padded = payload.replace(/-/g, '+').replace(/_/g, '/');
		const parsed: unknown = JSON.parse(atob(padded + '='.repeat((4 - (padded.length % 4)) % 4)));
		return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

/** Expiry of a JWT in ms since epoch, or null when it cannot be read. Never logs the token. */
export function jwtExpiryMs(jwt: string): number | null {
	const exp = decodeJwtPayload(jwt)?.exp;
	return typeof exp === 'number' && Number.isFinite(exp) ? Math.round(exp * 1000) : null;
}

/** "5 min", "7 hours", "12 days": a rough, readable size of a time span. */
export function formatDuration(ms: number): string {
	const minutes = Math.round(Math.abs(ms) / 60_000);
	if (minutes < 1) return 'less than a minute';
	if (minutes < 60) return `${minutes} min`;
	const hours = Math.round(minutes / 60);
	if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
	return `${Math.round(hours / 24)} days`;
}

export type LoginKind = 'token_v2' | 'reddit_session';
export interface LoginExpiry {
	tone: 'ok' | 'warn' | 'error';
	text: string;
}

const SESSION_WARN_MS = 7 * 24 * 3_600_000;

/**
 * Plain-language state of a pasted cookie, or null when it is not a readable JWT.
 * token_v2 normally expires within a day and renews by itself, so an old one is only a warning;
 * an expired reddit_session cannot renew anything and is an error.
 */
export function describeLoginExpiry(kind: LoginKind, jwt: string, now: number = Date.now()): LoginExpiry | null {
	const exp = jwtExpiryMs(jwt);
	if (exp === null) return null;
	const left = exp - now;

	if (kind === 'token_v2') {
		return left <= 0
			? { tone: 'warn', text: `Expired ${formatDuration(left)} ago. That is normal: token_v2 only lasts about a day and renews itself while reddit_session is valid.` }
			: { tone: 'ok', text: `Valid for another ${formatDuration(left)}. It renews itself after that.` };
	}

	if (left <= 0) {
		return { tone: 'error', text: `Expired ${formatDuration(left)} ago, so it cannot sign you in. Log in to Reddit again and copy a fresh reddit_session.` };
	}
	if (left < SESSION_WARN_MS) {
		return { tone: 'warn', text: `Expires in ${formatDuration(left)}. Copy a fresh one soon.` };
	}
	const date = new Date(exp).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
	return { tone: 'ok', text: `Valid until ${date}.` };
}

/** Warns when token_v2 and reddit_session were copied from two different Reddit accounts. */
export function accountMismatch(tokenV2: string, session: string): string | null {
	const tokenAccount = decodeJwtPayload(tokenV2)?.aid;
	const sessionAccount = decodeJwtPayload(session)?.sub;
	if (typeof tokenAccount !== 'string' || typeof sessionAccount !== 'string') return null;
	return tokenAccount === sessionAccount
		? null
		: 'token_v2 and reddit_session come from different Reddit accounts. Copy both while logged in to the same one.';
}
