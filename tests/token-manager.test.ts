import { describe, expect, it, vi } from 'vitest';
import { jwtExpiryMs, TokenManager, TokenRefreshError, type TokenStore } from '../src/api/token-manager';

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
		getSeedToken: () => '',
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
	it('uses the pasted token while it is valid and never calls the worker', async () => {
		const seed = jwt(NOW + 3_600_000);
		const fetchFn = workerReturning('unused');
		const m = make({ getSeedToken: () => seed, fetchFn });
		expect(await m.getToken()).toBe(seed);
		expect(fetchFn).not.toHaveBeenCalled();
	});

	it('refreshes through the worker when the pasted token is near expiry', async () => {
		const fresh = jwt(NOW + 86_400_000);
		const fetchFn = workerReturning(fresh);
		const m = make({ getSeedToken: () => jwt(NOW + 60_000), fetchFn });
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

	it('invalidate drops the pasted token and forces a refresh', async () => {
		const seed = jwt(NOW + 3_600_000);
		const fresh = jwt(NOW + 86_400_000);
		const fetchFn = workerReturning(fresh);
		const m = make({ getSeedToken: () => seed, fetchFn, store: memoryStore() });
		expect(await m.getToken()).toBe(seed);
		await m.invalidate();
		expect(await m.getToken()).toBe(fresh);
		expect(fetchFn).toHaveBeenCalledTimes(1);
	});

	it('refuses to call Reddit with a reddit_session that is already expired', async () => {
		const fetchFn = workerReturning('unused');
		const m = make({ getSession: () => jwt(NOW - 86_400_000), fetchFn });
		await expect(m.getToken()).rejects.toThrow(/has expired/);
		expect(fetchFn).not.toHaveBeenCalled();
	});

	it('explains a refused refresh and a missing session', async () => {
		const refused = make({ fetchFn: vi.fn(async () => new Response('{}', { status: 502 })) });
		await expect(refused.getToken()).rejects.toMatchObject({ name: 'TokenRefreshError', status: 502 });
		await expect(make({ getSession: () => '' }).getToken()).rejects.toBeInstanceOf(TokenRefreshError);
	});
});
