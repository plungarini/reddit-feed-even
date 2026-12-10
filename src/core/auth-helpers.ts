/**
 * Pure helpers for the Reddit login (the reddit_session cookie).
 * Kept free of IO so the setup guide, the settings form and the glasses copy can share them.
 */

import type { AuthConfig } from './types';

/** True when the user saved a reddit_session, i.e. they are logged in rather than browsing logged out. */
export function hasCustomAuth(auth: Partial<AuthConfig> | null | undefined): boolean {
	return Boolean(auth?.session?.trim());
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
		'Reddit is limiting logged-out browsing.',
		'Add your Reddit login in the phone app (Settings) for a higher limit.',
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

/** Whose token this is, from the `sub` claim: "loid" is logged out, "user" or "t2_..." is an account. */
export function jwtTokenKind(jwt: string): 'logged-in' | 'logged-out' | 'unknown' {
	const sub = decodeJwtPayload(jwt)?.sub;
	if (sub === 'loid') return 'logged-out';
	return typeof sub === 'string' && (sub === 'user' || sub.startsWith('t2_')) ? 'logged-in' : 'unknown';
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

export interface LoginExpiry {
	tone: 'ok' | 'warn' | 'error';
	text: string;
}

const SESSION_WARN_MS = 7 * 24 * 3_600_000;

/**
 * Plain-language state of the pasted reddit_session, or null when it is not a readable JWT.
 * An expired session cannot renew anything, so it is an error; one close to expiry is a warning.
 */
export function describeLoginExpiry(jwt: string, now: number = Date.now()): LoginExpiry | null {
	const exp = jwtExpiryMs(jwt);
	if (exp === null) return null;
	const left = exp - now;

	if (left <= 0) {
		return { tone: 'error', text: `Expired ${formatDuration(left)} ago, so it cannot sign you in. Log in to Reddit again and copy a fresh reddit_session.` };
	}
	if (left < SESSION_WARN_MS) {
		return { tone: 'warn', text: `Expires in ${formatDuration(left)}. Copy a fresh one soon.` };
	}
	const date = new Date(exp).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
	return { tone: 'ok', text: `Valid until ${date}.` };
}

/** True when an error message tells the user to (re)do their Reddit login, so the UI can offer a shortcut to Settings. */
export function needsLoginSetup(message: string | null | undefined): boolean {
	return Boolean(message && /logged-in users|reddit_session|login may be out of date/i.test(message));
}
