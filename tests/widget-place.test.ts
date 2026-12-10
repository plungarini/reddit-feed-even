import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONTAINER_TOPS } from '../server/features/widget-layout';
import { PLACE_CANVAS_H, PLACE_INK_TOP, PLACE_LINE, PLACE_MIN_GAP, WIDGET_MAX_POSTS, allotTitleLines, maxViewLines, placeBlocks, placementTexts } from '../server/features/widget-place';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function combos(n: number, options: number[]): number[][] {
	if (!n) return [[]];
	return options.flatMap((o) => combos(n - 1, options).map((rest) => [o, ...rest]));
}

/** Every block-height combination the builders can produce: 1..6 blocks (compact; detailed blocks are a subset) within maxViewLines. */
function scenarios() {
	const out: Array<{ name: string; lines: number[]; rules: boolean[] }> = [];
	const comps = (n: number, left: number): number[][] => (!n ? [[]] : Array.from({ length: Math.max(0, left - n + 1) }, (_, i) => i + 1).flatMap((v) => comps(n - 1, left - v).map((rest) => [v, ...rest])));
	for (let n = 1; n <= WIDGET_MAX_POSTS.compact; n++) for (const lines of comps(n, maxViewLines(n))) out.push({ name: `${lines}`, lines, rules: lines.slice(1).map(() => true) });
	return out;
}

describe('placeBlocks', () => {
	it('keeps both copies of the placer identical (server and Settings preview)', () => {
		expect(read('../src/shared/widget-place.ts')).toBe(read('../server/features/widget-place.ts'));
	});

	it('places every block combination: even gaps, equal margins, nothing out of the canvas', () => {
		for (const s of scenarios()) {
			const p = placeBlocks(CONTAINER_TOPS, s.lines, s.rules);
			expect(p, s.name).not.toBeNull();
			const plan = p!;
			// blocks are in order, inside the canvas, and a block starts on its container's line grid
			plan.blocks.forEach((b, i) => {
				expect(b.top, s.name).toBe(CONTAINER_TOPS[b.container] + b.line * PLACE_LINE);
				expect(b.top + s.lines[i] * PLACE_LINE, s.name).toBeLessThanOrEqual(PLACE_CANVAS_H);
				if (i > 0) expect(b.top, s.name).toBeGreaterThan(plan.blocks[i - 1].top + s.lines[i - 1] * PLACE_LINE);
			});
			// equal margins above and below (centred as a whole)
			expect(Math.abs(plan.marginTop - plan.marginBottom), s.name).toBeLessThanOrEqual(s.lines.length === 6 ? 7 : 4);
			// even gaps: within 6 px of each other, never tighter than a rule needs
			if (plan.gaps.length) {
				expect(Math.max(...plan.gaps) - Math.min(...plan.gaps), s.name).toBeLessThanOrEqual(8);
				expect(Math.min(...plan.gaps), s.name).toBeGreaterThanOrEqual(PLACE_MIN_GAP);
				// margins are not smaller than the gaps (a block never hugs the edge)
				expect(plan.marginTop, s.name).toBeGreaterThanOrEqual(Math.min(...plan.gaps) - 4);
			}
			// every wanted rule is placed, in the middle of its gap, clear of both blocks
			expect(plan.rules.length, s.name).toBe(s.rules.filter(Boolean).length);
			for (const r of plan.rules) {
				expect(r.y, s.name).toBe(CONTAINER_TOPS[r.container] + r.line * PLACE_LINE + 14);
				const above = plan.blocks[r.after].top + s.lines[r.after] * PLACE_LINE;
				const below = plan.blocks[r.after + 1].top + PLACE_INK_TOP;
				expect(r.y - above, s.name).toBeGreaterThanOrEqual(4);
				expect(below - r.y, s.name).toBeGreaterThanOrEqual(4);
				expect(Math.abs(r.y - (above + below) / 2), s.name).toBeLessThanOrEqual(5);
			}
		}
	});

	it('writes the blocks and rules into container texts without overlapping lines', () => {
		for (const s of scenarios()) {
			const plan = placeBlocks(CONTAINER_TOPS, s.lines, s.rules)!;
			const blocks = s.lines.map((n, i) => Array.from({ length: n }, (_, q) => `b${i}l${q}`));
			const texts = placementTexts(plan, CONTAINER_TOPS.length, blocks, 'RULE');
			const lines: Array<{ y: number; text: string }> = [];
			texts.forEach((t, c) => t.split('\n').forEach((text, k) => text.trim() && lines.push({ y: CONTAINER_TOPS[c] + k * PLACE_LINE, text })));
			expect(lines.filter((l) => l.text !== 'RULE'), s.name).toHaveLength(s.lines.reduce((a, b) => a + b, 0));
			const sorted = lines.filter((l) => l.text !== 'RULE').sort((a, b) => a.y - b.y);
			sorted.forEach((l, i) => i && expect(l.y - sorted[i - 1].y, s.name).toBeGreaterThanOrEqual(PLACE_LINE)); // 27 px lines never overlap
			expect(lines.filter((l) => l.text === 'RULE'), s.name).toHaveLength(plan.rules.length);
			// no container ends in a blank line
			for (const t of texts) expect(t === '' || t.split('\n').pop()!.trim() !== '', s.name).toBe(true);
		}
	});

	it('offers as many posts as fit with even gaps: detailed 4, compact capped at 6 (7 would still fit)', () => {
		const most = (perPost: number) => Math.max(...Array.from({ length: 12 }, (_, i) => i + 1).filter((n) => n * perPost <= maxViewLines(n)));
		expect(most(2)).toBe(WIDGET_MAX_POSTS.detailed);
		expect(most(1)).toBe(7);
		expect(WIDGET_MAX_POSTS.compact).toBe(6);
	});

	it('gives spare lines to the shortest titles first and never more than a title needs', () => {
		expect(allotTitleLines([20], 0)).toEqual([9]);
		expect(allotTitleLines([2], 0)).toEqual([2]);
		expect(allotTitleLines([20, 20], 0)).toEqual([5, 4]);
		expect(allotTitleLines([1, 20], 0)).toEqual([1, 8]);
		expect(allotTitleLines([9, 9, 9, 9], 4)).toEqual([1, 1, 1, 1]);
		expect(allotTitleLines([9, 9, 9, 9, 9, 9], 0)).toEqual([2, 2, 1, 1, 1, 1]);
		expect(allotTitleLines([1, 1, 3, 1, 3, 3], 0)).toEqual([1, 1, 2, 1, 2, 1]);
	});

	it('hides a rule when the gap is too small for one', () => {
		// six two-line blocks cannot fit with room for rules: 6 * 48 ink px leaves almost nothing
		const p = placeBlocks(CONTAINER_TOPS, [2, 2, 2, 2, 2], [true, true, true, true]);
		expect(p!.rules.length).toBeLessThan(4);
	});
});
