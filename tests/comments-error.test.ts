import { describe, expect, it, vi } from 'vitest';
import type { RedditClient } from '../src/api/reddit-client';
import { CommentView } from '../src/glasses/screens/comments/comment-view';
import { PostStore } from '../src/glasses/store/post-store';

describe('comments load failure', () => {
	it('flags a failed load and clears the flag on retry', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const client = {
			fetchFeed: async () => ({ posts: [{ id: 'p1' }], after: null }),
			fetchComments: vi.fn().mockRejectedValueOnce(new Error('Network error: Load failed')).mockResolvedValueOnce([]),
		};
		const store = new PostStore(client as unknown as RedditClient, 0);
		await store.loadFeed({ endpoint: 'best', limit: 25 } as Parameters<PostStore['loadFeed']>[0]);

		await store.loadComments();
		expect(store.getState().commentsError).toBe(true);
		await store.loadComments();
		expect(store.getState().commentsError).toBe(false);
		vi.restoreAllMocks();
	});

	it('draws a failure differently from a post with no comments', async () => {
		const bodyFor = async (failed: boolean) => {
			const rebuild = vi.fn(async (_page: unknown) => true);
			await new CommentView({ rebuildPageContainer: rebuild } as never).render([], false, false, 0, failed);
			return JSON.stringify(rebuild.mock.calls[0][0]);
		};
		expect(await bodyFor(true)).toContain("Couldn't load comments.");
		expect(await bodyFor(false)).toContain('No comments to show.');
	});
});
