import { Hono } from 'hono';
import type { Env } from '../types/env';
import { mintToken } from './token';

const router = new Hono<{ Bindings: Env }>();

router.get('/', (c) => {
	return c.json({ ok: true, timestamp: Date.now() });
});

// ─── Upstream probe ─────────────────────────────────────────────────────────
// Tells you, in one call, whether Reddit is currently answering this worker.
// The probe itself is cached for a minute so monitors cannot hammer Reddit.

type UpstreamState = 'ok' | 'blocked' | 'rate_limited' | 'error';

interface UpstreamProbe {
	state: UpstreamState;
	status: number | null;
	ms: number;
	checkedAt: number;
	detail: string | null;
}

const PROBE_TTL_MS = 60_000;
let lastProbe: UpstreamProbe | null = null;

function classify(status: number): UpstreamState {
	if (status === 200) return 'ok';
	if (status === 403) return 'blocked';
	if (status === 429) return 'rate_limited';
	return 'error';
}

/** Same path the app takes: mint a logged-out token, then read one public listing with it. */
async function probeUpstream(): Promise<UpstreamProbe> {
	const started = Date.now();
	const done = (state: UpstreamState, status: number | null, detail: string | null): UpstreamProbe => ({
		state,
		status,
		ms: Date.now() - started,
		checkedAt: Date.now(),
		detail,
	});
	try {
		const minted = await mintToken(undefined);
		if (!minted.ok) return done(minted.upstreamStatus === 429 ? 'rate_limited' : 'error', minted.upstreamStatus ?? null, minted.error);

		const response = await fetch('https://oauth.reddit.com/r/popular/hot?limit=1&raw_json=1', {
			headers: { Authorization: `Bearer ${minted.token}`, 'User-Agent': 'reddit-feed-even/1.0', Accept: 'application/json' },
		});
		const contentType = response.headers.get('content-type') ?? '';
		// A 200 that is not JSON is a login or interstitial page, not a working feed.
		const state: UpstreamState = response.status === 200 && !/json/i.test(contentType) ? 'blocked' : classify(response.status);
		return done(state, response.status, state === 'ok' ? null : `Reddit answered ${response.status} (${contentType || 'no content type'})`);
	} catch (error) {
		return done('error', null, error instanceof Error ? error.message : String(error));
	}
}

router.get('/upstream', async (c) => {
	const fresh = lastProbe && Date.now() - lastProbe.checkedAt < PROBE_TTL_MS;
	const probe = fresh && lastProbe ? lastProbe : (lastProbe = await probeUpstream());
	const cf = (c.req.raw as Request & { cf?: { colo?: string; country?: string } }).cf;

	return c.json(
		{
			ok: probe.state === 'ok',
			upstream: { ...probe, cachedProbe: Boolean(fresh) },
			worker: {
				colo: cf?.colo ?? null,
				country: cf?.country ?? null,
				environment: c.env?.ENVIRONMENT ?? null,
			},
		},
		probe.state === 'ok' ? 200 : 503,
	);
});

export default router;
