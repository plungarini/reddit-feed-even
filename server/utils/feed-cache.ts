/**
 * Shared cache for anonymous Reddit feed requests.
 *
 * Public feeds (hot, new, r/popular, comments...) are identical for every user without a
 * login, so one upstream fetch can serve everybody for a short while. Rules:
 *  - only requests WITHOUT personal cookies are cached (personal feeds are never shared);
 *  - only upstream 200 responses with a JSON body are stored (blocks, 403/429 and HTML never are);
 *  - a stored copy is served as "stale" when Reddit later fails, so a block does not blank the app.
 *
 * Storage is layered: an in-isolate memory map (always available) in front of an optional
 * Workers KV namespace (shared across isolates; bind FEED_CACHE to enable it).
 */

export const FEED_CACHE_CONFIG = {
	/** A stored copy younger than this is served without calling Reddit. */
	DEFAULT_FRESH_SECONDS: 180,
	MIN_FRESH_SECONDS: 30,
	MAX_FRESH_SECONDS: 15 * 60,
	/** How long a copy is kept for serving "stale" when Reddit fails. */
	STALE_SECONDS: 6 * 60 * 60,
	/** Memory layer size cap (entries). */
	MEMORY_MAX_ENTRIES: 100,
} as const;

export interface CachedFeed {
	body: string;
	contentType: string;
	/** Epoch ms when Reddit answered. */
	storedAt: number;
}

export interface FeedCacheStore {
	get(key: string): Promise<CachedFeed | null>;
	put(key: string, entry: CachedFeed, ttlSeconds: number): Promise<void>;
}

export type CacheStatus = 'HIT' | 'MISS' | 'STALE';

export interface UpstreamResult {
	status: number;
	body: string;
	contentType: string;
	headers: Headers;
}

export interface FeedCacheResult {
	/** What to send to the client. */
	status: number;
	body: string;
	contentType: string;
	/** Upstream headers worth forwarding (only set when Reddit was actually called). */
	headers: Headers | null;
	cacheStatus: CacheStatus | 'BYPASS';
	/** Seconds since the stored copy was fetched (HIT/STALE). */
	ageSeconds: number;
}

/** Public, user-independent JSON listings and comment threads. */
const CACHEABLE_PATH = /^(best|hot|new|rising|top|controversial|r\/[A-Za-z0-9_]+(\/(hot|new|top|rising|controversial))?|comments\/[a-z0-9]+)\.json$/;

export function isCacheablePath(path: string): boolean {
	return CACHEABLE_PATH.test(path.replace(/^\/+/, ''));
}

export function clampFreshSeconds(raw: string | number | undefined | null): number {
	const parsed = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? ''), 10);
	if (!Number.isFinite(parsed)) return FEED_CACHE_CONFIG.DEFAULT_FRESH_SECONDS;
	return Math.max(FEED_CACHE_CONFIG.MIN_FRESH_SECONDS, Math.min(FEED_CACHE_CONFIG.MAX_FRESH_SECONDS, parsed));
}

/** Stable key: path plus query parameters sorted by name. */
export function buildCacheKey(path: string, query: Record<string, string>): string {
	const params = Object.entries(query)
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
		.join('&');
	return `feed:${path.replace(/^\/+/, '')}?${params}`;
}

/** An upstream answer is storable only when it is a real JSON 200. */
export function isStorable(result: Pick<UpstreamResult, 'status' | 'contentType' | 'body'>): boolean {
	return result.status === 200 && /json/i.test(result.contentType) && result.body.length > 0;
}

// ─── Stores ──────────────────────────────────────────────────────────────────

export class MemoryFeedStore implements FeedCacheStore {
	private readonly map = new Map<string, { entry: CachedFeed; expiresAt: number }>();

	constructor(
		private readonly maxEntries: number = FEED_CACHE_CONFIG.MEMORY_MAX_ENTRIES,
		private readonly now: () => number = Date.now,
	) {}

	async get(key: string): Promise<CachedFeed | null> {
		const hit = this.map.get(key);
		if (!hit) return null;
		if (hit.expiresAt <= this.now()) {
			this.map.delete(key);
			return null;
		}
		return hit.entry;
	}

	async put(key: string, entry: CachedFeed, ttlSeconds: number): Promise<void> {
		this.map.delete(key);
		this.map.set(key, { entry, expiresAt: this.now() + ttlSeconds * 1000 });
		while (this.map.size > this.maxEntries) {
			const oldest = this.map.keys().next().value as string | undefined;
			if (oldest === undefined) break;
			this.map.delete(oldest);
		}
	}
}

/** Workers KV; expirationTtl has a 60 s minimum, which the stale window comfortably exceeds. */
export class KvFeedStore implements FeedCacheStore {
	constructor(private readonly kv: KVNamespace) {}

	async get(key: string): Promise<CachedFeed | null> {
		try {
			return (await this.kv.get<CachedFeed>(key, 'json')) ?? null;
		} catch (error) {
			console.warn('[FeedCache] KV get failed', error);
			return null;
		}
	}

	async put(key: string, entry: CachedFeed, ttlSeconds: number): Promise<void> {
		try {
			await this.kv.put(key, JSON.stringify(entry), { expirationTtl: Math.max(60, Math.floor(ttlSeconds)) });
		} catch (error) {
			console.warn('[FeedCache] KV put failed', error);
		}
	}
}

/** Reads memory first, then the fallback store (promoting hits to memory); writes to both. */
export class LayeredFeedStore implements FeedCacheStore {
	constructor(
		private readonly primary: FeedCacheStore,
		private readonly secondary: FeedCacheStore | null,
	) {}

	async get(key: string): Promise<CachedFeed | null> {
		const fast = await this.primary.get(key);
		if (fast) return fast;
		if (!this.secondary) return null;
		const slow = await this.secondary.get(key);
		if (slow) {
			const remaining = FEED_CACHE_CONFIG.STALE_SECONDS - Math.floor((Date.now() - slow.storedAt) / 1000);
			if (remaining > 0) await this.primary.put(key, slow, remaining);
		}
		return slow;
	}

	async put(key: string, entry: CachedFeed, ttlSeconds: number): Promise<void> {
		await this.primary.put(key, entry, ttlSeconds);
		if (this.secondary) await this.secondary.put(key, entry, ttlSeconds);
	}
}

// ─── Core flow ───────────────────────────────────────────────────────────────

/** Concurrent identical requests in one isolate share a single upstream call. */
const inflight = new Map<string, Promise<UpstreamResult>>();

export interface FetchWithCacheOptions {
	key: string;
	store: FeedCacheStore;
	fetchUpstream: () => Promise<UpstreamResult>;
	freshSeconds?: number;
	now?: () => number;
}

export async function fetchWithCache(options: FetchWithCacheOptions): Promise<FeedCacheResult> {
	const { key, store, fetchUpstream } = options;
	const now = options.now ?? Date.now;
	const freshMs = (options.freshSeconds ?? FEED_CACHE_CONFIG.DEFAULT_FRESH_SECONDS) * 1000;

	const cached = await store.get(key);
	if (cached && now() - cached.storedAt < freshMs) {
		return {
			status: 200,
			body: cached.body,
			contentType: cached.contentType,
			headers: null,
			cacheStatus: 'HIT',
			ageSeconds: Math.floor((now() - cached.storedAt) / 1000),
		};
	}

	let pending = inflight.get(key);
	if (!pending) {
		pending = fetchUpstream().finally(() => inflight.delete(key));
		inflight.set(key, pending);
	}

	let upstream: UpstreamResult;
	try {
		upstream = await pending;
	} catch (error) {
		if (cached) return staleResult(cached, now);
		throw error;
	}

	if (isStorable(upstream)) {
		await store.put(
			key,
			{ body: upstream.body, contentType: upstream.contentType, storedAt: now() },
			FEED_CACHE_CONFIG.STALE_SECONDS,
		);
		return {
			status: upstream.status,
			body: upstream.body,
			contentType: upstream.contentType,
			headers: upstream.headers,
			cacheStatus: 'MISS',
			ageSeconds: 0,
		};
	}

	// Reddit refused (403 block, 429, 5xx, HTML...): an older good copy beats an error page.
	if (cached) return staleResult(cached, now);

	return {
		status: upstream.status,
		body: upstream.body,
		contentType: upstream.contentType,
		headers: upstream.headers,
		cacheStatus: 'MISS',
		ageSeconds: 0,
	};
}

function staleResult(cached: CachedFeed, now: () => number): FeedCacheResult {
	return {
		status: 200,
		body: cached.body,
		contentType: cached.contentType,
		headers: null,
		cacheStatus: 'STALE',
		ageSeconds: Math.floor((now() - cached.storedAt) / 1000),
	};
}
