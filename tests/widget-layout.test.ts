import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HINT_TEXT_COLOR, HINT_Y, LOGO_H, LOGO_W } from '../src/shared/widget-logo';
import { CANVAS_H, CONTAINER_NAMES, CONTAINER_TOPS, EXPERIMENTAL_ROW_STYLE, LINE_H, WIDGET_LAYOUT } from '../server/features/widget-layout';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../public/widget/${name}`, import.meta.url), 'utf8'));

describe('public/widget/layout.json', () => {
	it('is the generated layout (run `npm run widget:layout`)', () => {
		expect(read('layout.json')).toEqual(WIDGET_LAYOUT);
	});

	it('has the logo image, seven post containers plus the hint (the cap is eight), no header or footer, and fits the views', () => {
		for (const [name, width] of [['card', 352], ['expanded', 576]] as const) {
			const view = read('layout.json')[name];
			expect(view.textObject).toHaveLength(8);
			expect(view.textObject.length).toBeLessThanOrEqual(8);
			expect(view.imageObject).toHaveLength(1);
			expect(view.imageObject.length).toBeLessThanOrEqual(4);
			expect(view.containerTotalNum).toBe(view.textObject.length + view.imageObject.length);
			expect(view.containerTotalNum).toBeLessThanOrEqual(12);
			const [logo] = view.imageObject;
			expect(logo).toMatchObject({ containerName: 'logo', width: LOGO_W, height: LOGO_H });
			// centred in the view, a 20..100 px image, inside the canvas
			expect(logo.xPosition + LOGO_W / 2).toBe(width / 2);
			expect(Math.min(LOGO_W, LOGO_H)).toBeGreaterThanOrEqual(20);
			expect(Math.max(LOGO_W, LOGO_H)).toBeLessThanOrEqual(100);
			expect(logo.yPosition + logo.height).toBeLessThanOrEqual(288);
			const ids = [...view.textObject, ...view.imageObject].map((b: { containerID: number }) => b.containerID);
			expect(new Set(ids).size).toBe(ids.length);
			for (const box of [...view.textObject, ...view.imageObject]) {
				expect(box.xPosition + box.width).toBeLessThanOrEqual(width);
				expect(box.yPosition + box.height).toBeLessThanOrEqual(288);
				expect(box.containerName).not.toMatch(/footer|banner|header/i);
			}
		}
	});

	it('has the hint as the last text container: centred, dim, empty by default', () => {
		for (const [name, width] of [['card', 352], ['expanded', 576]] as const) {
			const hint = read('layout.json')[name].textObject[7];
			expect(hint.containerName).toBe(name === 'card' ? 'hint' : 'hintWide');
			expect(hint).toMatchObject({ yPosition: HINT_Y, textColor: HINT_TEXT_COLOR, content: '' });
			expect(hint.xPosition + hint.width / 2).toBe(width / 2);
		}
	});

	it('has the plain-text look: no border, radius or padding on any container, and the default text brightness', () => {
		for (const name of ['card', 'expanded']) {
			for (const box of read('layout.json')[name].textObject.slice(0, 7)) {
				expect(box.borderRadius).toBeUndefined();
				expect(box.borderColor).toBeUndefined();
				expect(box.textColor).toBeUndefined();
				if (EXPERIMENTAL_ROW_STYLE) expect(box).toMatchObject({ borderWidth: 0, paddingLength: 0 });
				else expect(box).not.toHaveProperty('borderWidth');
			}
		}
	});

	it('spreads the container tops over one text line, and lets every container run to the bottom edge', () => {
		expect(CONTAINER_NAMES).toHaveLength(CONTAINER_TOPS.length);
		const phases = [...CONTAINER_TOPS].sort((a, b) => a - b);
		expect(phases[0]).toBeGreaterThanOrEqual(0);
		expect(phases[phases.length - 1]).toBeLessThan(LINE_H);
		// no big hole in the phases: some container starts a line within 6 px of any y
		for (let i = 1; i < phases.length; i++) expect(phases[i] - phases[i - 1]).toBeLessThanOrEqual(7);
		expect(phases[0] + LINE_H - phases[phases.length - 1]).toBeLessThanOrEqual(7);
		for (const name of ['card', 'expanded']) {
			const boxes = (read('layout.json')[name].textObject as Array<{ containerName: string; yPosition: number; height: number; xPosition: number }>).slice(0, 7);
			boxes.forEach((box, i) => {
				expect(box.containerName.replace('Wide', '')).toBe(CONTAINER_NAMES[i]);
				expect(box.yPosition).toBe(CONTAINER_TOPS[i]);
				expect(box.yPosition + box.height).toBe(CANVAS_H);
			});
		}
	});

	it('binds every container name in the manifest, and nothing else', () => {
		const manifest = read('manifest.json');
		const layout = read('layout.json');
		const texts = [...layout.card.textObject, ...layout.expanded.textObject].map((b: { containerName: string }) => b.containerName).sort();
		const names = [...texts, 'logo'].sort();
		expect(Object.keys(manifest.bindings).sort()).toEqual(names);
		expect(Object.keys(manifest.data.responseMap).sort()).toEqual(names);
		// the logo has no default (the loading placeholder is text only); every text container does, and none is bigger than 32 bytes
		expect(Object.keys(manifest.defaultData.response).sort()).toEqual(texts);
		expect(manifest.bindings.logo).toEqual({ from: 'data.logo' });
		expect(manifest.data.responseMap.logo).toBe('$.logo');
		expect(manifest.defaultData.response.hint.trim()).toBe('Loading...');
		expect(manifest.defaultData.response.hintWide).toBe(manifest.defaultData.response.hint);
		for (const value of Object.values(manifest.defaultData.response) as string[]) expect(new TextEncoder().encode(value).length).toBeLessThanOrEqual(32);
		expect(JSON.stringify(manifest)).not.toMatch(/footer/i);
	});
});
