import { describe, expect, it } from 'vitest';
import { messageWidget, type WidgetText } from '../server/features/widget-core';
import { CONTAINER_NAMES } from '../server/features/widget-layout';
import { HINT_W, MESSAGE_VIEWS } from '../src/shared/widget-message-layout';
import { LOADING_TEXT, loadingViewText, messageViewText, WIDGET_MESSAGES, type MessageId } from '../src/shared/widget-message';
import { g2TextPx, layoutText, VIEW_LAYOUT } from '../src/shared/widget-preview';
import { readFileSync } from 'node:fs';

const ids = Object.keys(WIDGET_MESSAGES) as MessageId[];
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

describe('server message screens', () => {
	for (const id of ids) {
		it(`${id}: the message text in every container, both views`, () => {
			const server = messageWidget(id);
			for (const [view, suffix] of [['card', ''], ['expanded', 'Wide']] as const) expect(fieldsOf(server, suffix)).toEqual(messageViewText(WIDGET_MESSAGES[id], view));
			expect(server.logo).toBe('');
		});
	}
	it('loading: the manifest placeholder is one centred line in the hint container, 32 bytes at most', () => {
		const p = loadingViewText();
		const manifest = JSON.parse(readFileSync(new URL('../public/widget/manifest.json', import.meta.url), 'utf8'));
		expect(manifest.defaultData.response.hint).toBe(p.hint);
		expect(p.containers.every((c) => c === '')).toBe(true);
		expect(Buffer.byteLength(p.hint)).toBeLessThanOrEqual(32);
		expect(p.hint.trim()).toBe(LOADING_TEXT);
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
		it(`${view}: title, hint and loading are centred on the view`, () => {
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
		});
	}
});
