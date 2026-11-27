import { Hono } from 'hono';
import type { Env } from '../types/env';
import { clampFreshSeconds, FEED_CACHE_CONFIG } from '../utils/feed-cache';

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

async function probeUpstream(origin: string): Promise<UpstreamProbe> {
	const started = Date.now();
	try {
		const response = await fetch(`${origin}/r/popular/hot.json?limit=1`, {
			headers: { 'User-Agent': 'reddit-feed-even/1.0', Accept: 'application/json' },
			redirect: 'follow',
		});
		const contentType = response.headers.get('content-type') ?? '';
		// A 200 that is not JSON is a login or interstitial page, not a working feed.
		const state: UpstreamState = response.status === 200 && !/json/i.test(contentType) ? 'blocked' : classify(response.status);
		return {
			state,
			status: response.status,
			ms: Date.now() - started,
			checkedAt: Date.now(),
			detail: state === 'ok' ? null : `Reddit answered ${response.status} (${contentType || 'no content type'})`,
		};
	} catch (error) {
		return {
			state: 'error',
			status: null,
			ms: Date.now() - started,
			checkedAt: Date.now(),
			detail: error instanceof Error ? error.message : String(error),
		};
	}
}

router.get('/upstream', async (c) => {
	const fresh = lastProbe && Date.now() - lastProbe.checkedAt < PROBE_TTL_MS;
	const probe = fresh && lastProbe ? lastProbe : (lastProbe = await probeUpstream(c.env?.REDDIT_ORIGIN ?? 'https://www.reddit.com'));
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
			cache: {
				kvBound: Boolean(c.env?.FEED_CACHE),
				freshSeconds: clampFreshSeconds(c.env?.FEED_CACHE_TTL_SECONDS),
				staleSeconds: FEED_CACHE_CONFIG.STALE_SECONDS,
			},
			oauth: { configured: false },
		},
		probe.state === 'ok' ? 200 : 503,
	);
});

export default router;
