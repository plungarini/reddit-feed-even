import { Badge, Button, Card, Input, SectionHeader, SegmentedControl, Select, SettingsGroup, Tag, Toggle } from 'even-toolkit/web';
import { useEffect, useRef, useState } from 'react';
import { REGIONS } from '../../shared/regions';
import { getStoredItem } from '../../shared/storage';
import { COMPACT_WRAP_MAX, DETAILED_WRAP_MAX, previewRowCount } from '../../shared/widget-preview';
import {
	loadWidgetSettings,
	MAX_WIDGET_POSTS,
	MIN_WIDGET_POSTS,
	saveWidgetSettings,
	syncWidgetAuth,
	WIDGET_KEYS,
	WIDGET_DEFAULTS,
	WIDGET_DETAIL_LABELS,
	WIDGET_DETAILS,
	type WidgetDetail,
	type WidgetSettings as WidgetSettingsValues,
	type WidgetStyle,
} from '../../shared/widget-settings';
import { normalizeWidgetSource, sourceNeedsLogin, WIDGET_FEEDS, widgetSourceKind } from '../../shared/widget-source';
import { Field } from './Field';
import { WidgetPreview } from './WidgetPreview';

const CUSTOM = 'custom';

const SOURCE_OPTIONS = [
	...WIDGET_FEEDS.map((feed) => ({ value: feed.value, label: feed.needsLogin ? `${feed.label} (needs login)` : feed.label })),
	{ value: CUSTOM, label: 'A subreddit or multireddit…' },
];

const STYLE_OPTIONS = [
	{ value: 'compact', label: 'Compact' },
	{ value: 'detailed', label: 'Detailed' },
];

const POST_OPTIONS = Array.from({ length: MAX_WIDGET_POSTS - MIN_WIDGET_POSTS + 1 }, (_, i) => {
	const value = String(MIN_WIDGET_POSTS + i);
	return { value, label: value };
});

const sourceChosenHint = (hasLogin: boolean) =>
	hasLogin ? 'The feed or community the widget reads. Until you pick one, it shows Best, your own home feed.' : 'The feed or community the widget reads. Until you pick one, it shows Hot.';

const isFeed = (source: string) => WIDGET_FEEDS.some((feed) => feed.value === source);

/**
 * Personalisation of the glasses Dashboard widget. Every control saves the moment it changes (the widget
 * reads the stored values on its own timer), so there is nothing to confirm and no reload.
 */
export function WidgetSettings({
	savedSession,
	onSetupLogin,
	onSaved,
}: {
	/** The login saved in the app (empty when browsing logged out). */
	savedSession: string;
	onSetupLogin: () => void;
	onSaved: (message: string) => void;
}) {
	const [values, setValues] = useState<WidgetSettingsValues>(WIDGET_DEFAULTS);
	const [kind, setKind] = useState<'feed' | 'custom'>('feed');
	const [custom, setCustom] = useState('');
	const [loaded, setLoaded] = useState(false);
	const [chosen, setChosen] = useState(false);
	const hasLogin = Boolean(savedSession.trim());
	const sourceError = useRef('');

	useEffect(() => {
		void (async () => {
			// The widget follows the saved login on its own: make its copy (and the default source) match before reading.
			await syncWidgetAuth(savedSession);
			const rest = await loadWidgetSettings();
			setValues(rest);
			setChosen((await getStoredItem(WIDGET_KEYS.sourceChosen)) === '1');
			if (!isFeed(rest.source)) {
				setKind('custom');
				setCustom(rest.source);
			}
			setLoaded(true);
		})();
	}, [savedSession]);

	function change(patch: Partial<WidgetSettingsValues>) {
		if (patch.source !== undefined) setChosen(true);
		setValues((current) => ({ ...current, ...patch }));
		void saveWidgetSettings(patch).then(() => onSaved('Widget updated'));
	}

	function pickSource(value: string) {
		if (value === CUSTOM) {
			setKind('custom');
			return;
		}
		setKind('feed');
		change({ source: value });
	}

	function typeSource(text: string) {
		setCustom(text);
		const normalized = normalizeWidgetSource(text);
		if (normalized && !isFeed(normalized)) change({ source: normalized });
		else if (normalized) {
			setKind('feed');
			change({ source: normalized });
		}
	}

	function toggleDetail(detail: WidgetDetail) {
		const on = values.details.includes(detail);
		// Keep at least one detail so the line under the title never silently falls back to the default.
		if (on && values.details.length === 1) return;
		change({ details: WIDGET_DETAILS.filter((item) => (item === detail ? !on : values.details.includes(item))) });
	}

	const defaultHint = chosen ? 'The feed or community the widget reads.' : sourceChosenHint(hasLogin);
	const customNormalized = normalizeWidgetSource(custom);
	const customError = kind === 'custom' && custom.trim() && !customNormalized ? 'Use a name like AskReddit, r/AskReddit, or a multireddit like user/name/m/news.' : null;
	sourceError.current = customError ?? '';
	const needsLogin = sourceNeedsLogin(values.source);
	const selectValue = kind === 'custom' ? CUSTOM : values.source;
	const sourceKind = widgetSourceKind(values.source);
	const popular = values.source === 'popular';

	return (
		<div data-testid="widget-settings" className="flex flex-col gap-3">
			<SectionHeader title="Dashboard widget" />
			<Card padding="default" className="flex flex-col gap-4">
				<p className="text-normal-body text-text-dim">
					Add the Reddit Feed widget to your Dashboard in the Even app, then choose here what it shows. Changes save on their own.
				</p>
				<WidgetPreview settings={values} />
				<p className="text-detail text-text-dim" data-testid="widget-login-disclaimer">
					If you are logged in, your login is used so the widget can read private and personal feeds. It is sent securely to this app's server on each refresh and never stored there.
				</p>
			</Card>

			<Card>
				<SettingsGroup label="What it shows" className="overflow-visible">
					<Field stacked label="Posts from" hint={defaultHint}>
						<Select value={selectValue} onValueChange={pickSource} options={SOURCE_OPTIONS} className="w-full" />
					</Field>
					{kind === 'custom' && (
						<Field
							stacked
							label="Subreddit or multireddit"
							hint="Type a name like AskReddit, or paste a Reddit link. Multireddits look like user/name/m/news."
							error={customError}
						>
							<Input
								className="w-full"
								placeholder="r/AskReddit"
								autoCapitalize="none"
								autoCorrect="off"
								spellCheck={false}
								value={custom}
								onChange={(e: React.ChangeEvent<HTMLInputElement>) => typeSource(e.target.value)}
							/>
						</Field>
					)}
					{(needsLogin || sourceKind !== 'feed') && (
						<div className="bg-surface py-4 flex flex-col gap-3" data-testid="widget-login-note">
							<div className="flex items-center gap-2">
								{needsLogin && <Badge variant={hasLogin ? 'positive' : 'negative'}>{hasLogin ? 'Login ready' : 'Needs login'}</Badge>}
								<span className="text-detail text-text-dim">
									{needsLogin ? 'Reddit only shows this to logged-in users.' : 'Private communities only show up when you are logged in.'}
								</span>
							</div>
							{needsLogin && !hasLogin && (
								<>
									<p className="text-detail text-text-dim">Add your Reddit login first, and the widget will use it.</p>
									<Button variant="highlight" onClick={onSetupLogin}>
										Set up my login
									</Button>
								</>
							)}
						</div>
					)}
					<Field stacked label="Region" hint="Only used when the widget shows Popular (r/popular). Other feeds and subreddits ignore it.">
						<Select
							value={values.region}
							onValueChange={(region) => change({ region })}
							options={REGIONS.map((item) => ({ value: item.code, label: item.label }))}
							className="w-full"
							disabled={!loaded}
						/>
						{popular && values.region !== 'GLOBAL' && <span className="mt-2 block text-detail text-text-dim">The widget will show Popular for the selected region.</span>}
					</Field>
					<Field label="Hide adult posts" hint="Skips posts marked NSFW. Recommended for a screen others can see.">
						<Toggle checked={values.hideNsfw} onChange={(hideNsfw) => change({ hideNsfw })} />
					</Field>
				</SettingsGroup>
			</Card>

			<Card>
				<SettingsGroup label="How it looks" className="overflow-visible">
					<Field
						stacked
						label="Layout"
						hint="Detailed: the details line, then the title. Compact: titles only, so more fit. Titles wrap to a second line when there is room, and everything is spaced evenly over the full height."
					>
						<SegmentedControl
							size="small"
							className="w-full"
							options={STYLE_OPTIONS}
							value={values.style}
							onValueChange={(style) => change({ style: style as WidgetStyle })}
						/>
					</Field>
					<Field
						stacked
						label="Posts"
						hint={
							values.style === 'compact'
								? `Compact shows ${previewRowCount(values)} titles (2 more than this number, up to 6): titles wrap to two lines when ${COMPACT_WRAP_MAX} or fewer are shown, otherwise they stay on one line.`
								: `How many posts to show, from 1 to 4. Titles wrap to two lines with ${DETAILED_WRAP_MAX} posts or fewer.`
						}
					>
						<SegmentedControl
							size="small"
							className="w-full"
							options={POST_OPTIONS}
							value={String(values.posts)}
							onValueChange={(posts) => change({ posts: Number(posts) })}
						/>
					</Field>
					<Field
						stacked
						label="On each post"
						hint={values.style === 'compact' ? 'Only used by Detailed. At least one stays on.' : 'Pick what to show about every post. At least one stays on.'}
					>
						<div className="grid grid-cols-2 gap-2">
							{WIDGET_DETAILS.map((detail) => (
								<Tag
									key={detail}
									label={WIDGET_DETAIL_LABELS[detail]}
									selected={values.details.includes(detail)}
									className="w-full justify-center border border-border-light"
									onPress={() => toggleDetail(detail)}
								/>
							))}
						</div>
					</Field>
				</SettingsGroup>
			</Card>
		</div>
	);
}
