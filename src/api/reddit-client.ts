/**
 * Reddit API Client
 *
 * Calls oauth.reddit.com directly with a bearer token (it allows CORS). The worker only mints
 * that token (see TokenManager): a logged-in one when a reddit_session is saved, otherwise a
 * logged-out one, which Reddit refuses for a few listings such as New.
 */

import { ApiConfig, FeedConfig, RedditClientInterface, RedditComment, RedditListing, RedditPost } from '../core/types';
import { MAX_UPGRADE_LENGTH } from '../shared/constants';
import { DEFAULT_REGION, geoFilterFor } from '../shared/regions';
import { clamp } from '../shared/utils';
import { AuthManager } from './auth-manager';
import { RateLimiter } from './rate-limiter';
import { TokenManager } from './token-manager';
import { bridgeTokenStore } from './token-store';

const OAUTH_ORIGIN = 'https://oauth.reddit.com';

export class RedditRateLimitError extends Error {
	readonly retryAfterSeconds: number;

	constructor(retryAfterSeconds: number) {
		super(`Reddit API rate limit hit. Retry in ${retryAfterSeconds}s.`);
		this.name = 'RedditRateLimitError';
		this.retryAfterSeconds = retryAfterSeconds;
	}
}

export class RedditClient implements RedditClientInterface {
	private readonly auth: AuthManager;
	private readonly rateLimiter: RateLimiter;
	private readonly apiConfig: ApiConfig;
	private readonly tokens: TokenManager;
	private readonly region: string;

	constructor(auth: AuthManager, rateLimiter: RateLimiter, apiConfig: ApiConfig, region = DEFAULT_REGION) {
		this.region = region;
		this.auth = auth;
		this.rateLimiter = rateLimiter;
		this.apiConfig = apiConfig;
		this.tokens = new TokenManager({
			getSession: () => this.auth.getConfig().session ?? '',
			getBaseUrl: () => this.apiConfig.baseUrl,
			store: bridgeTokenStore,
		});
	}

	async initialize(): Promise<void> {
		await this.auth.initialize();
		// Fetch the access token while the rest of the app starts, so the first feed load is not held up by it.
		this.tokens.warmUp();
	}

	// ========================================================================
	// HTTP helpers
	// ========================================================================

	private async get<T>(path: string, params: Record<string, string> = {}, isRetry = false): Promise<T> {
		await this.rateLimiter.throttle();

		const loggedIn = Boolean(this.auth.getConfig().session);
		// oauth.reddit.com serves the same listings without the `.json` suffix.
		const url = new URL(`${OAUTH_ORIGIN}${path.replace(/\.json$/, '')}`);
		for (const [key, value] of Object.entries(params)) {
			if (value !== undefined && value !== null) url.searchParams.set(key, value);
		}
		url.searchParams.set('raw_json', '1');
		// Only /r/popular is regional; other paths never get the parameter.
		const geoFilter = geoFilterFor(path, this.region);
		if (geoFilter) url.searchParams.set('geo_filter', geoFilter);

		console.log(`[RedditClient] GET ${url.toString()} (${loggedIn ? 'logged in' : 'logged out'}, retry=${isRetry})`);

		let response: Response;
		try {
			response = await fetch(url.toString(), {
				headers: { Authorization: `Bearer ${await this.tokens.getToken()}`, Accept: 'application/json' },
				signal: AbortSignal.timeout(30_000),
			});
		} catch (err) {
			const name = err instanceof Error ? err.name : '';
			const errorDetails = err instanceof Error ? err : new Error(String(err));
			if (name === 'TimeoutError' || name === 'AbortError') {
				console.error('[RedditClient] Request timeout:', url.toString(), errorDetails);
				throw new Error(`Request timed out (30s). URL: ${url.pathname}`);
			}
			console.error('[RedditClient] Network error:', url.toString(), errorDetails);
			throw new Error(`Network error: ${err instanceof Error ? err.message : String(err)}`);
		}

		this.rateLimiter.updateFromHeaders(response.headers);

		if (!response.ok) {
			// Clone response for potential error logging before we retry or throw
			const responseClone = response.clone();
			
			if (response.status === 429) {
				const resetSeconds = getRetryDelaySeconds(response.headers, this.rateLimiter.getState().resetSeconds || 60);
				console.warn(`[RedditClient] 429 Rate Limit. Retry in ${resetSeconds}s.`);
				throw new RedditRateLimitError(resetSeconds);
			}

			if (response.status === 401 && !isRetry) {
				// The token was rejected (expired early or revoked): mint a new one and try once more.
				console.warn('[RedditClient] 401 from oauth, refreshing token and retrying once.');
				await this.tokens.invalidate();
				return this.get<T>(path, params, true);
			}

			if (response.status === 401 || response.status === 403) {
				const err = new Error(
					loggedIn
						? `Reddit refused the request (${response.status}). Your login may be out of date: paste a fresh one in Settings.`
						: `Reddit only shows this to logged-in users (${response.status}). Add your Reddit login in Settings.`,
				);
				console.error('[RedditClient] Auth error response:', responseClone);
				throw err;
			}
			
			// Log detailed error before throwing
			const errorMsg = `Reddit API error: ${response.status} ${response.statusText}`;
			console.error('[RedditClient] Error response:', responseClone);
			throw new Error(errorMsg);
		}

		return response.json() as T;
	}

	// ========================================================================
	// Feed
	// ========================================================================

	/**
	 * Fetch a page of posts. Pass `after` for pagination (infinite scroll).
	 * Returns the posts and the cursor for the next page.
	 */
	async fetchFeed(config: FeedConfig, after?: string): Promise<{ posts: RedditPost[]; after: string | null }> {
		let path: string;

		if (config.subreddit) {
			path = `/r/${config.subreddit}/${config.sort ?? 'hot'}.json`;
		} else {
			path = `/${config.endpoint}.json`;
		}

		const showMediaOnly = config.showMediaOnly;
		const clampedLimit = clamp(config.limit, 25, 100);
		const normLimit = clampedLimit + (showMediaOnly ? 0 : clampedLimit * 2);

		const params: Record<string, string> = {
			limit: String(normLimit),
		};

		if (after) params.after = after;
		if (
			config.time &&
			(config.sort === 'top' ||
				config.sort === 'controversial' ||
				config.endpoint === 'top' ||
				config.endpoint === 'controversial')
		) {
			params.t = config.time;
		}

		const listing = await this.get<RedditListing<any>>(path, params);
		let posts = listing.data.children
			.filter((child) => child.kind === 't3')
			.map((child) => this.normalizePost(child.data));

		if (!showMediaOnly) {
			posts = posts.filter((post) => {
				const isMedia = post.contentType === 'image' || post.contentType === 'video' || post.contentType === 'gallery';
				const hasNoText = !post.selftext || post.selftext.trim().length === 0;
				return !(isMedia && hasNoText);
			});
		}

		return { posts, after: listing.data.after };
	}

	// ========================================================================
	// Comments
	// ========================================================================

	async fetchComments(postId: string, limit: number = 100): Promise<RedditComment[]> {
		const normLimit = Math.min(limit, 100);
		const response = await this.get<[unknown, RedditListing<any>]>(`/comments/${postId}.json`, {
			limit: String(normLimit + 10),
			depth: '1',
			sort: 'top',
		});
		return this.flattenComments(response[1].data.children, normLimit, 2);
	}

	private flattenComments(children: any[], limit: number, maxDepth: number = 2, depth: number = 0): RedditComment[] {
		const result: RedditComment[] = [];

		for (const child of children) {
			if (child.kind !== 't1') continue;
			if (child.data.author === '[deleted]' || child.data.body === '[deleted]') continue;
			if (child.data.body && child.data.body.length >= MAX_UPGRADE_LENGTH) continue;

			result.push({
				id: child.data.id,
				author: child.data.author,
				body: child.data.body,
				score: child.data.score || child.data.ups,
				createdUtc: child.data.created_utc,
			});

			if (depth < maxDepth && typeof child.data.replies === 'object') {
				const replies = child.data.replies?.data?.children ?? [];
				result.push(...this.flattenComments(replies, maxDepth, depth + 1));
			}
		}

		return result.slice(0, limit).sort((a, b) => b.score - a.score);
	}

	// ========================================================================
	// Normalisation
	// ========================================================================

	private normalizePost(raw: any): RedditPost {
		let contentType: RedditPost['contentType'] = 'link';

		if (raw.is_self) {
			contentType = 'self';
		} else if (raw.url?.match(/\.(jpg|jpeg|png|gif|webp)(\?.*)?$/i)) {
			contentType = 'image';
		} else if (raw.url?.includes('v.redd.it')) {
			contentType = 'video';
		} else if (raw.url?.includes('reddit.com/gallery')) {
			contentType = 'gallery';
		}

		const preview = this.decodeRedditMediaUrl(raw.preview?.images?.[0]?.source?.url);
		const galleryImages = this.extractGalleryImages(raw);

		return {
			id: raw.id,
			fullname: raw.name,
			subreddit: raw.subreddit,
			title: raw.title,
			url: raw.url,
			permalink: raw.permalink,
			selftext: raw.selftext || undefined,
			author: raw.author,
			score: raw.score || raw.ups,
			upvoteRatio: raw.upvote_ratio,
			numComments: raw.num_comments,
			createdUtc: raw.created_utc,
			contentType,
			thumbnail: raw.thumbnail,
			preview,
			galleryImages,
			flair: raw.link_flair_text,
			isNsfw: raw.over_18,
		};
	}

	private extractGalleryImages(raw: any): string[] | undefined {
		const mediaMetadata = raw.media_metadata ?? {};
		const items = Array.isArray(raw.gallery_data?.items) ? raw.gallery_data.items : [];
		const images = items
			.map((item: { media_id?: string }) => {
				const media = item?.media_id ? mediaMetadata[item.media_id] : null;
				const source = media?.s?.u ?? media?.p?.[media?.p?.length - 1]?.u;
				return this.decodeRedditMediaUrl(source);
			})
			.filter((url: string | undefined): url is string => Boolean(url));

		if (images.length > 0) return images;
		return collectPreviewImages(raw.preview?.images);
	}

	private decodeRedditMediaUrl(url?: string): string | undefined {
		if (!url || typeof url !== 'string') return undefined;
		return url.replaceAll('&amp;', '&');
	}
}

function getRetryDelaySeconds(headers: Headers, fallbackSeconds: number): number {
	const retryAfter = headers.get('retry-after');
	const retryAfterSeconds = parseRetryAfterHeader(retryAfter);
	if (retryAfterSeconds !== null) return retryAfterSeconds;

	const resetHeader = headers.get('x-ratelimit-reset');
	const resetSeconds = parseFiniteSeconds(resetHeader);
	if (resetSeconds !== null) return resetSeconds;

	return Math.max(1, Math.ceil(fallbackSeconds));
}

function parseRetryAfterHeader(value: string | null): number | null {
	if (!value) return null;

	const seconds = parseFiniteSeconds(value);
	if (seconds !== null) return seconds;

	const dateValue = Date.parse(value);
	if (!Number.isNaN(dateValue)) {
		return Math.max(1, Math.ceil((dateValue - Date.now()) / 1000));
	}

	return null;
}

function parseFiniteSeconds(value: string | null): number | null {
	if (!value) return null;
	const parsed = Number.parseFloat(value);
	if (!Number.isFinite(parsed)) return null;
	return Math.max(1, Math.ceil(parsed));
}

function collectPreviewImages(images: any[] | undefined): string[] | undefined {
	if (!Array.isArray(images)) return undefined;

	const urls = images
		.map((image) => image?.source?.url)
		.filter((url): url is string => typeof url === 'string')
		.map((url) => url.replaceAll('&amp;', '&'));

	return urls.length > 0 ? urls : undefined;
}
