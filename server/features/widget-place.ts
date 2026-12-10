/**
 * Vertical placement of the widget's text blocks (pure, no imports: src/shared/widget-place.ts is an identical copy that
 * the Settings preview uses, and a test keeps the two files equal).
 *
 * A widget layout is static: every text container sits at a fixed y and draws its text from its own top, line after
 * line on a 27 px pitch. To put a block of lines anywhere on the 288 px canvas, the block goes into one of the containers
 * and is pushed down by leading blank lines (a space each), so its top is `containerY + 27 * k`. With several containers
 * at different phases (y mod 27) a block can land within a pixel or two of any wanted y. A thin rule between two blocks
 * is a `─` line in a container too (the glyph sits 14 px below the top of its line).
 *
 * `placeBlocks` picks, for the blocks of one view (each 1..n lines tall, top to bottom), the container and blank-line count
 * of each block, and of each wanted rule, so that the whole group is vertically balanced: even gaps between the blocks and
 * equal margins above and below. Rules are dropped when the gap is too small to hold one cleanly.
 */

/** Pixel pitch of a text line of the device font. */
export const PLACE_LINE = 27;
/** The first row of ink of a line is this far below its top (capital letters); the descenders reach the bottom of the line. */
export const PLACE_INK_TOP = 6;
/** The `─` glyph is drawn this far below the top of its line. */
export const PLACE_RULE_Y = 14;
/** A rule needs at least this many px of free space between the two blocks (5 px clear on each side). */
export const PLACE_MIN_RULE_GAP = 11;
/** Canvas height of the glasses widget. */
export const PLACE_CANVAS_H = 288;
/** Gaps (and the margins, which are as big) never grow beyond this: a small group is centred as a whole instead. */
export const PLACE_MAX_GAP = 30;
/** Titles only take more lines while the gaps stay at least this big (room for a rule with air around it). */
export const PLACE_MIN_GAP = 15;
/**
 * The most posts each style offers. Detailed (2 lines per post at least) is what the canvas holds. Compact (1 line at least)
 * would hold 7 by the same arithmetic; 6 is the chosen cap.
 */
export const WIDGET_MAX_POSTS = { compact: 6, detailed: 4 } as const;

/** Text lines that `blocks` blocks can have together while every gap (and margin) stays at PLACE_MIN_GAP or more. */
export const maxViewLines = (blocks: number): number => Math.floor((PLACE_CANVAS_H + PLACE_INK_TOP * blocks - PLACE_MIN_GAP * (blocks + 1)) / PLACE_LINE);

/**
 * Lines for each title: one each, then the spare lines go one at a time to the shortest title that still needs more
 * (the earlier post first). `wanted` is what each title needs uncut, `fixed` the lines taken by everything else.
 */
export function allotTitleLines(wanted: readonly number[], fixed: number): number[] {
	const out = wanted.map(() => 1);
	for (let left = maxViewLines(wanted.length) - fixed - wanted.length; left > 0; left--) {
		let pick = -1;
		out.forEach((n, i) => {
			if (n < wanted[i] && (pick < 0 || n < out[pick])) pick = i;
		});
		if (pick < 0) break;
		out[pick]++;
	}
	return out;
}

/** One post of a view: an optional line above the title, and the title wrapped (and cut with "...") to at most `maxLines`. */
export interface ViewPost {
	head: string;
	title: (maxLines: number) => string[];
}

/**
 * Container texts of one view: gives every title its lines, places the blocks and rules, and takes lines back (longest
 * title first) while a container would be over `maxBytes` UTF-8 bytes.
 */
export function fitView(containerTops: readonly number[], posts: readonly ViewPost[], rule: string, dividers: boolean, maxBytes: number): string[] {
	const heads = posts.filter((p) => p.head).length;
	const limits = allotTitleLines(
		posts.map((p) => p.title(Infinity).length),
		heads,
	);
	const wanted = posts.slice(1).map(() => dividers);
	const encoder = new TextEncoder();
	for (;;) {
		const blocks = posts.map((p, i) => (p.head ? [p.head, ...p.title(limits[i])] : p.title(limits[i])));
		const placement = placeBlocks(
			containerTops,
			blocks.map((b) => b.length),
			wanted,
		);
		// Unreachable for the block counts the builders make (a test covers them); stack everything rather than lose it.
		const texts = placement ? placementTexts(placement, containerTops.length, blocks, rule) : containerTops.map((_, i) => (i === 0 ? blocks.map((b) => b.join('\n')).join('\n') : ''));
		if (texts.every((t) => encoder.encode(t).length <= maxBytes)) return texts;
		let longest = 0;
		limits.forEach((n, i) => n > limits[longest] && (longest = i));
		if (limits[longest] <= 1) return texts;
		limits[longest]--;
	}
}

export interface PlacedBlock {
	/** Index into the container list. */
	container: number;
	/** Blank lines in front of the block inside its container. */
	line: number;
	/** Top of the block's first line on the canvas. */
	top: number;
}

export interface PlacedRule {
	container: number;
	line: number;
	/** Canvas y of the rule's centre line. */
	y: number;
	/** The rule sits under block `after` (and above `after + 1`). */
	after: number;
}

export interface Placement {
	blocks: PlacedBlock[];
	rules: PlacedRule[];
	/** Free px between the ink of consecutive blocks. */
	gaps: number[];
	marginTop: number;
	marginBottom: number;
	cost: number;
}

const inkHeight = (lines: number) => PLACE_LINE * lines - PLACE_INK_TOP;

const cache = new Map<string, Placement | null>();

/**
 * @param containerTops y of every text container of the view (they may overlap; each one can hold several blocks (separated by blank lines) plus rules).
 * @param lines height in text lines of every block, top to bottom.
 * @param rules for each gap between two blocks, whether a rule is wanted there (`rules.length === lines.length - 1`).
 */
export function placeBlocks(containerTops: readonly number[], lines: readonly number[], rules: readonly boolean[]): Placement | null {
	const key = `${containerTops.join(',')}|${lines.join(',')}|${rules.map(Number).join('')}`;
	const hit = cache.get(key);
	if (hit !== undefined) return hit;
	const out = search(containerTops, lines, rules);
	cache.set(key, out);
	return out;
}

function search(tops: readonly number[], lines: readonly number[], wanted: readonly boolean[]): Placement | null {
	const n = lines.length;
	if (!n) return { blocks: [], rules: [], gaps: [], marginTop: 0, marginBottom: 0, cost: 0 };
	const inks = lines.map(inkHeight);
	const free = PLACE_CANVAS_H - inks.reduce((a, b) => a + b, 0);
	// Wanted spacing: n + 1 equal slots (gaps and margins alike), but never above PLACE_MAX_GAP: then the group is centred.
	const gap = Math.min(PLACE_MAX_GAP, free / (n + 1));
	const margin = (free - (n - 1) * gap) / 2;
	const ideal: number[] = [];
	let ink = margin;
	for (let i = 0; i < n; i++) {
		ideal.push(ink - PLACE_INK_TOP);
		ink += inks[i] + gap;
	}
	const candidates = lines.map((l, i) => {
		const out: Array<{ c: number; k: number; top: number }> = [];
		tops.forEach((y, c) => {
			for (let k = 0; y + k * PLACE_LINE + l * PLACE_LINE <= PLACE_CANVAS_H; k++) {
				const top = y + k * PLACE_LINE;
				if (Math.abs(top - ideal[i]) <= PLACE_LINE / 2 + 2) out.push({ c, k, top });
			}
		});
		return out.sort((a, b) => Math.abs(a.top - ideal[i]) - Math.abs(b.top - ideal[i])).slice(0, 4);
	});
	const cur: Array<{ c: number; k: number; top: number }> = [];
	const base = (pick: typeof cur) => {
		let cost = 0;
		for (let i = 0; i < n - 1; i++) cost += 2 * Math.abs(pick[i + 1].top + PLACE_INK_TOP - (pick[i].top + PLACE_LINE * lines[i]) - gap);
		cost += Math.abs(pick[0].top + PLACE_INK_TOP - margin) + Math.abs(PLACE_CANVAS_H - (pick[n - 1].top + PLACE_LINE * lines[n - 1]) - margin);
		return cost;
	};
	const scored: Array<{ pick: typeof cur; cost: number }> = [];
	const rec = (i: number) => {
		if (i === n) {
			scored.push({ pick: cur.map((p) => ({ ...p })), cost: base(cur) });
			return;
		}
		for (const cd of candidates[i]) {
			if (i > 0 && cd.top + PLACE_INK_TOP < cur[i - 1].top + PLACE_LINE * lines[i - 1] + PLACE_MIN_RULE_GAP - 4) continue;
			cur.push(cd);
			rec(i + 1);
			cur.pop();
		}
	};
	rec(0);
	if (!scored.length) return null;
	scored.sort((a, b) => a.cost - b.cost);
	let best: Placement | null = null;
	for (const sc of scored.slice(0, 300)) {
		const pk = sc.pick;
		const found: PlacedRule[] = [];
		const taken = new Set<string>();
		let rcost = 0;
		let hidden = 0;
		for (let i = 0; i < n - 1; i++) {
			if (!wanted[i]) continue;
			const endInk = pk[i].top + PLACE_LINE * lines[i];
			const startInk = pk[i + 1].top + PLACE_INK_TOP;
			const g = startInk - endInk;
			if (g < PLACE_MIN_RULE_GAP) {
				hidden++;
				continue;
			}
			const mid = (endInk + startInk) / 2;
			const tol = Math.min(10, g / 2 - 4);
			let hit: { c: number; k: number; y: number } | null = null;
			let bd = Infinity;
			tops.forEach((y0, c) => {
				for (let k = 0; y0 + (k + 1) * PLACE_LINE <= PLACE_CANVAS_H; k++) {
					if (pk.some((p, j) => p.c === c && k >= p.k && k < p.k + lines[j])) continue; // inside a block of this container
					if (taken.has(`${c}:${k}`)) continue;
					const y = y0 + k * PLACE_LINE + PLACE_RULE_Y;
					const d = Math.abs(y - mid) + 0.02 * k;
					if (d < bd) {
						bd = d;
						hit = { c, k, y };
					}
				}
			});
			const h = hit as { c: number; k: number; y: number } | null;
			if (!h || Math.abs(h.y - mid) > tol) {
				hidden++;
				continue;
			}
			taken.add(`${h.c}:${h.k}`);
			found.push({ container: h.c, line: h.k, y: h.y, after: i });
			rcost += 1.5 * Math.abs(h.y - mid);
		}
		const total = sc.cost + rcost + hidden * 8;
		if (!best || total < best.cost) {
			best = {
				blocks: pk.map((p) => ({ container: p.c, line: p.k, top: p.top })),
				rules: found,
				gaps: pk.slice(1).map((p, i) => p.top + PLACE_INK_TOP - (pk[i].top + PLACE_LINE * lines[i])),
				marginTop: pk[0].top + PLACE_INK_TOP,
				marginBottom: PLACE_CANVAS_H - (pk[n - 1].top + PLACE_LINE * lines[n - 1]),
				cost: total,
			};
		}
	}
	return best;
}

/** Text of every container for a placement: blank lines (a space each, so they are not trimmed) up to the block, then its lines; rules on their lines. */
export function placementTexts(placement: Placement, containerCount: number, blockLines: readonly (readonly string[])[], rule: string): string[] {
	const slots: string[][] = Array.from({ length: containerCount }, () => []);
	placement.blocks.forEach((b, i) => blockLines[i].forEach((text, q) => (slots[b.container][b.line + q] = text)));
	for (const r of placement.rules) slots[r.container][r.line] = rule;
	return slots.map((arr) => Array.from(arr, (x) => x ?? ' ').join('\n'));
}
