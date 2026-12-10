import { describe, expect, it } from 'vitest';
import {
	ALL_DETAILS,
	DEFAULT_OPTIONS,
	MAX_BYTES,
	buildWidgetData,
	cleanText,
	compactAge,
	compactCount,
	emptyListingReason,
	messageWidget,
	parseWidgetSource,
	textPx,
	clampPosts,
	titleLines,
	truncateBytes,
	truncateWords,
	withRegion,
	type WidgetDetail,
	type WidgetText,
} from '../server/features/widget-core';
import { CONTAINER_NAMES, CONTAINER_TOPS } from '../server/features/widget-layout';
import { HINT_BLANKS, HINT_Y } from '../src/shared/widget-message-layout';
import { WIDGET_MESSAGES, type MessageId } from '../src/shared/widget-message';
import { g2TextPx } from '../src/shared/widget-preview';

const post = (over: Record<string, unknown> = {}) => ({
	kind: 't3',
	data: { title: 'A post', subreddit: 'pics', score: 1500, num_comments: 42, ...over },
});

describe('parseWidgetSource', () => {
	it('maps feed names, subreddits and bad values', () => {
		expect(parseWidgetSource('hot').path).toBe('/hot');
		expect(parseWidgetSource('Popular').path).toBe('/r/popular/hot');
		expect(parseWidgetSource('top')).toMatchObject({ path: '/top', query: { t: 'day' } });
		expect(parseWidgetSource('r/AskReddit')).toMatchObject({ path: '/r/AskReddit/hot', label: 'r/AskReddit' });
		expect(parseWidgetSource('/r/pics/')).toMatchObject({ path: '/r/pics/hot' });
		expect(parseWidgetSource('AskReddit').path).toBe('/r/AskReddit/hot');
		expect(parseWidgetSource('../etc').path).toBe('/hot');
		expect(parseWidgetSource('').path).toBe('/hot');
		expect(parseWidgetSource(undefined).path).toBe('/hot');
	});
});

describe('truncateBytes', () => {
	it('keeps short text, cuts long text and never splits a character', () => {
		expect(truncateBytes('short', 20)).toBe('short');
		const cut = truncateBytes('é'.repeat(50), 21);
		expect(new TextEncoder().encode(cut).length).toBeLessThanOrEqual(21);
		expect(cut.endsWith('...')).toBe(true);
		expect(cut).not.toContain('…');
		expect(truncateBytes('  a \n b  ', 20)).toBe('a b');
	});
});

describe('compactCount', () => {
	it('shortens big numbers', () => {
		expect(compactCount(999)).toBe('999');
		expect(compactCount(1500)).toBe('1.5k');
		expect(compactCount(12000)).toBe('12k');
		expect(compactCount(2_300_000)).toBe('2.3m');
	});
});

/** What a view shows: every non-blank line of every container with the canvas y of its top (container top + 27 per line), top to bottom. */
function screen(data: WidgetText, wide = false) {
	const out: Array<{ y: number; text: string }> = [];
	CONTAINER_NAMES.forEach((name, i) => {
		data[`${name}${wide ? 'Wide' : ''}` as keyof WidgetText].split('\n').forEach((text, k) => {
			if (text.trim()) out.push({ y: CONTAINER_TOPS[i] + 27 * k, text });
		});
	});
	return out.sort((a, b) => a.y - b.y);
}
const texts = (data: WidgetText, wide = false) => screen(data, wide).map((l) => l.text);
const isRule = (text: string) => /^ ─+$/.test(text);

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const enc = new TextEncoder();
const bytes = (v: string) => enc.encode(v).length;
const created = (hoursAgo: number) => NOW / 1000 - hoursAgo * 3600;

describe('buildWidgetData', () => {
	const listing = {
		data: {
			children: [
				post({ title: 'Pinned', stickied: true }),
				post({ title: 'Adult', over_18: true }),
				post({ title: 'First post', subreddit: 'funny', score: 12345, num_comments: 900, created_utc: created(5) }),
				post({ title: 'Second' }),
				post({ title: 'Third' }),
				post({ title: 'Fourth' }),
				post({ title: 'Fifth' }),
				post({ title: 'Sixth' }),
			],
		},
	};
	const hot = parseWidgetSource('hot');
	const rule336 = ` ${'─'.repeat(16)}`;
	const rule552 = ` ${'─'.repeat(27)}`;

	it('detailed: feed-style blocks (details line + "> title"), skipping pinned and adult, no banner or footer', () => {
		const data = buildWidgetData(listing, hot, DEFAULT_OPTIONS, NOW)!;
		expect(texts(data)).toEqual([
			' [ 12.3k ↑  900 c ]',
			' > First post',
			rule336,
			' [ 1.5k ↑  42 c ]',
			' > Second',
			rule336,
			' [ 1.5k ↑  42 c ]',
			' > Third',
			rule336,
			' [ 1.5k ↑  42 c ]',
			' > Fourth',
		]);
		expect(texts(data, true).filter((t) => !isRule(t))).toEqual(texts(data).filter((t) => !isRule(t)));
		expect(texts(data, true).filter(isRule)).toEqual([rule552, rule552, rule552]);
		expect(Object.keys(data).sort()).toEqual([...CONTAINER_NAMES, ...CONTAINER_NAMES.map((n) => `${n}Wide`), 'hint', 'hintWide', 'logo'].sort());
		// the feed clears the message screen's hint; `logo` stays empty for installed 0.11.2 layouts
		expect([data.hint, data.hintWide, data.logo]).toEqual(['', '', '']);
		expect(JSON.stringify(data)).not.toMatch(/╭|╮/);
	});

	it('honours the posts count: fewer blocks, centred, with one rule per gap', () => {
		const two = buildWidgetData(listing, hot, { ...DEFAULT_OPTIONS, posts: 2 }, NOW)!;
		expect(texts(two)).toEqual([' [ 12.3k ↑  900 c ]', ' > First post', rule336, ' [ 1.5k ↑  42 c ]', ' > Second']);
		const one = buildWidgetData({ data: { children: [post()] } }, hot, DEFAULT_OPTIONS, NOW)!;
		expect(texts(one)).toEqual([' [ 1.5k ↑  42 c ]', ' > A post']);
		// the group is vertically centred: equal margins above and below (ink from 6 px below the top of the first line to the end of the last)
		const lines = screen(one);
		const top = lines[0].y + 6;
		const bottom = 288 - (lines[lines.length - 1].y + 27);
		expect(Math.abs(top - bottom)).toBeLessThanOrEqual(3);
	});

	it('rules sit between blocks only: none under the last block, none when only one block is shown', () => {
		const four = texts(buildWidgetData(listing, hot, DEFAULT_OPTIONS, NOW)!);
		expect(isRule(four[0])).toBe(false);
		expect(isRule(four[four.length - 1])).toBe(false);
		expect(four.filter(isRule)).toHaveLength(3);
		const one = buildWidgetData(listing, hot, { ...DEFAULT_OPTIONS, posts: 1 }, NOW)!;
		expect(texts(one).some(isRule)).toBe(false);
		for (const [v, px] of [[rule336, 336], [rule552, 552]] as const) expect(textPx(v)).toBeLessThanOrEqual(px);
	});

	it('draws a rule between every pair of posts: each style and count, short, long, CJK and mixed titles, both views', () => {
		const titles = { short: 'Hi', long: 'word '.repeat(80).trim(), cjk: '\u6f22'.repeat(150) };
		const kinds = Object.values(titles);
		// every short/long/CJK mix for 1..6 posts
		const mixes = [1, 2, 3, 4, 5, 6].flatMap((n) => Array.from({ length: kinds.length ** n }, (_, m) => Array.from({ length: n }, (_, i) => kinds[Math.floor(m / kinds.length ** i) % kinds.length])));
		for (const mix of mixes) {
			const items = { data: { children: mix.map((title) => post({ title, subreddit: 's'.repeat(21), created_utc: created(5) })) } };
			for (const style of ['compact', 'detailed'] as const) {
				// compact ignores the details; detailed has no more than 4 posts
				for (const details of style === 'compact' ? [[]] : mix.length > 4 ? [] : [[...DEFAULT_OPTIONS.details], ALL_DETAILS, []]) {
					const data = buildWidgetData(items, hot, { ...DEFAULT_OPTIONS, style, details, posts: mix.length }, NOW)!;
					for (const wide of [false, true]) {
						const name = `${style} ${details.length} ${mix.map((t) => t.slice(0, 2))} ${wide}`;
						const lines = screen(data, wide);
						// a rule sits between two posts exactly: one fewer than posts, never first, last or doubled
						const marks = lines.map((l) => (isRule(l.text) ? '-' : 'x')).join('');
						const shown = clampPosts(mix.length, style);
						expect(marks.split('-'), name).toHaveLength(shown);
						expect(marks.split('-').every(Boolean), name).toBe(true);
						expect(lines.filter((l) => l.text.startsWith(' > ')), name).toHaveLength(shown);
					}
					for (const value of Object.values(data)) expect(bytes(value)).toBeLessThanOrEqual(MAX_BYTES);
				}
			}
		}
	});

	it('toggles the detail parts', () => {
		const only = (details: WidgetDetail[]) => texts(buildWidgetData(listing, hot, { ...DEFAULT_OPTIONS, details }, NOW)!)[0];
		expect(only(['age'])).toBe(' 5h');
		expect(only(['score'])).toBe(' [ 12.3k ↑ ]');
		expect(only(['comments'])).toBe(' [ 900 c ]');
		expect(only(['subreddit'])).toBe(' r/funny');
		expect(only(['subreddit', 'age'])).toBe(' r/funny  5h');
	});

	it('shows exactly the selected number of posts, in both styles and both views', () => {
		for (const style of ['compact', 'detailed'] as const) {
			for (const posts of style === 'compact' ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4]) {
				const data = buildWidgetData(listing, hot, { ...DEFAULT_OPTIONS, style, posts }, NOW)!;
				for (const wide of [false, true]) expect(texts(data, wide).filter((t) => t.startsWith(' > ')), `${style} ${posts}`).toHaveLength(posts);
			}
		}
		const compact = texts(buildWidgetData(listing, hot, { ...DEFAULT_OPTIONS, style: 'compact' }, NOW)!);
		expect(compact.filter((t) => !isRule(t))).toEqual([' > First post', ' > Second', ' > Third', ' > Fourth']); // the stored 4, not the maximum // titles only
	});

	it('titles take the free lines and end in "..." only when they do not fit', () => {
		const long = { data: { children: ['alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega alpha beta gamma delta epsilon zeta'].map((title) => post({ title })) } };
		const compact = buildWidgetData(long, hot, { ...DEFAULT_OPTIONS, style: 'compact', posts: 1 }, NOW)!;
		const card = texts(compact);
		// one post: the whole title, on more than two lines, uncut
		expect(card.length).toBeGreaterThan(2);
		expect(card[0].startsWith(' > alpha')).toBe(true);
		expect(card[1].startsWith('    ')).toBe(true); // continuation lines are indented under the title text
		expect(card.map((l) => l.trim()).join(' ')).toBe(`> ${long.data.children[0].data!.title}`);
		for (const line of card) expect(textPx(line)).toBeLessThanOrEqual(312);
		for (const line of texts(compact, true)) expect(textPx(line)).toBeLessThanOrEqual(528);
		// a title that fits stays on one line, long ones wrap per view width
		expect(titleLines('Short one', 312, 2)).toEqual([' > Short one']);
		expect(titleLines('Short one', 312, 1)).toEqual([' > Short one']);
		const wrapped = titleLines('word '.repeat(60).trim(), 312, 2);
		expect(wrapped).toHaveLength(2);
		expect(wrapped[1].endsWith('...')).toBe(true);
		// ...a single unbreakable word is split rather than overflowing
		const url = titleLines('x'.repeat(120), 312, 2);
		expect(url).toHaveLength(2);
		for (const line of url) expect(textPx(line)).toBeLessThanOrEqual(312);
		// the free lines are shared; a title that does not fit is cut, never dropped
		const lengths = (style: 'compact' | 'detailed', posts: number) => {
			const items = { data: { children: Array.from({ length: 6 }, () => post({ title: 'word '.repeat(60).trim() })) } };
			const lines = texts(buildWidgetData(items, hot, { ...DEFAULT_OPTIONS, style, posts }, NOW)!).filter((t) => !isRule(t) && !t.startsWith(' ['));
			const out: number[] = [];
			for (const l of lines) l.startsWith(' > ') ? out.push(1) : out[out.length - 1]++;
			return out;
		};
		expect(lengths('compact', 1)).toEqual([9]);
		expect(lengths('compact', 3)).toEqual([3, 3, 3]);
		expect(lengths('compact', 4)).toEqual([2, 2, 2, 2]);
		expect(lengths('compact', 6)).toEqual([2, 2, 1, 1, 1, 1]);
		expect(lengths('detailed', 1)).toEqual([8]);
		expect(lengths('detailed', 2)).toEqual([4, 3]);
		expect(lengths('detailed', 4)).toEqual([1, 1, 1, 1]);
		expect(lengths('detailed', 6)).toEqual([1, 1, 1, 1]); // clamped to detailed's 4
	});

	it('compact: fewer posts leave unused containers empty, with no stray lines', () => {
		const one = buildWidgetData(listing, hot, { ...DEFAULT_OPTIONS, style: 'compact', posts: 1 }, NOW)!;
		expect(texts(one)).toEqual([' > First post']);
		// a listing with fewer posts than selected stops at the last post
		const two = buildWidgetData({ data: { children: [post({ title: 'A' }), post({ title: 'B' })] } }, hot, { ...DEFAULT_OPTIONS, style: 'compact' }, NOW)!;
		expect(texts(two).filter((t) => !isRule(t))).toEqual([' > A', ' > B']);
		// every container is empty or ends in a line with content (no trailing blank lines)
		for (const data of [one, two]) for (const value of Object.values(data)) expect(value === '' || value.split('\n').pop()!.trim() !== '').toBe(true);
	});

	it('shows adult posts only when hideNsfw is off', () => {
		const data = buildWidgetData(listing, hot, { ...DEFAULT_OPTIONS, hideNsfw: false }, NOW)!;
		expect(texts(data)[1]).toBe(' > Adult');
	});

	it('applies the region to r/popular only (the query; the widget prints no label)', () => {
		const popular = buildWidgetData(listing, parseWidgetSource('popular'), { ...DEFAULT_OPTIONS, region: 'it' }, NOW)!;
		expect(texts(popular, true)[1]).toBe(' > First post');
		expect(withRegion(parseWidgetSource('popular'), 'it').query.geo_filter).toBe('IT');
		expect(withRegion(parseWidgetSource('popular'), 'bogus').query.geo_filter).toBe('GLOBAL');
		expect(withRegion(parseWidgetSource('all'), 'IT')).toEqual(parseWidgetSource('all'));
		expect(withRegion(parseWidgetSource('hot'), 'IT').query.geo_filter).toBe('GLOBAL');
	});

	it('cuts long titles to one line with ASCII dots, within each view width', () => {
		const data = buildWidgetData({ data: { children: Array.from({ length: 4 }, () => post({ title: 'word '.repeat(80) })) } }, hot, DEFAULT_OPTIONS, NOW)!;
		const card = texts(data).filter((t) => t.startsWith(' > '))[0];
		const wide = texts(data, true).filter((t) => t.startsWith(' > '))[0];
		expect(card.endsWith('...')).toBe(true);
		expect(wide.endsWith('...')).toBe(true);
		expect(textPx(card)).toBeLessThanOrEqual(312);
		expect(textPx(wide)).toBeLessThanOrEqual(528);
		expect(Array.from(wide).length).toBeGreaterThan(Array.from(card).length);
		for (const v of Object.values(data)) expect(v).not.toContain('…');
	});

	it('drops the least important detail parts when the card line is too narrow', () => {
		const data = buildWidgetData({ data: { children: [post({ subreddit: 'averyveryverylongsubname', score: 123456, num_comments: 98765, created_utc: created(5) })] } }, hot, { ...DEFAULT_OPTIONS, details: ['score', 'comments', 'subreddit', 'age'] }, NOW)!;
		expect(textPx(texts(data)[0])).toBeLessThanOrEqual(312);
		expect(texts(data, true)[0]).toContain('5h');
	});

	it('strips emoji, flags and markup and cuts at a word boundary', () => {
		expect(cleanText('Hi 🔥👨‍👩‍👧 *there* 🇮🇹 [link](http://x.y) ❤️')).toBe('Hi there link');
		expect(truncateWords('alpha beta gamma delta epsilon', 18)).toBe('alpha beta...');
		expect(Array.from(truncateWords('x'.repeat(60), 20))).toHaveLength(20);
	});

	it('keeps every field within the byte limits, also with multibyte text', () => {
		const long = 'word '.repeat(200);
		const wide = 'é世界'.repeat(100);
		const children = [post({ title: long }), ...Array.from({ length: 5 }, () => post({ title: wide }))];
		for (const style of ['detailed', 'compact'] as const) {
			const data = buildWidgetData({ data: { children } }, hot, { ...DEFAULT_OPTIONS, style, posts: 4 }, NOW)!;
			for (const value of Object.values(data)) expect(bytes(value)).toBeLessThanOrEqual(512);
		}
		expect(buildWidgetData({ data: { children: [] } }, hot)).toBeNull();
		expect(buildWidgetData({}, hot)).toBeNull();
	});

	it('formats ages', () => {
		expect(compactAge(NOW / 1000 - 90, NOW)).toBe('1m');
		expect(compactAge(created(30), NOW)).toBe('1d');
		expect(compactAge(undefined, NOW)).toBe('');
	});
});

describe('messageWidget', () => {
	it('shows a centred title and a dimmer hint line, in both views, with no banner and no triangle', () => {
		const m = messageWidget('login');
		expect(texts(m).map((t) => t.trim())).toEqual(['Log in to see this feed']);
		expect(m.hint.trim()).toBe('Open Reddit Feed settings');
		expect(m.hintWide).toBe(m.hint);
		expect(texts(m, true).map((t) => t.trim())).toEqual(texts(m).map((t) => t.trim()));
		expect(m.logo).toBe(''); // installed 0.11.2 layouts still bind it
		expect(JSON.stringify(m)).not.toMatch(/╭|─|▲/);
		expect(Object.keys(m)).toHaveLength(17);
	});
	it('centres title and hint vertically, the hint under the title', () => {
		const m = messageWidget('notFound');
		const [title] = screen(m);
		// hint line: container top + blank lines
		const hintY = HINT_Y + 27 * HINT_BLANKS;
		expect(hintY - title.y).toBeGreaterThanOrEqual(27);
		// ink from 6 px below the top of the title line to the end of the hint line
		expect(Math.abs((title.y + 6 + hintY + 27) / 2 - 144)).toBeLessThanOrEqual(5);
		expect(m.hint.split('\n')).toHaveLength(HINT_BLANKS + 1);
	});
	it('keeps every message inside the views and the byte limit, with no jargon or status codes', () => {
		for (const id of Object.keys(WIDGET_MESSAGES) as MessageId[]) {
			const m = messageWidget(id);
			const { title, hint } = WIDGET_MESSAGES[id];
			expect(g2TextPx(title)).toBeLessThanOrEqual(312);
			expect(g2TextPx(hint)).toBeLessThanOrEqual(272 - 8);
			for (const value of Object.values(m)) expect(bytes(value)).toBeLessThanOrEqual(512);
			expect(`${title} ${hint}`).not.toMatch(/\b(40\d|50\d|http|api|token|error)\b|▲/i);
			// centred: the leading space of the title and the room to its right differ by at most one space step
			const line = texts(m)[0];
			const lead = line.length - line.trimStart().length;
			expect(Math.abs((336 - g2TextPx(title)) / 2 - lead * 5)).toBeLessThanOrEqual(3);
		}
	});
});

describe('emptyListingReason', () => {
	const nsfw = { data: { children: [post({ over_18: true })] } };
	it('tells a filtered feed, an empty feed and a non-listing apart', () => {
		expect(emptyListingReason(nsfw, true)).toBe('nsfwHidden');
		expect(emptyListingReason({ data: { children: [post({ stickied: true })] } }, true)).toBe('empty');
		expect(emptyListingReason({ data: { children: [] } }, true)).toBe('empty');
		expect(emptyListingReason({}, true)).toBe('invalid');
		expect(emptyListingReason(null as never, true)).toBe('invalid');
	});
});

describe('parseWidgetSource logged-in sources', () => {
	it('knows multireddits, saved and new', () => {
		expect(parseWidgetSource('user/bob_1/m/news')).toMatchObject({ path: '/user/bob_1/m/news/hot', needsLogin: true });
		expect(parseWidgetSource('saved')).toMatchObject({ needsUsername: true, needsLogin: true });
		expect(parseWidgetSource('new')).toMatchObject({ path: '/new', needsLogin: true });
	});
});

describe('font-safe text', () => {
	it('strips glyphs the font lacks but keeps Latin-1 letters and CJK', () => {
		expect(cleanText('Done ✓ ✔ ☀ ❄ ¨ ¯ ¸ ok')).toBe('Done ok');
		expect(cleanText('café déjà vu ñ ü 日本語')).toBe('café déjà vu ñ ü 日本語');
		expect(cleanText('10µg d´accord')).toBe("10ug d'accord");
	});
});

describe('pixel width estimate', () => {
	it('calibrates to about 23 lowercase or 18 capitals per 212 px line', () => {
		expect(textPx('a'.repeat(22))).toBeLessThan(212);
		expect(textPx('a'.repeat(23))).toBeGreaterThan(212 * 0.97 - 12);
		expect(textPx('A'.repeat(18))).toBeGreaterThan(200);
		expect(textPx('A'.repeat(18))).toBeLessThan(220);
		expect(textPx('iii')).toBeLessThan(textPx('mmm'));
	});
});
