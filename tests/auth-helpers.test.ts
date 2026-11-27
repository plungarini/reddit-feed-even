import { describe, expect, it } from 'vitest';
import {
	checkSession,
	checkTokenV2,
	hasCustomAuth,
	normalizeCookieValue,
	rateLimitMessage,
} from '../src/core/auth-helpers';

const JWT = 'eyJ' + 'a'.repeat(120);

describe('hasCustomAuth', () => {
	it('needs both cookies', () => {
		expect(hasCustomAuth({ tokenV2: JWT, session: 'x'.repeat(50) })).toBe(true);
		expect(hasCustomAuth({ tokenV2: JWT })).toBe(false);
		expect(hasCustomAuth({ tokenV2: '  ', session: 's' })).toBe(false);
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
	it('accepts a plausible token_v2 and rejects wrong ones', () => {
		expect(checkTokenV2(JWT).ok).toBe(true);
		expect(checkTokenV2('').ok).toBe(false);
		expect(checkTokenV2('short').ok).toBe(false);
		expect(checkTokenV2('eyJ has spaces ' + 'a'.repeat(120)).ok).toBe(false);
	});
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
