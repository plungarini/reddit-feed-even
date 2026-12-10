import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	buildWidgetPreview,
	CONTAINER_NAMES,
	CONTAINER_TOPS,
	COMPACT_EXTRA_TITLES,
	COMPACT_MAX_TITLES,
	COMPACT_WRAP_MAX,
	DETAILED_WRAP_MAX,
	ruleText,
	g2Advance,
	g2TextPx,
	glyphPx,
	layoutText,
	pixelGrey,
	previewRowCount,
	SAMPLE_PREVIEW_POSTS,
	textPx,
	titleLineLimit,
	titleLines,
	truncateWords,
	VIEW_LAYOUT,
	widgetHeaderLabel,
	type PreviewView,
} from '../src/shared/widget-preview';
import * as server from '../server/features/widget-core';
import * as serverLayout from '../server/features/widget-layout';
import { WIDGET_LAYOUT } from '../server/features/widget-layout';
import { WIDGET_DEFAULTS, type WidgetSettings } from '../src/shared/widget-settings';

const base: WidgetSettings = { ...WIDGET_DEFAULTS };
const layout = JSON.parse(readFileSync(new URL('../public/widget/layout.json', import.meta.url), 'utf8'));

describe('preview layout matches public/widget/layout.json', () => {
	for (const view of ['card', 'expanded'] as PreviewView[]) {
		it(view, () => {
			const real = layout[view].textObject as Array<Record<string, number | string>>;
			const mine = VIEW_LAYOUT[view].boxes;
			expect(layout[view].imageObject).toHaveLength(1);
			const [logo] = layout[view].imageObject;
			expect(VIEW_LAYOUT[view].logo).toEqual({ x: logo.xPosition, y: logo.yPosition, w: logo.width, h: logo.height });
			expect(mine).toHaveLength(real.length);
			mine.forEach((box, i) => {
				const r = real[i];
				expect(box.name).toBe(r.containerName);
				expect({ x: box.x, y: box.y, w: box.w, h: box.h }).toEqual({ x: r.xPosition, y: r.yPosition, w: r.width, h: r.height });
				expect(box.borderWidth).toBe(r.borderWidth);
				expect(box.paddingLength).toBe(r.paddingLength);
				// borderColor / borderRadius are never set in the layout: rows are plain, nothing is selected
				expect(r.borderColor).toBeUndefined();
				expect(r.borderRadius).toBeUndefined();
				expect(box.borderColor).toBe(0);
				expect(box.borderRadius).toBe(0);
				expect(box.textColor).toBe(r.textColor);
			});
		});
	}

	it('uses the same container names, tops and text policy constants as the server', () => {
		expect([...CONTAINER_NAMES]).toEqual([...serverLayout.CONTAINER_NAMES]);
		expect([...CONTAINER_TOPS]).toEqual([...serverLayout.CONTAINER_TOPS]);
		expect([COMPACT_EXTRA_TITLES, COMPACT_MAX_TITLES, COMPACT_WRAP_MAX, DETAILED_WRAP_MAX]).toEqual([serverLayout.COMPACT_EXTRA_TITLES, serverLayout.COMPACT_MAX_TITLES, serverLayout.COMPACT_WRAP_MAX, serverLayout.DETAILED_WRAP_MAX]);
	});

	it('layout.json is generated from the server layout', () => {
		expect(layout).toEqual(JSON.parse(JSON.stringify(WIDGET_LAYOUT)));
	});
});

describe('glyph widths', () => {
	it('knows the box-drawing glyphs like the server', () => {
		for (const ch of ['╭', '─', '╮', '▲', '●', 'a', 'W', ' ']) expect(glyphPx(ch)).toBe(server.glyphPx(ch));
		expect(glyphPx('╭')).toBe(20);
		for (const ch of ['↑', '·', '─']) expect(glyphPx(ch)).toBe(server.glyphPx(ch));
	});
});

describe('labels', () => {
	it('names the preview after the feed, with the region on popular only', () => {
		expect(widgetHeaderLabel('popular', 'GLOBAL')).toBe('r/popular · Global');
		expect(widgetHeaderLabel('popular', 'IT')).toBe('r/popular · IT');
		expect(widgetHeaderLabel('hot', 'IT')).toBe('Hot');
		expect(widgetHeaderLabel('top', 'GLOBAL')).toBe('Top today');
		expect(widgetHeaderLabel('user/me/m/news', 'GLOBAL')).toBe('m/news');
		expect(widgetHeaderLabel('r/pics', 'GLOBAL')).toBe('r/pics');
	});
});

/** Same samples the preview shows, as a Reddit listing, so the server builds the real text for them. */
function listing(posts = SAMPLE_PREVIEW_POSTS, source?: string) {
	const now = Date.now();
	return {
		data: {
			children: posts.map((p) => ({
				kind: 't3',
				data: { title: p.title, subreddit: source ?? p.subreddit, score: p.score, num_comments: p.comments, created_utc: now / 1000 - p.ageHours * 3600 - 10 },
			})),
		},
	};
}

describe('preview text equals the server text', () => {
	const cases: Array<[string, Partial<WidgetSettings>]> = [
		['default', {}],
		['all details', { details: ['score', 'comments', 'subreddit', 'age'] }],
		['one detail', { details: ['comments'] }],
		['one post', { posts: 1 }],
		['two posts', { posts: 2 }],
		['compact', { style: 'compact', posts: 3 }],
		['compact max', { style: 'compact', posts: 4 }],
		['compact one', { style: 'compact', posts: 1 }],
		['compact two', { style: 'compact', posts: 2 }],
		['detailed three', { posts: 3 }],
		['detailed one, no details but age', { posts: 1, details: ['age'] }],
		['popular region', { source: 'popular', region: 'IT' }],
	];
	for (const [name, patch] of cases) {
		it(name, () => {
			const settings = { ...base, ...patch };
			const options = { region: settings.region, style: settings.style, posts: settings.posts, details: settings.details, hideNsfw: true };
			const built = server.buildWidgetData(listing(), server.parseWidgetSource(settings.source), options, Date.now())!;
			const p = buildWidgetPreview(settings);
			CONTAINER_NAMES.forEach((name, i) => {
				expect(p.view.card.containers[i], `${name}`).toBe(built[name]);
				expect(p.view.expanded.containers[i], `${name}Wide`).toBe(built[`${name}Wide` as keyof typeof built]);
			});
		});
	}

	it('also with mixed and very long titles, and every post count', () => {
		const titles = ['Sunrise over the Dolomites', 'Scientists find new species of deep sea octopus near hydrothermal vents in the Pacific Ocean', 'x'.repeat(150), 'word '.repeat(70).trim(), 'What is a skill everyone should learn but nobody teaches?', 'Short', 'Another quite long title that should wrap onto two lines on the card'];
		const posts = titles.map((title, i) => ({ subreddit: 'AskReddit', title, score: 1000 * (i + 1), comments: 10 * (i + 1), ageHours: i + 1 }));
		for (const style of ['detailed', 'compact'] as const) {
			for (const n of [1, 2, 3, 4]) {
				for (const offset of [0, 1, 3]) {
					const settings = { ...base, style, posts: n, details: ['score', 'comments', 'age'] as WidgetSettings['details'] };
					const rotated = [...posts.slice(offset), ...posts.slice(0, offset)];
					const options = { region: settings.region, style, posts: n, details: settings.details, hideNsfw: true };
					const built = server.buildWidgetData(listing(rotated), server.parseWidgetSource('hot'), options, Date.now())!;
					const p = buildWidgetPreview(settings, rotated);
					CONTAINER_NAMES.forEach((name, i) => {
						expect(p.view.card.containers[i], `${style} ${n} ${offset} ${name}`).toBe(built[name]);
						expect(p.view.expanded.containers[i], `${style} ${n} ${offset} ${name}Wide`).toBe(built[`${name}Wide` as keyof typeof built]);
					});
				}
			}
		}
	});

	it('wraps titles exactly like the server', () => {
		const titles = ['Short', 'What is a small thing that instantly improved your day-to-day life?', 'x'.repeat(120), 'word '.repeat(60).trim(), 'BREAKING NEWS PRESIDENT ANNOUNCES MAJOR CHANGES TO NATIONAL POLICY TODAY AND MORE'];
		for (const t of titles) for (const px of [312, 528]) for (const lines of [1, 2]) expect(titleLines(t, px, lines)).toEqual(server.titleLines(t, px, lines));
		for (const style of ['compact', 'detailed'] as const) for (const n of [1, 2, 3, 4, 5, 6]) expect(titleLineLimit(style, n)).toBe(server.titleLineLimit(style, n));
	});

	it('a single-subreddit source lists posts of that community', () => {
		const settings = { ...base, source: 'r/pics', details: ['subreddit'] as WidgetSettings['details'] };
		const built = server.buildWidgetData(listing(SAMPLE_PREVIEW_POSTS, 'pics'), server.parseWidgetSource('r/pics'), { ...server.DEFAULT_OPTIONS, details: ['subreddit'] })!;
		const p = buildWidgetPreview(settings);
		expect(p.view.card.containers.join('\n')).toContain(' r/pics\n > ');
		expect(p.view.card.containers).toEqual(CONTAINER_NAMES.map((name) => built[name]));
	});
});

describe('row counts and fitting', () => {
	/** Non-blank lines of a view, top to bottom, with the y of each line's top. */
	const screen = (containers: string[]) =>
		containers
			.flatMap((t, c) => t.split('\n').map((text, k) => ({ y: CONTAINER_TOPS[c] + 27 * k, text })))
			.filter((l) => l.text.trim())
			.sort((a, b) => a.y - b.y);

	it('detailed shows one block per post, compact one title per block: posts + 2 (max 6), wrapped to two lines up to 4', () => {
		expect(previewRowCount({ ...base, posts: 3 })).toBe(3);
		expect(previewRowCount({ ...base, style: 'compact', posts: 3 })).toBe(5);
		expect(previewRowCount({ ...base, style: 'compact', posts: 4 })).toBe(6);
		expect(previewRowCount({ ...base, style: 'compact', posts: 1 })).toBe(3);
		const six = screen(buildWidgetPreview({ ...base, style: 'compact', posts: 4 }).view.card.containers);
		expect(six).toHaveLength(6); // one line per title, no rules between them
		expect(six.every((l) => l.text.startsWith(' > '))).toBe(true);
		const one = screen(buildWidgetPreview({ ...base, style: 'compact', posts: 1 }).view.card.containers);
		expect(one.filter((l) => l.text.startsWith(' > '))).toHaveLength(3);
		expect(one.some((l) => l.text.startsWith('    '))).toBe(true); // wrapped second lines
		expect(one.filter((l) => l.text.includes('─'))).toHaveLength(2); // a rule in each gap
	});

	it('detailed 4 posts: one line of title each; 3 or fewer: two', () => {
		const four = screen(buildWidgetPreview({ ...base, posts: 4 }).view.card.containers);
		expect(four.filter((l) => l.text.startsWith(' > '))).toHaveLength(4);
		expect(four.filter((l) => l.text.startsWith('    '))).toHaveLength(0);
		expect(four.filter((l) => l.text.includes('─'))).toHaveLength(3);
		const three = screen(buildWidgetPreview({ ...base, posts: 3 }).view.card.containers);
		expect(three.filter((l) => l.text.startsWith('    ')).length).toBeGreaterThan(0);
		expect(three.filter((l) => l.text.includes('─'))).toHaveLength(2);
	});

	it('unused containers stay empty and no container ends in a blank line', () => {
		const p = buildWidgetPreview({ ...base, posts: 1 });
		expect(p.view.card.containers.filter(Boolean).length).toBeLessThan(7);
		for (const view of ['card', 'expanded'] as const) for (const t of p.view[view].containers) expect(t === '' || t.split('\n').pop()!.trim() !== '').toBe(true);
	});

	it('rule text fits its container', () => {
		for (const [px, text] of [[336, ruleText(336)], [552, ruleText(552)]] as const) expect(textPx(text)).toBeLessThanOrEqual(px);
		expect(ruleText(336)).toBe(` ${'─'.repeat(16)}`);
		expect(ruleText(552)).toBe(` ${'─'.repeat(27)}`);
	});

	it('every line fits its view width, rule lines included', () => {
		const p = buildWidgetPreview({ ...base, posts: 3, details: ['score', 'comments', 'subreddit', 'age'] });
		for (const [view, px] of [['card', 336], ['expanded', 552]] as const) for (const line of screen(p.view[view].containers)) expect(textPx(line.text)).toBeLessThanOrEqual(px);
	});

	it('truncates like the server', () => {
		const titles = ['Short', 'What is a small thing that instantly improved your day-to-day life?', 'BREAKING NEWS PRESIDENT ANNOUNCES MAJOR CHANGES TO NATIONAL POLICY TODAY', 'word '.repeat(60).trim()];
		for (const t of titles) {
			expect(textPx(t)).toBeCloseTo(server.textPx(t), 6);
			expect(truncateWords(t, 60, 416)).toBe(server.truncateWords(t, 60, 512, 416));
			expect(truncateWords(t, 400, 280)).toBe(server.truncateWords(t, 400, 400, 280));
		}
		expect(truncateWords('hello brave new world', 12)).toBe('hello...');
	});
});

describe('device font', () => {
	it('measures lines exactly like the firmware (values from @evenrealities/pretext and the simulator)', () => {
		expect(g2TextPx(' r/AskReddit  [ 48.2k ↑  3.1k c ]  5h')).toBe(298);
		expect(g2TextPx(' > What is the most useful thing you learned in school?')).toBe(472);
		expect(g2TextPx('╭──  Hot  ──╮')).toBe(170);
		expect(g2Advance(' ')).toBe(5);
		expect(g2Advance('─')).toBe(20);
		expect(g2Advance('a')).toBe(12);
	});

	it('draws the divider rule as one 1 px line 14 px below the top of the line and the text inside the 27 px line', () => {
		const rule = layoutText(' ───');
		// in a divider container the rule is on the second line, below a blank one
		expect(new Set(layoutText(' \n ───').map((r) => r.y))).toEqual(new Set([27 + 14]));
		expect(new Set(rule.map((r) => r.y))).toEqual(new Set([14]));
		expect(Math.min(...rule.map((r) => r.x))).toBe(5);
		expect(Math.max(...rule.map((r) => r.x + r.w))).toBe(5 + 60);
		const two = layoutText('Hg\nHg');
		expect(Math.max(...two.map((r) => r.y))).toBeLessThan(27 * 2);
		expect(Math.min(...two.filter((r) => r.y >= 27).map((r) => r.y))).toBeGreaterThanOrEqual(27);
	});

	it('maps brightness like the display: full text 255, dimmer text steps (layout textColor 2: 197), rule 230', () => {
		expect(pixelGrey(9)).toBe(255);
		expect(pixelGrey(9, 2)).toBe(197);
		expect(pixelGrey(7)).toBe(230); // the rule glyph at the default brightness
	});
});
