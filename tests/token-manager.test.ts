import { describe, expect, it, vi } from 'vitest';
import { jwtExpiryMs, TokenManager, type TokenStore } from '../src/api/token-manager';
import { jwtTokenKind } from '../src/core/auth-helpers';

const NOW = 1_800_000_000_000;

function jwt(expMs: number): string {
	const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
	return `${b64({ alg: 'none' })}.${b64({ exp: expMs / 1000 })}.sig`;
}

function memoryStore(initial: string | null = null): TokenStore & { value: string | null } {
	const s = {
		value: initial,
		read: async () => s.value,
		write: async (v: string) => {
			s.value = v;
		},
		clear: async () => {
			s.value = null;
		},
	};
	return s;
}

function workerReturning(token: string) {
	return vi.fn(async () => new Response(JSON.stringify({ token, expires: 'x' }), { status: 200 }));
}

function make(over: Partial<ConstructorParameters<typeof TokenManager>[0]> = {}) {
	return new TokenManager({
		getSession: () => 'session-abcdefghijklmnop',
		getBaseUrl: () => 'https://worker.example/',
		now: () => NOW,
		...over,
	});
}

describe('jwtExpiryMs', () => {
	it('reads exp in ms and tolerates garbage', () => {
		expect(jwtExpiryMs(jwt(NOW + 1000))).toBe(NOW + 1000);
		expect(jwtExpiryMs('nope')).toBeNull();
		expect(jwtExpiryMs('a.b.c')).toBeNull();
	});
});

describe('TokenManager', () => {
	it('refreshes through the worker and sends the session', async () => {
		const fresh = jwt(NOW + 86_400_000);
		const fetchFn = workerReturning(fresh);
		const m = make({ fetchFn });
		expect(await m.getToken()).toBe(fresh);
		expect(fetchFn).toHaveBeenCalledTimes(1);
		const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('https://worker.example/api/token');
		expect((init.headers as Record<string, string>)['X-Reddit-Session']).toBe('session-abcdefghijklmnop');
	});

	it('shares one refresh between concurrent callers and caches the result', async () => {
		const fetchFn = workerReturning(jwt(NOW + 86_400_000));
		const m = make({ fetchFn });
		const [a, b] = await Promise.all([m.getToken(), m.getToken()]);
		expect(a).toBe(b);
		await m.getToken();
		expect(fetchFn).toHaveBeenCalledTimes(1);
	});

	it('reuses a saved token for the same session but not for another one', async () => {
		const saved = jwt(NOW + 86_400_000);
		const stored = JSON.stringify({ token: saved, sid: 'session-abcdefghijklmnop'.slice(-16) });

		const fetchFn = workerReturning('unused');
		expect(await make({ store: memoryStore(stored), fetchFn }).getToken()).toBe(saved);
		expect(fetchFn).not.toHaveBeenCalled();

		const fresh = jwt(NOW + 90_000_000);
		const otherFetch = workerReturning(fresh);
		const other = make({ store: memoryStore(stored), getSession: () => 'a-different-session-value', fetchFn: otherFetch });
		expect(await other.getToken()).toBe(fresh);
		expect(otherFetch).toHaveBeenCalledTimes(1);
	});

	it('persists a refreshed token', async () => {
		const store = memoryStore();
		const fresh = jwt(NOW + 86_400_000);
		await make({ store, fetchFn: workerReturning(fresh) }).getToken();
		expect(JSON.parse(store.value as string).token).toBe(fresh);
	});

	it('invalidate drops the cached token and forces a refresh', async () => {
		const first = jwt(NOW + 86_400_000);
		const second = jwt(NOW + 90_000_000);
		const fetchFn = vi
			.fn()
			.mockResolvedValueOnce(new Response(JSON.stringify({ token: first }), { status: 200 }))
			.mockResolvedValueOnce(new Response(JSON.stringify({ token: second }), { status: 200 }));
		const m = make({ fetchFn, store: memoryStore() });
		expect(await m.getToken()).toBe(first);
		await m.invalidate();
		expect(await m.getToken()).toBe(second);
		expect(fetchFn).toHaveBeenCalledTimes(2);
	});

	it('uses a token that is close to expiry at once and renews it in the background', async () => {
		const old = jwt(NOW + 2 * 3_600_000);
		const fresh = jwt(NOW + 86_400_000);
		const fetchFn = workerReturning(fresh);
		const store = memoryStore(JSON.stringify({ token: old, sid: 'session-abcdefghijklmnop'.slice(-16) }));
		const m = make({ store, fetchFn });
		expect(await m.getToken()).toBe(old);
		await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
		await vi.waitFor(async () => expect(await m.getToken()).toBe(fresh));
		expect(fetchFn).toHaveBeenCalledTimes(1);
	});

	it('keeps using the current token when the background renewal fails, and does not hammer the worker', async () => {
		const old = jwt(NOW + 2 * 3_600_000);
		const fetchFn = vi.fn(async () => new Response('{}', { status: 502 }));
		const store = memoryStore(JSON.stringify({ token: old, sid: 'session-abcdefghijklmnop'.slice(-16) }));
		const m = make({ store, fetchFn });
		expect(await m.getToken()).toBe(old);
		await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
		expect(await m.getToken()).toBe(old);
		expect(await m.getToken()).toBe(old);
		expect(fetchFn).toHaveBeenCalledTimes(1);
	});

	it('does not renew early when the token still has plenty of time', async () => {
		const fetchFn = workerReturning('unused');
		const good = jwt(NOW + 20 * 3_600_000);
		const store = memoryStore(JSON.stringify({ token: good, sid: 'session-abcdefghijklmnop'.slice(-16) }));
		const m = make({ store, fetchFn });
		expect(await m.getToken()).toBe(good);
		await m.getToken();
		expect(fetchFn).not.toHaveBeenCalled();
	});

	it('refuses to call Reddit with a reddit_session that is already expired', async () => {
		const fetchFn = workerReturning('unused');
		const m = make({ getSession: () => jwt(NOW - 86_400_000), fetchFn });
		await expect(m.getToken()).rejects.toThrow(/has expired/);
		expect(fetchFn).not.toHaveBeenCalled();
	});

	it('asks for a logged-out token when no session is saved, without sending any session header', async () => {
		const fresh = jwt(NOW + 86_400_000);
		const fetchFn = workerReturning(fresh);
		const m = make({ getSession: () => '', fetchFn });
		expect(await m.getToken()).toBe(fresh);
		const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
		expect(init.headers as Record<string, string>).not.toHaveProperty('X-Reddit-Session');
	});

	it('never reuses a logged-out token for a logged-in session', async () => {
		const anon = JSON.stringify({ token: jwt(NOW + 86_400_000), sid: 'anonymous' });
		const fresh = jwt(NOW + 90_000_000);
		const fetchFn = workerReturning(fresh);
		expect(await make({ store: memoryStore(anon), fetchFn }).getToken()).toBe(fresh);
		expect(fetchFn).toHaveBeenCalledTimes(1);
	});

	it('explains a refused refresh', async () => {
		const refused = make({ fetchFn: vi.fn(async () => new Response('{}', { status: 502 })) });
		await expect(refused.getToken()).rejects.toMatchObject({ name: 'TokenRefreshError', status: 502 });
	});
});

describe('token kind log', () => {
	const withSub = (sub: string) => `h.${btoa(JSON.stringify({ sub, exp: (NOW + 86_400_000) / 1000 }))}.sig`;

	it('classifies by sub and never throws', () => {
		expect(jwtTokenKind(withSub('loid'))).toBe('logged-out');
		expect(jwtTokenKind(withSub('t2_abc'))).toBe('logged-in');
		expect(jwtTokenKind(withSub('user'))).toBe('logged-in');
		expect(jwtTokenKind('a.%%%.c')).toBe('unknown');
		expect(jwtTokenKind('')).toBe('unknown');
	});

	it('logs once per distinct token, including a saved one, without secrets', async () => {
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		const saved = withSub('loid');
		const m = make({ getSession: () => '', store: memoryStore(JSON.stringify({ token: saved, sid: 'anonymous' })) });
		await m.getToken();
		await m.getToken();
		expect(log.mock.calls).toEqual([['[TokenManager] token kind: logged-out, session saved: false']]);
		log.mockRestore();
	});
});
