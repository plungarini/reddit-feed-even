import { SegmentedControl } from 'even-toolkit/web';
import { useMemo, useState } from 'react';
import { buildWidgetPreview, layoutText, pixelGrey, VIEW_LAYOUT, type ContainerBox, type PreviewView } from '../../shared/widget-preview';
import type { WidgetSettings } from '../../shared/widget-settings';

const VIEW_OPTIONS = [
	{ value: 'card', label: 'Card' },
	{ value: 'expanded', label: 'Expanded' },
];

/**
 * Every lit pixel of the view as SVG path data, grouped by brightness: the text is drawn with the device's own glyph bitmaps
 * (1 px = 1 SVG unit at the real 576x288 / 352x288 canvas), so it is the same picture the glasses show, only scaled.
 */
function pixelPaths(boxes: Array<{ box: ContainerBox; text: string }>): Array<{ grey: number; d: string }> {
	const byGrey = new Map<number, string>();
	for (const { box, text } of boxes) {
		if (!text) continue;
		const inset = box.paddingLength + box.borderWidth;
		for (const run of layoutText(text)) {
			const grey = pixelGrey(run.level, box.textColor);
			if (!grey) continue;
			byGrey.set(grey, `${byGrey.get(grey) ?? ''}M${box.x + inset + run.x} ${box.y + inset + run.y}h${run.w}v1h-${run.w}z`);
		}
	}
	return [...byGrey].map(([grey, d]) => ({ grey, d }));
}

/** The post containers take `containers`; the hint container after them is only used by message screens, so it stays out. */
function viewBoxes(view: PreviewView, containers: string[]) {
	return containers.map((text, i) => ({ box: VIEW_LAYOUT[view].boxes[i], text }));
}

/**
 * Monochrome mock-up of the glasses widget (card 352x288, expanded 576x288), drawn from the same containers
 * as the real layout (seven text containers, blocks of text spread over the full height with thin rules between them)
 * as one SVG so it scales to any width.
 */
export function WidgetPreview({ settings }: { settings: WidgetSettings }) {
	const [view, setView] = useState<PreviewView>('card');
	const preview = useMemo(() => buildWidgetPreview(settings), [settings]);
	const layout = VIEW_LAYOUT[view];
	const paths = useMemo(() => pixelPaths(viewBoxes(view, preview.view[view].containers)), [view, preview]);
	const wide = view === 'expanded';

	return (
		<div className="flex flex-col gap-3" data-testid="widget-preview">
			<div className="flex flex-col gap-1">
				<span className="text-detail uppercase tracking-wide text-text-dim">Preview of the glasses widget</span>
				<span className="text-detail text-text-dim">Sample posts, not live data. Updates as you change the settings below.</span>
			</div>
			<SegmentedControl size="small" options={VIEW_OPTIONS} value={view} onValueChange={(value) => setView(value as PreviewView)} />
			<svg
				role="img"
				aria-label={`Preview of the ${wide ? 'expanded' : 'card'} Dashboard widget: ${preview.label}`}
				viewBox={`0 0 ${layout.width} ${layout.height}`}
				className="mx-auto block w-full rounded-[6px]"
				style={{ maxWidth: layout.width, background: '#000' }}
				data-view={view}
			>
				{paths.map(({ grey, d }) => (
					<path key={grey} d={d} fill={`rgb(0 ${grey} 0)`} />
				))}
			</svg>
		</div>
	);
}
