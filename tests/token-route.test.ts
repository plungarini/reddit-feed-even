import { afterEach, describe, expect, it, vi } from 'vitest';
import { mintToken } from '../server/routes/token';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const redirect = (location?: string, status = 302) => new Response(null, { status, headers: location ? { location } : {} });
const html = () => new Response('<html>Prove your humanity</html>', { status: 200, headers: { 'content-type': 'text/html' } });

function mockFetch(...responses: Response[]) {
	const fn = vi.fn(async () => responses.shift() ?? json({}, 500));
	vi.stubGlobal('fetch', fn);
	return fn;
}

const NO_WAIT = [0, 0];

afterEach(() => vi.unstubAllGlobals());

describe('mintToken', () => {
	it('returns the token from a direct 200 JSON response', async () => {
		const f = mockFetch(json({ token: 'abc', expires: 123 }));
		expect(await mintToken(undefined)).toEqual({ ok: true, token: 'abc', expires: 123 });
		expect(f).toHaveBeenCalledTimes(1);
	});

	it('re-POSTs to the resolved Location with the same body after a 302', async () => {
		const f = mockFetch(redirect('/svc/shreddit/token?rdt=123'), json({ token: 'abc', expires: 1 }));
		const result = await mintToken(undefined);
		expect(result.ok).toBe(true);
		const calls = f.mock.calls as unknown as [string, RequestInit][];
		expect(calls).toHaveLength(2);
		expect(calls[1][0]).toBe('https://www.reddit.com/svc/shreddit/token?rdt=123');
		expect(calls[1][1].method).toBe('POST');
		expect(calls[1][1].body).toBe(calls[0][1].body);
		expect(calls[1][1].redirect).toBe('manual');
	});

	it('rejects a redirect to another origin', async () => {
		const f = mockFetch(redirect('https://evil.example/token'));
		const result = await mintToken(undefined);
		expect(result.ok).toBe(false);
		expect(f).toHaveBeenCalledTimes(1);
	});

	it('fails after more than 3 redirects', async () => {
		const f = mockFetch(redirect('/a'), redirect('/b'), redirect('/c'), redirect('/d'));
		const result = await mintToken(undefined);
		expect(result).toMatchObject({ ok: false });
		expect(!result.ok && result.error).toMatch(/redirected more than 3/);
		expect(f).toHaveBeenCalledTimes(4);
	});

	it('fails on a redirect without Location', async () => {
		mockFetch(redirect(undefined));
		const r = await mintToken(undefined);
		expect(!r.ok && r.error).toMatch(/without a Location/);
	});

	it('fails with a non-JSON error on an HTML 200, without leaking the body', async () => {
		mockFetch(html(), html(), html());
		const r = await mintToken(undefined, undefined, NO_WAIT);
		expect(r.ok).toBe(false);
		const error = !r.ok ? r.error : '';
		expect(error).toMatch(/non-JSON/);
		expect(error).toContain('200');
		expect(error).toContain('text/html');
		expect(error).not.toContain('humanity');
	});

	it('sends reddit_session only when a session is given', async () => {
		const f = mockFetch(json({ token: 't' }), json({ token: 't' }));
		await mintToken('sess123');
		await mintToken(undefined);
		const calls = f.mock.calls as unknown as [string, RequestInit][];
		const cookie = (i: number) => (calls[i][1].headers as Record<string, string>).cookie;
		expect(cookie(0)).toContain('reddit_session=sess123');
		expect(cookie(1)).not.toContain('reddit_session');
	});

	it('retries after an HTML 200 and succeeds on the 2nd attempt', async () => {
		const f = mockFetch(html(), json({ token: 'abc', expires: 1 }));
		expect(await mintToken(undefined, undefined, NO_WAIT)).toEqual({ ok: true, token: 'abc', expires: 1 });
		expect(f).toHaveBeenCalledTimes(2);
	});

	it('retries after a network failure', async () => {
		const f = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(json({ token: 'abc' }));
		vi.stubGlobal('fetch', f);
		expect((await mintToken(undefined, undefined, NO_WAIT)).ok).toBe(true);
		expect(f).toHaveBeenCalledTimes(2);
	});

	it('gives up after 3 attempts', async () => {
		const f = mockFetch(html(), html(), html(), json({ token: 'late' }));
		const r = await mintToken(undefined, undefined, NO_WAIT);
		expect(!r.ok && r.error).toMatch(/non-JSON/);
		expect(f).toHaveBeenCalledTimes(3);
	});

	it('does not retry with a session', async () => {
		const f = mockFetch(html(), json({ token: 'x' }));
		const r = await mintToken('sess', undefined, NO_WAIT);
		expect(r.ok).toBe(false);
		expect(f).toHaveBeenCalledTimes(1);
	});

	it('does not retry a 403', async () => {
		const f = mockFetch(json({}, 403), json({ token: 'x' }));
		const r = await mintToken(undefined, undefined, NO_WAIT);
		expect(r).toMatchObject({ ok: false, upstreamStatus: 403 });
		expect(f).toHaveBeenCalledTimes(1);
	});
});
