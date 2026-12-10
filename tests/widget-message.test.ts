import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { messageWidget, type WidgetText } from '../server/features/widget-core';
import { CONTAINER_NAMES } from '../server/features/widget-layout';
import { HINT_W, LOGO_H, LOGO_PNG_BASE64, LOGO_W, MESSAGE_VIEWS } from '../src/shared/widget-logo';
import { LOADING_TEXT, loadingViewText, messagePreview, messageViewText, WIDGET_MESSAGES, type MessageId, type PreviewScreen } from '../src/shared/widget-message';
import { g2TextPx, layoutText, VIEW_LAYOUT } from '../src/shared/widget-preview';
import { readFileSync } from 'node:fs';

const ids = Object.keys(WIDGET_MESSAGES) as MessageId[];
const png = Buffer.from(LOGO_PNG_BASE64, 'base64');

describe('the logo', () => {
	it('is a small 4-bit greyscale PNG of the Reddit Feed app icon, no bigger than 100 x 100', () => {
		expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
		expect(png.readUInt32BE(16)).toBe(LOGO_W);
		expect(png.readUInt32BE(20)).toBe(LOGO_H);
		expect(png[24]).toBe(4); // bit depth
		expect(png[25]).toBe(3); // palette
		expect(LOGO_W).toBeLessThanOrEqual(100);
		expect(LOGO_H).toBeLessThanOrEqual(100);
		expect(png.length).toBeLessThan(2000);
	});

	it('is the lit cells of public/icon.svg, cropped to their bounding box and scaled 3x', () => {
		// decode the 4-bit rows
		let idat = Buffer.alloc(0);
		for (let i = 8; i < png.length; ) {
			const len = png.readUInt32BE(i);
			if (png.toString('ascii', i + 4, i + 8) === 'IDAT') idat = Buffer.concat([idat, png.subarray(i + 8, i + 8 + len)]);
			i += 12 + len;
		}
		const data = inflateSync(idat);
		const stride = Math.ceil((LOGO_W * 4) / 8);
		expect(data.length).toBe(LOGO_H * (stride + 1));
		// undo the PNG row filters (1 byte per pixel group, since the pixels are 4 bit)
		const rows: number[][] = [];
		for (let y = 0; y < LOGO_H; y++) {
			const type = data[y * (stride + 1)];
			const row: number[] = [];
			for (let i = 0; i < stride; i++) {
				const cur = data[y * (stride + 1) + 1 + i];
				const a = i > 0 ? row[i - 1] : 0;
				const b = y > 0 ? rows[y - 1][i] : 0;
				const c = i > 0 && y > 0 ? rows[y - 1][i - 1] : 0;
				const pa = Math.abs(b - c);
				const pb = Math.abs(a - c);
				const pc = Math.abs(a + b - 2 * c);
				const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
				row.push(([cur, cur + a, cur + b, cur + ((a + b) >> 1), cur + paeth][type] ?? NaN) & 255);
			}
			rows.push(row);
		}
		const lit = (x: number, y: number) => ((rows[y][x >> 1] >> (x & 1 ? 0 : 4)) & 15) > 7;
		const svg = readFileSync(new URL('../public/icon.svg', import.meta.url), 'utf8');
		const cells = new Set<string>();
		for (const m of svg.matchAll(/M(\d+) (\d+)h(\d+)v(\d+)h-\d+Z/g)) {
			const [x, y, w, h] = m.slice(1).map(Number);
			for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) cells.add(`${xx},${yy}`);
		}
		const xs = [...cells].map((c) => Number(c.split(',')[0]));
		const ys = [...cells].map((c) => Number(c.split(',')[1]));
		const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
		expect([(Math.max(...xs) + 1 - x0) * 3, (Math.max(...ys) + 1 - y0) * 3]).toEqual([LOGO_W, LOGO_H]);
		for (let y = 0; y < LOGO_H; y++) for (let x = 0; x < LOGO_W; x++) expect(lit(x, y)).toBe(cells.has(`${x0 + Math.floor(x / 3)},${y0 + Math.floor(y / 3)}`));
	});
});

describe('message texts', () => {
	it('are two short plain-language lines: what happened, what to do, no triangle, status code or jargon', () => {
		expect(ids).toEqual(['login', 'notFound', 'noAccess', 'loginFailed', 'loginExpired', 'nsfwHidden', 'empty', 'unavailable']);
		for (const id of ids) {
			const { title, hint } = WIDGET_MESSAGES[id];
			expect(`${title}${hint}`).not.toMatch(/▲|\b\d{3}\b|token|http|\bapi\b|oauth|exception/i);
			expect(g2TextPx(title)).toBeLessThanOrEqual(MESSAGE_VIEWS.card.w - 24); // fits the card with room
			expect(g2TextPx(hint)).toBeLessThanOrEqual(HINT_W - 8);
		}
	});
});

const fieldsOf = (text: WidgetText, suffix: '' | 'Wide') => ({ containers: CONTAINER_NAMES.map((n) => text[`${n}${suffix}` as keyof WidgetText]), hint: text[`hint${suffix}` as 'hint' | 'hintWide'] });

describe('preview mirrors the server', () => {
	for (const id of ids) {
		it(`${id}: same text in every container, both views`, () => {
			const server = messageWidget(id);
			const preview = messagePreview(id);
			expect(fieldsOf(server, '')).toEqual({ containers: preview.card.containers, hint: preview.card.hint });
			expect(fieldsOf(server, 'Wide')).toEqual({ containers: preview.expanded.containers, hint: preview.expanded.hint });
			expect(preview.card.logo).toBe(true);
			expect(server.logo).toBe(LOGO_PNG_BASE64);
		});
	}
	it('loading: one centred line in the hint container, 32 bytes at most, no logo', () => {
		const p = messagePreview('loading' satisfies PreviewScreen);
		expect(p.card.logo).toBe(false);
		expect(p.card.containers.every((c) => c === '')).toBe(true);
		expect(p.card.hint).toBe(loadingViewText().hint);
		expect(Buffer.byteLength(p.card.hint)).toBeLessThanOrEqual(32);
		expect(p.card.hint.trim()).toBe(LOADING_TEXT);
	});
});

/** Left and right ink edge (canvas x) of the widest lit row of a text in its container. */
function inkSpan(text: string, boxX: number) {
	const runs = layoutText(text);
	const left = Math.min(...runs.map((r) => r.x));
	const right = Math.max(...runs.map((r) => r.x + r.w));
	return { left: boxX + left, right: boxX + right };
}

describe('centring', () => {
	for (const view of ['card', 'expanded'] as const) {
		it(`${view}: title, hint and loading are centred on the view and the logo sits above them`, () => {
			const layout = VIEW_LAYOUT[view];
			const centre = layout.width / 2;
			for (const id of ids) {
				const t = messageViewText(WIDGET_MESSAGES[id], view);
				const title = t.containers.find(Boolean)!;
				const box = layout.boxes[t.containers.findIndex(Boolean)];
				const a = inkSpan(title, box.x);
				expect(Math.abs((a.left + a.right) / 2 - centre)).toBeLessThanOrEqual(5);
				const h = inkSpan(t.hint, layout.boxes[7].x);
				expect(Math.abs((h.left + h.right) / 2 - centre)).toBeLessThanOrEqual(5);
			}
			const l = inkSpan(loadingViewText().hint, layout.boxes[7].x);
			expect(Math.abs((l.left + l.right) / 2 - centre)).toBeLessThanOrEqual(5);
			expect(layout.logo.x + layout.logo.w / 2).toBe(centre);
		});
	}
});
