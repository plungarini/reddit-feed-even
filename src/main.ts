import {
	CreateStartUpPageContainer,
	OsEventTypeList,
	RebuildPageContainer,
	StartUpPageCreateResult,
	TextContainerProperty,
	waitForEvenAppBridge,
} from '@evenrealities/even_hub_sdk';
import { AuthManager } from './api/auth-manager';
import { RateLimiter } from './api/rate-limiter';
import { RedditClient } from './api/reddit-client';
import { rateLimitMessage, hasCustomAuth } from './core/auth-helpers';
import { loadAuth, loadConfig } from './core/config-manager';
import type { AppConfig, FeedEndpoint } from './core/types';
import { UIManager } from './core/ui-manager';
import { CommentView } from './glasses/screens/comments/comment-view';
import { DetailView } from './glasses/screens/detail/detail-view';
import { FeedView } from './glasses/screens/feed/feed-view';
import { endpointForMenuItem, MENU_ID, statusMenu } from './glasses/menus';
import { PostStore } from './glasses/store/post-store';
import { getStringChunks } from './shared/utils';
import { syncWidgetAuth } from './shared/widget-settings';
import { createActivePostPreview, type WebviewAppState } from './shared/webview-state';

const LOAD_ANIM_MS = 300;

// ─── Globals ────────────────────────────────────────────────────────────────

let pageCreated = false; // set true after first createStartUpPageContainer call; never reset
let isRendering = false;
let renderQueued = false;

// Transient active endpoint — NOT persisted; resets to config default on reload
let activeEndpoint: FeedEndpoint = 'hot';

// True when the user saved their own Reddit login; otherwise the app browses logged out.
let usesCustomAuth = false;

// ─── Loading animation state ─────────────────────────────────────────────────
let animDots = 3;
let loadAnimInterval: ReturnType<typeof setInterval> | null = null;
let animTickFn: (() => void) | null = null; // set in main() once views are ready

// ─── Abort controllers (detail preview/comments loading) ─────────────────────
let detailAbortController: AbortController | null = null;
let commentsAbortController: AbortController | null = null;

// ─── Gesture cooldowns (G2 hardware can fire duplicate events per physical gesture) ───
const SCROLL_COOLDOWN_MS = 300;
const DOUBLE_CLICK_COOLDOWN_MS = 300;
let lastScrollTime = 0;
let lastDoubleClickTime = 0;

type Bridge = Awaited<ReturnType<typeof waitForEvenAppBridge>>;

// ─── Debug panel ────────────────────────────────────────────────────────────

function debugState(update: Partial<WebviewAppState>) {
	globalThis.dispatchEvent(new CustomEvent('app:state', { detail: update }));
}

// ─── Bootstrap ──────────────────────────────────────────────────────────────

main().catch((err) => {
	console.error('[RedditClient] Fatal error:', err);
});

/** Approximate px per text line and padding for status containers */
const STATUS_LINE_H = 32;
const STATUS_PAD = 6;
const STATUS_MAX_H = 280;
const STATUS_DASHES = 28; // box char-width (fits in 576px; no px math needed)

/**
 * Builds a visual box:
 *   ╭─  Title  ─────────────────────────────────╮
 *   │
 *   │ content line 1
 *   │ content line 2
 *   │
 *   ╰───────────────────────────────────────────╯
 */
function buildStatusBox(title: string, content: string): string {
	const titleSection = `─     ${title}     `;
	const dashCount = Math.max(0, STATUS_DASHES - title.length);
	const top = `╭${titleSection}${'─'.repeat(dashCount)}╮`;
	// Wrap each paragraph on its own so explicit line breaks keep their box prefix.
	const bodyLines = content
		.split('\n')
		.flatMap((line) => (line.trim() ? getStringChunks(line, 55) : ['']))
		.map((l) => `│    ${l}`);
	const bottom = `╰${'─'.repeat(STATUS_DASHES / 2)}`;
	return [top, '│', ...bodyLines, '│', bottom].join('\n');
}

function statusParams(content: string, isError = false) {
	isError = isError || content.toLowerCase().includes('error');

	const title = isError ? 'Fatal Error' : 'Reddit Feed';
	const box = buildStatusBox(title, content);

	const lineCount = box.split('\n').length;
	const h = Math.min(STATUS_MAX_H, lineCount * STATUS_LINE_H + STATUS_PAD * 2);
	const y = Math.max(0, Math.floor((288 - h) / 2));

	const menu = statusMenu(isError);
	return {
		containerTotalNum: 1,
		textObject: [
			new TextContainerProperty({
				xPosition: 0,
				yPosition: y,
				width: 576,
				height: h,
				borderWidth: 0,
				paddingLength: STATUS_PAD,
				containerID: 1,
				containerName: 'main',
				isEventCapture: 0,
				zOrderIndex: 0,
				content: box,
			}),
		],
		// Omitted (not undefined) when there is no menu: the SDK clears the custom menu then.
		...(menu ? { menuObject: menu } : {}),
	};
}

async function showStatus(bridge: Bridge, content: string, isError = false): Promise<void> {
	const params = statusParams(content, isError);
	if (!pageCreated) {
		const result = await bridge.createStartUpPageContainer(new CreateStartUpPageContainer(params));
		if (result === StartUpPageCreateResult.success) {
			pageCreated = true;
		} else {
			// Session takeover
			try {
				const ok = await bridge.rebuildPageContainer(new RebuildPageContainer(params));
				if (ok) pageCreated = true;
			} catch (e) {
				console.error('[SDK] Session takeover failed:', e);
			}
		}
	} else {
		// Use rebuildPageContainer for status box updates for maximum reliability
		try {
			await bridge.rebuildPageContainer(new RebuildPageContainer(params));
		} catch (error) {
			console.error('[SDK] showStatus rebuild failed:', error);
		}
	}
}

// ─── App Logic ──────────────────────────────────────────────────────────────

interface Views {
	feed: FeedView;
	detail: DetailView;
	comment: CommentView;
}

async function main() {
	console.log('[RedditClient] Starting…');
	debugState({ status: 'starting', bridgeReady: false });

	let bridge: Bridge;
	try {
		bridge = await waitForEvenAppBridge();
		console.log('[RedditClient] Bridge ready');
		debugState({ bridgeReady: true });
	} catch (e) {
		console.warn('[RedditClient] Bridge not available:', e);
		debugState({ status: 'error', error: `Bridge unavailable: ${e}` });
		return;
	}

	// Load configuration (defaults < saved < auth overrides)
	const config = await loadConfig();

	const hasAuth = !!config.auth.session;
	const savedAuth = await loadAuth();
	const customAuth = hasCustomAuth(savedAuth);
	// The Dashboard widget follows the saved login on its own (copy kept in step, removed when the login is).
	void syncWidgetAuth(savedAuth.session ?? '').catch((e) => console.warn('[Widget] Login sync failed:', e));
	usesCustomAuth = customAuth;
	debugState({ hasAuth, customAuth, activePost: null });

	// Cache duration: read from config, min 60s
	const cacheDurationMs = Math.max(60_000, config.cache.durationMs);

	console.log('[RedditClient] Using API base URL:', config.api.baseUrl);

	// Core managers
	const authManager = new AuthManager(config.auth);
	const rateLimiter = new RateLimiter();
	const redditClient = new RedditClient(authManager, rateLimiter, config.api, config.region);
	const postStore = new PostStore(redditClient, cacheDurationMs);
	const uiManager = new UIManager();

	// Views
	const views: Views = {
		feed: new FeedView(bridge),
		detail: new DetailView(bridge, config.api.baseUrl),
		comment: new CommentView(bridge),
	};

	// Wire the animation tick to the render schedule now that all views exist
	animTickFn = () => scheduleRender(bridge, postStore, uiManager, views);

	// Seed the active endpoint from the loaded config
	activeEndpoint = config.feed.endpoint;

	// Loading screen
	debugState({ status: 'loading' });
	await showStatus(bridge, 'Loading your feed...');

	startLoadAnim();

	// Reddit client init
	try {
		await redditClient.initialize();
		console.log('[RedditClient] Reddit client ready');
	} catch (e) {
		console.warn('[RedditClient] Reddit init warning:', e);
	}

	// ─── Event handler ────────────────────────────────────────────────────────

	bridge.onEvenHubEvent((event) => {
		// Menu selections carry no textEvent/sysEvent type: handle them before any gesture
		// logic (an unknown event would otherwise be taken for a tap), and even while loading.
		const menuItemID = event.menuItemClickEvent?.itemID;
		if (menuItemID !== undefined) {
			handleMenuSelection(menuItemID, bridge, postStore, uiManager, views);
			return;
		}

		const state = postStore.getState();

		// Resolve event type first so we can check before the guard
		const type = event.textEvent?.eventType ?? event.sysEvent?.eventType ?? event.listEvent?.eventType;

		// The menu overlay raises foreground enter/exit on every open/close: nothing to do.
		if (type === OsEventTypeList.FOREGROUND_ENTER_EVENT || type === OsEventTypeList.FOREGROUND_EXIT_EVENT) return;

		// Hardware gesture cooldowns
		const now = Date.now();
		if (
			type === OsEventTypeList.SCROLL_TOP_EVENT ||
			type === OsEventTypeList.SCROLL_BOTTOM_EVENT
		) {
			if (now - lastScrollTime < SCROLL_COOLDOWN_MS) return;
			lastScrollTime = now;
		}
		if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			if (now - lastDoubleClickTime < DOUBLE_CLICK_COOLDOWN_MS) return;
			lastDoubleClickTime = now;
		}

		const entry = uiManager.getCurrentEntry();
		const view = entry.view;

		// While loading: pass DOUBLE_CLICK through in detail/comments so user can abort
		if (state.loading || state.loadingMore || state.commentsLoading) {
			if (type === OsEventTypeList.DOUBLE_CLICK_EVENT && (view === 'detail' || view === 'comments')) {
				console.log(`[Main] DOUBLE_CLICK abort on view=${view}`);
				detailAbortController?.abort();
				detailAbortController = null;
				commentsAbortController?.abort();
				commentsAbortController = null;
				views.comment.reset();
				uiManager.goBack();
			}
			return;
		}

		if (view === 'feed') {
			handleFeedEvent(type, postStore, uiManager, views.feed, bridge);
		} else if (view === 'detail') {
			handleDetailEvent(type, postStore, uiManager, views.comment);
		} else if (view === 'comments') {
			handleCommentsEvent(type, postStore, uiManager, views.comment);
		}
	});

	// ─── Subscriptions ────────────────────────────────────────────────────────

	postStore.subscribe(() => {
		const { loading, loadingMore, commentsLoading } = postStore.getState();
		if (!loading && !loadingMore && !commentsLoading) stopLoadAnim();
		scheduleRender(bridge, postStore, uiManager, views);
	});

	uiManager.subscribe(() => {
		const view = uiManager.getCurrentView();
		if (view !== 'detail') {
			detailAbortController?.abort();
			detailAbortController = null;
		}
		if (view !== 'comments') {
			commentsAbortController?.abort();
			commentsAbortController = null;
		}
		if (view !== 'comments') views.comment.reset();
		if (view !== 'feed') views.feed.reset();
		if (view !== 'detail') views.detail.reset();
		scheduleRender(bridge, postStore, uiManager, views);
	});

	// ─── Load feed ────────────────────────────────────────────────────────────

	await postStore.loadFeed(config.feed);
	const finalState = postStore.getState();
	if (finalState.error) {
		debugState({ status: 'error', posts: 0, error: finalState.error, activePost: null });
	} else {
		debugState({ status: 'ready', posts: finalState.posts.length, error: null });
	}
}

// ─── Event Handlers ─────────────────────────────────────────────────────────

function handleFeedEvent(
	type: OsEventTypeList | undefined,
	postStore: PostStore,
	uiManager: UIManager,
	feedView: FeedView,
	bridge: Bridge,
): void {
	const state = postStore.getState();
	const pagePosts = postStore.getCurrentPagePosts();

	if (type === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
		feedView.onScrollDown(
			state.highlightedIndex,
			pagePosts,
			state.hasMore,
			(i) => postStore.setHighlight(i),
			() => {
				startLoadAnim();
				postStore.nextPage().catch(console.error);
			},
		);
	} else if (type === OsEventTypeList.SCROLL_TOP_EVENT) {
		feedView.onScrollUp(
			state.highlightedIndex,
			state.currentPage,
			(i) => postStore.setHighlight(i),
			() => postStore.prevPage(),
		);
	} else if (type === OsEventTypeList.CLICK_EVENT || type === undefined) {
		const post = postStore.getHighlightedPost();
		if (post) {
			detailAbortController?.abort();
			detailAbortController = new AbortController();
			const currentEntry = uiManager.getCurrentEntry();
			uiManager.pushView({
				view: 'detail',
				postId: post.id,
				pageIndex: currentEntry.pageIndex,
				highlightIndex: currentEntry.highlightIndex,
			});
		}
	} else if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) {
		// Root page: double-tap is the system exit (required by Even Hub).
		closeApp(bridge);
	}
}

function closeApp(bridge: Bridge): void {
	detailAbortController?.abort();
	commentsAbortController?.abort();
	bridge.shutDownPageContainer(1).catch(console.error);
}

/** Reload the feed for an endpoint (also used by Refresh and Retry). Resets to the feed root. */
function loadEndpoint(endpoint: FeedEndpoint, postStore: PostStore, uiManager: UIManager, views: Views): void {
	activeEndpoint = endpoint;
	detailAbortController?.abort();
	detailAbortController = null;
	commentsAbortController?.abort();
	commentsAbortController = null;
	views.comment.reset();
	startLoadAnim();
	postStore.prepareForNewLoad();
	postStore.loadFeedByEndpoint(endpoint).catch(console.error);
	uiManager.reset();
	uiManager.updateCurrentContext({ pageIndex: 0, highlightIndex: 0 });
}

function backToFeed(uiManager: UIManager): void {
	detailAbortController?.abort();
	detailAbortController = null;
	commentsAbortController?.abort();
	commentsAbortController = null;
	while (uiManager.canGoBack()) uiManager.goBack();
}

function handleMenuSelection(
	itemID: number,
	bridge: Bridge,
	postStore: PostStore,
	uiManager: UIManager,
	views: Views,
): void {
	const view = uiManager.getCurrentView();
	const endpoint = endpointForMenuItem(itemID);

	if (endpoint) {
		// Choosing the feed that is already showing is a no-op.
		if (endpoint !== activeEndpoint || view !== 'feed') loadEndpoint(endpoint, postStore, uiManager, views);
		return;
	}

	switch (itemID) {
		case MENU_ID.refresh:
		case MENU_ID.retry:
			loadEndpoint(activeEndpoint, postStore, uiManager, views);
			break;
		case MENU_ID.openComments:
			if (view === 'detail') handleDetailEvent(OsEventTypeList.CLICK_EVENT, postStore, uiManager, views.comment);
			break;
		case MENU_ID.backToPost:
			if (view === 'comments') {
				commentsAbortController?.abort();
				commentsAbortController = null;
				views.comment.reset();
				uiManager.goBack();
			}
			break;
		case MENU_ID.backToFeed:
			views.comment.reset();
			backToFeed(uiManager);
			break;
	}
}

function handleDetailEvent(
	type: OsEventTypeList | undefined,
	postStore: PostStore,
	uiManager: UIManager,
	commentView: CommentView,
): void {
	if (type === OsEventTypeList.CLICK_EVENT || type === undefined) {
		const post = postStore.getHighlightedPost();
		if (post) {
			// Abort any pending detail load before navigating deeper
			detailAbortController?.abort();
			detailAbortController = null;
			commentsAbortController?.abort();
			commentsAbortController = new AbortController();
			commentView.reset();
			commentView.setContext(post.subreddit, post.title);
			startLoadAnim();
			postStore.prepareForComments();
			uiManager.pushView({ view: 'comments', postId: post.id });
			postStore.loadComments(commentsAbortController.signal).catch(console.error);
		}
	} else if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) {
		// Also abort any pending (e.g. link preview update still in flight)
		detailAbortController?.abort();
		detailAbortController = null;
		uiManager.goBack();
	}
}

function handleCommentsEvent(
	type: OsEventTypeList | undefined,
	postStore: PostStore,
	uiManager: UIManager,
	commentView: CommentView,
): void {
	const { comments, hasMoreComments, commentsLoading, commentsError } = postStore.getState();
	if (type === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
		commentView.onScrollDown(comments, hasMoreComments, commentsLoading, () =>
			postStore.loadMoreComments(commentsAbortController?.signal).catch(console.error),
		);
	} else if (type === OsEventTypeList.SCROLL_TOP_EVENT) {
		commentView.onScrollUp(comments, hasMoreComments, commentsLoading);
	} else if ((type === OsEventTypeList.CLICK_EVENT || type === undefined) && commentsError) {
		commentsAbortController?.abort();
		commentsAbortController = new AbortController();
		startLoadAnim();
		postStore.loadComments(commentsAbortController.signal).catch(console.error);
	} else if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) {
		commentsAbortController?.abort();
		commentsAbortController = null;
		commentView.reset();
		uiManager.goBack();
	}
}

// ─── Loading animation helpers ──────────────────────────────────────────────

function startLoadAnim(): void {
	if (loadAnimInterval) return;
	animDots = 3;
	loadAnimInterval = setInterval(() => {
		animDots = (animDots + 1) % 4;
		animTickFn?.();
	}, LOAD_ANIM_MS);
}

function stopLoadAnim(): void {
	if (loadAnimInterval) {
		clearInterval(loadAnimInterval);
		loadAnimInterval = null;
	}
	animDots = 3;
}

// ─── Render System ──────────────────────────────────────────────────────────

function scheduleRender(bridge: Bridge, postStore: PostStore, uiManager: UIManager, views: Views): void {
	if (isRendering) {
		renderQueued = true;
		return;
	}
	doRender(bridge, postStore, uiManager, views);
}

function doRender(bridge: Bridge, postStore: PostStore, uiManager: UIManager, views: Views): void {
	isRendering = true;
	render(bridge, postStore, uiManager, views)
		.catch((err) => console.error('[Render] Uncaught error:', err))
		.finally(() => {
			isRendering = false;
			if (renderQueued) {
				renderQueued = false;
				doRender(bridge, postStore, uiManager, views);
			}
		});
}

async function render(bridge: Bridge, postStore: PostStore, uiManager: UIManager, views: Views): Promise<void> {
	const entry = uiManager.getCurrentEntry();
	const view = entry.view;
	const state = postStore.getState();

	debugState({
		view,
		page: state.currentPage,
		highlight: state.highlightedIndex,
		posts: state.posts.length,
		error: state.error ?? null,
		rateLimited: state.retryInSeconds !== null && state.retryInSeconds !== undefined,
		activePost:
			view === 'detail' || view === 'comments'
				? (() => {
						const post = postStore.getHighlightedPost();
						return post ? createActivePostPreview(post) : null;
					})()
				: null,
	});

	try {
		switch (view) {
			case 'feed':
				if (state.retryInSeconds !== null && state.retryInSeconds !== undefined) {
					await showStatus(bridge, rateLimitMessage(state.retryInSeconds, usesCustomAuth), false);
					return;
				}
				if (state.error && state.posts.length === 0) {
					await showStatus(bridge, `Error: ${state.error}`, true);
					return;
				}
				// Robust check for loading hangs: if we have posts and we're not loading, force transition to feed view.
				if (state.posts.length === 0 || state.loading) {
					await showStatus(bridge, `Loading your feed${'.'.repeat(animDots)}`, false);
					return;
				}
				await views.feed.render(
					state.posts,
					state.currentPage,
					state.highlightedIndex,
					state.hasMore,
					state.loadingMore,
					animDots,
				);
				break;

			case 'detail': {
				const post = postStore.getHighlightedPost();
				if (!post) {
					console.warn('[Render] No post for detail view');
					uiManager.goBack();
					return;
				}
				await views.detail.render(post, detailAbortController?.signal);
				break;
			}

			case 'comments':
				if (state.retryInSeconds !== null && state.retryInSeconds !== undefined) {
					await showStatus(bridge, rateLimitMessage(state.retryInSeconds, usesCustomAuth), false);
					return;
				}
				await views.comment.render(state.comments, state.hasMoreComments, state.commentsLoading, animDots, state.commentsError);
				break;

		}
	} catch (e) {
		console.error('[Render] Error:', e);
		debugState({ error: String(e) });
	}
}
