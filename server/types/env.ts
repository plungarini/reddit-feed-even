/** Worker bindings (all optional so the worker also runs with zero configuration). */
export interface Env {
	/** Workers KV namespace that shares the anonymous feed cache across isolates. */
	FEED_CACHE?: KVNamespace;
	/** Seconds an anonymous feed copy is served without calling Reddit (default 180, 30-900). */
	FEED_CACHE_TTL_SECONDS?: string;
	/** Override the Reddit origin (tests, self-hosted forwarding). Defaults to https://www.reddit.com. */
	REDDIT_ORIGIN?: string;
	ENVIRONMENT?: string;
}
