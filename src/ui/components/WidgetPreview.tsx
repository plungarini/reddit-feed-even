import { SegmentedControl, Select } from 'even-toolkit/web';
import { useMemo, useState } from 'react';
import { messagePreview, WIDGET_MESSAGES, type PreviewScreen } from '../../shared/widget-message';
import { LOGO_PNG_BASE64 } from '../../shared/widget-logo';
import { buildWidgetPreview, layoutText, pixelGrey, VIEW_LAYOUT, type ContainerBox, type PreviewView, type ViewContent } from '../../shared/widget-preview';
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

/** The seven post containers take `containers`, the eighth (dim hint) takes `hint`. */
function viewBoxes(view: PreviewView, content: ViewContent) {
	return VIEW_LAYOUT[view].boxes.map((box, i) => ({ box, text: i < content.containers.length ? content.containers[i] : (content.hint ?? '') }));
}

const SCREEN_OPTIONS: Array<{ value: PreviewScreen | 'posts'; label: string }> = [
	{ value: 'posts', label: 'Posts' },
	{ value: 'loading', label: 'Loading' },
	{ value: 'login', label: 'Login needed' },
	{ value: 'notFound', label: 'Feed not found' },
	{ value: 'noAccess', label: 'No access' },
	{ value: 'loginFailed', label: 'Login failed' },
	{ value: 'loginExpired', label: 'Login expired' },
	{ value: 'nsfwHidden', label: 'Only NSFW posts' },
	{ value: 'empty', label: 'No posts' },
	{ value: 'unavailable', label: "Can't load posts" },
];

/**
 * Monochrome mock-up of the glasses widget (card 352x288, expanded 576x288), drawn from the same containers
 * as the real layout (seven text containers, blocks of text spread over the full height with thin rules between them)
 * as one SVG so it scales to any width.
 */
export function WidgetPreview({ settings }: { settings: WidgetSettings }) {
	const [view, setView] = useState<PreviewView>('card');
	const [screen, setScreen] = useState<PreviewScreen | 'posts'>('posts');
	const preview = useMemo(() => buildWidgetPreview(settings), [settings]);
	const content = useMemo(() => (screen === 'posts' ? preview.view[view] : messagePreview(screen)[view]), [screen, preview, view]);
	const layout = VIEW_LAYOUT[view];
	const paths = useMemo(() => pixelPaths(viewBoxes(view, content)), [view, content]);
	const wide = view === 'expanded';

	return (
		<div className="flex flex-col gap-3" data-testid="widget-preview">
			<div className="flex flex-col gap-1">
				<span className="text-detail uppercase tracking-wide text-text-dim">Preview of the glasses widget</span>
				<span className="text-detail text-text-dim">Sample posts, not live data. Updates as you change the settings below. Pick another screen to see what the widget says when it has no posts.</span>
			</div>
			<SegmentedControl size="small" options={VIEW_OPTIONS} value={view} onValueChange={(value) => setView(value as PreviewView)} />
			<Select value={screen} onValueChange={(value) => setScreen(value as PreviewScreen | 'posts')} options={SCREEN_OPTIONS} className="w-full" />
			<svg
				role="img"
				aria-label={`Preview of the ${wide ? 'expanded' : 'card'} Dashboard widget: ${screen === 'posts' ? preview.label : screen === 'loading' ? 'Loading' : WIDGET_MESSAGES[screen].title}`}
				viewBox={`0 0 ${layout.width} ${layout.height}`}
				className="mx-auto block w-full rounded-[6px]"
				style={{ maxWidth: layout.width, background: '#000' }}
				data-view={view}
			>
				{content.logo && (
					<>
						<defs>
							<filter id="widget-logo-green" colorInterpolationFilters="sRGB">
								<feColorMatrix type="matrix" values="0 0 0 0 0  1 0 0 0 0  0 0 0 0 0  0 0 0 1 0" />
							</filter>
						</defs>
						<image
							data-testid="widget-preview-logo"
							href={`data:image/png;base64,${LOGO_PNG_BASE64}`}
							x={layout.logo.x}
							y={layout.logo.y}
							width={layout.logo.w}
							height={layout.logo.h}
							filter="url(#widget-logo-green)"
							style={{ imageRendering: 'pixelated' }}
						/>
					</>
				)}
				{paths.map(({ grey, d }) => (
					<path key={grey} d={d} fill={`rgb(0 ${grey} 0)`} />
				))}
			</svg>
		</div>
	);
}
