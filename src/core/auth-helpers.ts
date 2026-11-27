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
