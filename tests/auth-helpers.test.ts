import { describe, expect, it } from 'vitest';
import {
	checkSession,
	describeLoginExpiry,
	formatDuration,
	jwtExpiryMs,
	needsLoginSetup,
	hasCustomAuth,
	normalizeCookieValue,
	rateLimitMessage,
} from '../src/core/auth-helpers';

const JWT = 'eyJ' + 'a'.repeat(120);

describe('hasCustomAuth', () => {
	it('needs a reddit_session', () => {
		expect(hasCustomAuth({ session: 'x'.repeat(50) })).toBe(true);
		expect(hasCustomAuth({ session: '  ' })).toBe(false);
		expect(hasCustomAuth({})).toBe(false);
		expect(hasCustomAuth(null)).toBe(false);
	});
});

describe('normalizeCookieValue', () => {
	it('strips quotes, trailing semicolons and a pasted cookie name', () => {
		expect(normalizeCookieValue('  "abc123"; ')).toBe('abc123');
		expect(normalizeCookieValue('token_v2=abc123;', 'token_v2')).toBe('abc123');
		expect(normalizeCookieValue('TOKEN_V2 = abc', 'token_v2')).toBe('abc');
		expect(normalizeCookieValue('plain')).toBe('plain');
	});
});

describe('cookie checks', () => {
	it('accepts a plausible reddit_session and rejects wrong ones', () => {
		expect(checkSession('s'.repeat(60)).ok).toBe(true);
		expect(checkSession('').ok).toBe(false);
		expect(checkSession('tiny').ok).toBe(false);
	});
});

describe('rateLimitMessage', () => {
	it('suggests custom tokens on the shared connection', () => {
		const msg = rateLimitMessage(12, false);
		expect(msg).toContain('Settings');
		expect(msg).toContain('12s');
		expect(msg.toLowerCase()).not.toContain('error');
	});
	it('keeps the plain message for users with their own login', () => {
		expect(rateLimitMessage(5, true)).toBe('Rate limited. Retrying in 5s...');
	});
});


// ─── Expiry and account checks ───────────────────────────────────────────────

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function jwt(payload: Record<string, unknown>): string {
	const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
	return `${b64({ alg: 'none' })}.${b64(payload)}.sig`;
}
const expiring = (inMs: number, extra: Record<string, unknown> = {}) => jwt({ exp: (NOW + inMs) / 1000, ...extra });

describe('jwtExpiryMs', () => {
	it('reads exp in ms and returns null for anything unreadable', () => {
		expect(jwtExpiryMs(expiring(HOUR))).toBe(NOW + HOUR);
		expect(jwtExpiryMs('not-a-jwt')).toBeNull();
		expect(jwtExpiryMs(jwt({ sub: 'x' }))).toBeNull();
	});
});

describe('formatDuration', () => {
	it('picks a readable unit', () => {
		expect(formatDuration(20_000)).toBe('less than a minute');
		expect(formatDuration(-5 * 60_000)).toBe('5 min');
		expect(formatDuration(3 * HOUR)).toBe('3 hours');
		expect(formatDuration(HOUR)).toBe('1 hour');
		expect(formatDuration(5 * DAY)).toBe('5 days');
	});
});

describe('describeLoginExpiry', () => {


	it('treats an expired reddit_session as an error', () => {
		const r = describeLoginExpiry(expiring(-2 * DAY), NOW)!;
		expect(r.tone).toBe('error');
		expect(r.text).toContain('fresh reddit_session');
	});

	it('warns when reddit_session is about to expire and is fine otherwise', () => {
		expect(describeLoginExpiry(expiring(3 * DAY), NOW)!.tone).toBe('warn');
		const ok = describeLoginExpiry(expiring(180 * DAY), NOW)!;
		expect(ok.tone).toBe('ok');
		expect(ok.text).toMatch(/^Valid until /);
	});

	it('says nothing when the value is not a readable JWT', () => {
		expect(describeLoginExpiry('eyJ' + 'a'.repeat(120), NOW)).toBeNull();
	});
});


describe('needsLoginSetup', () => {
	it('flags login-related errors only', () => {
		expect(needsLoginSetup('Reddit only shows this to logged-in users (403). Add your Reddit login in Settings.')).toBe(true);
		expect(needsLoginSetup('Your reddit_session has expired. Log in again.')).toBe(true);
		expect(needsLoginSetup('Network error: Failed to fetch')).toBe(false);
		expect(needsLoginSetup(null)).toBe(false);
	});
});
