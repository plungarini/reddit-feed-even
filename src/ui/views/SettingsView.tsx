import { Badge, Button, Card, Input, SectionHeader, Select, SettingsGroup, Toast, Toggle } from 'even-toolkit/web';
import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { clearExpiredEntries, clearPreviewCache, PREVIEW_CACHE_CONFIG, setPreviewCacheTtl } from '../../api/preview-cache';
import {
	checkSession,
	describeLoginExpiry,
	hasCustomAuth,
	normalizeCookieValue,
	type LoginExpiry,
} from '../../core/auth-helpers';
import { ENDPOINTS } from '../../core/config';
import { clearConfig, loadApiConfig, loadAuth, loadCacheConfig, loadFeedConfig, saveSettings } from '../../core/config-manager';
import { loadDebugMode, saveDebugMode } from '../../shared/debug-mode';
import { loadWidgetSource, normalizeWidgetSource, saveWidgetSource } from '../../shared/widget-source';
import { clamp } from '../../shared/utils';
import { LoginBenefits } from '../components/LoginBenefits';
import { RedditLoginGuide } from '../components/RedditLoginGuide';

const ENV_PROXY_URL = (globalThis as any)?.__REDDIT_CLIENT_ENV__?.REDDIT_PROXY_URL;

/** Mobile-friendly stacked field: label + optional hint above the input. */
function Field({
	label,
	hint,
	error,
	status,
	children,
}: {
	label: string;
	hint?: string;
	error?: string | null;
	status?: LoginExpiry | null;
	children: React.ReactNode;
}) {
	return (
		<div className="bg-surface py-4 flex flex-row flex-wrap justify-between gap-2">
			<div className="flex flex-col gap-2">
				<span className="text-normal-title text-text">{label}</span>
				{hint && <span className="text-detail text-text-dim">{hint}</span>}
				{error && <span className="text-detail text-negative">{error}</span>}
				{!error && status && (
					<span className={status.tone === 'ok' ? 'text-detail text-text-dim' : 'text-detail text-negative'}>{status.text}</span>
				)}
			</div>
			{children}
		</div>
	);
}

function clearAll() {
	if (confirm('Reset all settings and auth data?')) {
		void (async () => {
			await clearConfig();
			await clearPreviewCache();
			globalThis.location.reload();
		})();
	}
}

export function SettingsView() {
	const [session, setSession] = useState('');
	const [proxyUrl, setProxyUrl] = useState(ENV_PROXY_URL || '');
	const [feed, setFeed] = useState('hot');
	const [cacheMins, setCacheMins] = useState('5');

	// Cache constraints
	const MIN_CACHE_MINUTES = Math.max(1, Math.floor(PREVIEW_CACHE_CONFIG.MIN_TTL_MS / 60000));
	const MAX_CACHE_MINUTES = Math.floor(PREVIEW_CACHE_CONFIG.MAX_TTL_MS / 60000);

	const [showMediaOnly, setShowMediaOnly] = useState(false);
	const [toast, setToast] = useState('');
	const [userAgent, setUserAgent] = useState('reddit-feed-even/1.0');
	const [savedCustom, setSavedCustom] = useState(false);
	const [guideOpen, setGuideOpen] = useState(false);
	const [debugLogs, setDebugLogs] = useState(false);
	const [widgetSource, setWidgetSource] = useState('');
	const loginRef = useRef<HTMLDivElement>(null);
	const location = useLocation();

	// Coming from the Home prompt: open the guide and bring the login section into view.
	useEffect(() => {
		if ((location.state as { focus?: string } | null)?.focus !== 'login') return;
		setGuideOpen(true);
		loginRef.current?.scrollIntoView({ block: 'start' });
	}, [location.state]);

	useEffect(() => {
		void loadDebugMode().then(setDebugLogs);
		void loadWidgetSource().then(setWidgetSource);
	}, []);

	useEffect(() => {
		void (async () => {
			try {
				// Use config manager to load settings
				const [auth, apiConfig, feedConfig, cacheConfig] = await Promise.all([
					loadAuth(),
					loadApiConfig(),
					loadFeedConfig(),
					loadCacheConfig(),
				]);

				setSavedCustom(hasCustomAuth(auth));
				if (auth.session) setSession(auth.session);
				if (auth.userAgent) setUserAgent(auth.userAgent);

				// Load proxy URL from api.baseUrl (or fallback to env)
				if (apiConfig.baseUrl) setProxyUrl(apiConfig.baseUrl);
				else if (ENV_PROXY_URL) setProxyUrl(ENV_PROXY_URL);

				if (feedConfig.endpoint) setFeed(feedConfig.endpoint);
				if (feedConfig.showMediaOnly !== undefined) setShowMediaOnly(feedConfig.showMediaOnly);

				if (cacheConfig.durationMs) {
					const mins = Math.floor(cacheConfig.durationMs / 60000);
					setCacheMins(String(clamp(mins, MIN_CACHE_MINUTES, MAX_CACHE_MINUTES)));
				}
			} catch (e) {
				console.warn('[Settings] Failed to load:', e);
			}
		})();
	}, []);

	const sessionClean = normalizeCookieValue(session, 'reddit_session');
	const sessionFormat = checkSession(sessionClean);
	// What the date inside the pasted value says, so an old or expired value is obvious before saving.
	const sessionExpiry = sessionFormat.ok ? describeLoginExpiry(sessionClean) : null;
	const sessionCheck = sessionExpiry?.tone === 'error' ? { ok: false as const, message: sessionExpiry.text } : sessionFormat;
	const loginTouched = Boolean(session.trim());

	async function handleSaveSettings() {
		const trimmedProxy = proxyUrl.trim();
		const finalProxyUrl = trimmedProxy || ENV_PROXY_URL || 'https://reddit-feed-even.plungarini.workers.dev';

		if (loginTouched && !sessionCheck.ok) {
			setToast('Fix the Reddit login first, or clear it to browse logged out.');
			return;
		}

		const auth = {
			type: 'cookie' as const,
			session: sessionClean,
			userAgent: userAgent.trim() || 'reddit-feed-even/1.0',
		};

		const cacheDurationMs = clamp(Number.parseInt(cacheMins, 10) || 5, MIN_CACHE_MINUTES, MAX_CACHE_MINUTES) * 60 * 1000;

		const feedConfig = {
			endpoint: feed as any,
			limit: 25,
			showMediaOnly,
		};

		// The widget reads its source from the saved settings; an unusable entry falls back to "hot" on the server.
		if (widgetSource.trim() && !normalizeWidgetSource(widgetSource)) {
			setToast('Widget source should be a feed like "hot" or a subreddit like "r/AskReddit".');
			return;
		}
		await saveWidgetSource(normalizeWidgetSource(widgetSource));

		// Sync link preview cache TTL with feed cache duration
		await setPreviewCacheTtl(cacheDurationMs);

		// Save via config manager
		await saveSettings({
			auth,
			feed: feedConfig,
			cacheDurationMs,
			apiBaseUrl: finalProxyUrl,
		});

		setToast('Saved! Reloading…');
		setTimeout(() => globalThis.location.reload(), 800);
	}

	return (
		<div className="flex flex-col gap-6 p-4 pb-10">
			<div ref={loginRef} data-testid="login-section">
				<SectionHeader title="Your Reddit login" />
				<Card padding="default" className="flex flex-col gap-4">
					<div className="flex items-center justify-between gap-3">
						<p className="text-normal-title text-text">
							{savedCustom ? 'Using your own login' : 'Browsing logged out'}
						</p>
						<Badge variant={savedCustom ? 'positive' : 'neutral'}>{savedCustom ? 'Logged in' : 'Logged out'}</Badge>
					</div>
					{!savedCustom && (
						<>
							<p className="text-normal-body text-text-dim">
								Without a login the app can read most public feeds, but not New, and Reddit limits logged-out requests more
								strictly. Adding your own login fixes that:
							</p>
							<LoginBenefits />
						</>
					)}
					<Button
						variant={guideOpen ? 'default' : 'highlight'}
						className={guideOpen ? 'border border-border-light' : ''}
						onClick={() => setGuideOpen((open) => !open)}
					>
						{guideOpen ? 'Hide the guide' : 'Show me how, step by step'}
					</Button>
					{guideOpen && <RedditLoginGuide />}
				</Card>
				<Card>
					<SettingsGroup label="Paste your login">
						<Field
							label="reddit_session"
							hint="The reddit_session cookie. The app uses it to get its own short-lived access tokens."
							error={loginTouched && !sessionCheck.ok ? sessionCheck.message : null}
							status={sessionExpiry}
						>
							<Input
								type="password"
								placeholder="Paste session…"
								value={session}
								onChange={(e) => setSession(e.target.value)}
							/>
						</Field>
					</SettingsGroup>
				</Card>
			</div>

			<div>
				<SectionHeader title="App" />
				<Card>
					<SettingsGroup label="Feed preferences">
						<Field label="Default feed sort">
							<Select
								value={feed}
								onValueChange={setFeed}
								options={[
									...Object.entries(ENDPOINTS).map(([key, value]) => ({
										value: key,
										label: `${value.name} - ${value.description}`,
									})),
								]}
							/>
						</Field>
						<Field
							label="Cache duration (minutes)"
							hint={`Posts and link previews are cached for this duration. Min: ${MIN_CACHE_MINUTES}m, Max: ${MAX_CACHE_MINUTES}m (${Math.floor(MAX_CACHE_MINUTES / 60)}h).`}
						>
							<Input
								type="number"
								min={MIN_CACHE_MINUTES}
								max={MAX_CACHE_MINUTES}
								placeholder="5"
								value={cacheMins}
								onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
									const value = e.target.value;
									// Allow empty or valid numbers within range
									if (value === '' || (/^\d+$/.test(value) && parseInt(value, 10) >= MIN_CACHE_MINUTES && parseInt(value, 10) <= MAX_CACHE_MINUTES)) {
										setCacheMins(value);
									}
								}}
							/>
						</Field>
						<Field label="Show posts with media-only" hint="Show posts that have media, even without body text.">
							<Toggle checked={showMediaOnly} onChange={setShowMediaOnly} />
						</Field>
					</SettingsGroup>
				</Card>
			</div>

			<div>
				<SectionHeader title="Dashboard widget" />
				<Card>
					<SettingsGroup label="Glasses Dashboard">
						<Field
							label="Widget shows"
							hint='Add the Reddit Feed widget to your Dashboard in the Even app. Type a feed (hot, best, top, rising, controversial, popular, all) or a subreddit like r/AskReddit. Leave empty for hot. It shows the top post and the next three.'
						>
							<Input placeholder="hot" value={widgetSource} onChange={(e) => setWidgetSource(e.target.value)} />
						</Field>
					</SettingsGroup>
				</Card>

				<SectionHeader title="Advanced" />
				<Card>
					<SettingsGroup label="Expert settings">
						<Field label="Worker URL" hint="The server that gets your access token and builds link previews. Leave the default unless you run your own. A custom address may be blocked in the store build, which only lists the default server.">
							<Input
								type="url"
								placeholder="https://reddit-feed-even.plungarini.workers.dev"
								value={proxyUrl}
								onChange={(e) => setProxyUrl(e.target.value)}
							/>
						</Field>
						<Field label="Debug logs" hint="Adds a Logs tab with the app's activity, for troubleshooting. Your Reddit login is never written to it.">
							<Toggle
								checked={debugLogs}
								onChange={(on: boolean) => {
									setDebugLogs(on);
									void saveDebugMode(on);
								}}
							/>
						</Field>
						<Field label="User Agent" hint="User agent for Reddit API calls.">
							<Input
								type="text"
								placeholder="reddit-feed-even/1.0"
								value={userAgent}
								onChange={(e) => setUserAgent(e.target.value)}
							/>
						</Field>
					</SettingsGroup>
				</Card>
			</div>

			{/* Primary save CTA */}
			<Button variant="highlight" onClick={handleSaveSettings} className="w-full h-14 text-[17px]">
				Save Settings
			</Button>

			{/* Danger zone */}
			<section>
				<SectionHeader title="Danger Zone" />
				<div className="flex gap-3">
					<Button
						variant="default"
						onClick={() => {
							void (async () => {
								await clearPreviewCache();
								await clearExpiredEntries();
								setToast('Caches cleared');
								setTimeout(() => globalThis.location.reload(), 500);
							})();
						}}
						className="flex-1"
					>
						Clear Cache
					</Button>
					<Button variant="danger" onClick={clearAll} className="flex-1">
						Reset All
					</Button>
				</div>
			</section>

			{toast && (
				<div className="fixed bottom-24 left-4 right-4 z-50">
					<Toast message={toast} />
				</div>
			)}
		</div>
	);
}
