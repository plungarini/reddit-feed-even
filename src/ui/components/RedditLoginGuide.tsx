import { Badge, Button, Card } from 'even-toolkit/web';
import { useState } from 'react';

type Browser = 'chrome' | 'firefox' | 'safari';

const BROWSERS: Array<{ id: Browser; label: string }> = [
	{ id: 'chrome', label: 'Chrome / Edge' },
	{ id: 'firefox', label: 'Firefox' },
	{ id: 'safari', label: 'Safari' },
];

interface Step {
	title: string;
	body: string;
}

function stepsFor(browser: Browser): Step[] {
	const openTools: Record<Browser, string> = {
		chrome: 'Press F12 (on a Mac: Option + Command + I). Then click the "Application" tab. If you do not see it, click the » arrows at the end of the tab row.',
		firefox: 'Press F12 (on a Mac: Option + Command + I). Then click the "Storage" tab.',
		safari:
			'First, once: Safari menu > Settings > Advanced > tick "Show features for web developers". Then press Option + Command + I and click the "Storage" tab.',
	};
	const openCookies: Record<Browser, string> = {
		chrome: 'In the left sidebar, open "Cookies" and click "https://www.reddit.com".',
		firefox: 'In the left sidebar, open "Cookies" and click "https://www.reddit.com".',
		safari: 'In the left sidebar, open "Cookies" and choose "www.reddit.com".',
	};

	return [
		{
			title: 'Sign in to Reddit on a computer',
			body: 'Open reddit.com and log in with the account you want your feed to come from. It is much easier on a computer than on a phone.',
		},
		{ title: 'Open the browser developer tools', body: openTools[browser] },
		{ title: 'Open the cookies list', body: openCookies[browser] },
		{
			title: 'Copy token_v2',
			body: 'Find the row named token_v2. Double-click its Value, select all (Ctrl/Cmd + A) and copy. It is a very long text that starts with "eyJ".',
		},
		{
			title: 'Copy reddit_session',
			body: 'Do the same for the row named reddit_session. Copy only its Value, not the name.',
		},
		{
			title: 'Send both to your phone and paste them below',
			body: 'Use a notes app, AirDrop or a password manager to move the two values to your phone. Paste each one in its box below, then press Save.',
		},
	];
}

/** Step-by-step instructions for getting the two Reddit cookies. */
export function RedditLoginGuide() {
	const [browser, setBrowser] = useState<Browser>('chrome');
	const steps = stepsFor(browser);

	return (
		<div className="flex flex-col gap-4" data-testid="login-guide">
			<div className="flex flex-col gap-2">
				<p className="text-detail uppercase tracking-wide text-text-dim">Which browser are you using?</p>
				<div className="flex flex-wrap gap-2">
					{BROWSERS.map((b) => (
						<Button
							key={b.id}
							variant={browser === b.id ? 'highlight' : 'default'}
							className={browser === b.id ? '' : 'border border-border-light'}
							onClick={() => setBrowser(b.id)}
							aria-pressed={browser === b.id}
						>
							{b.label}
						</Button>
					))}
				</div>
			</div>

			<ol className="flex flex-col gap-3">
				{steps.map((step, index) => (
					<li key={step.title} className="flex gap-3">
						<Badge variant="accent" className="h-7 w-7 shrink-0 justify-center">
							{index + 1}
						</Badge>
						<div className="flex flex-col gap-1">
							<p className="text-normal-title text-text">{step.title}</p>
							<p className="text-normal-body text-text-dim">{step.body}</p>
						</div>
					</li>
				))}
			</ol>

			<Card padding="default" className="bg-negative-alpha flex flex-col gap-1">
				<p className="text-normal-title text-text">Treat these like a password</p>
				<p className="text-detail text-text-dim">
					Anyone with these two values can use your Reddit account. Never share them or post screenshots of them. They
					stay on this device and are sent only to this app's Reddit proxy to load your feed. If the feed stops loading
					some day, your login expired: repeat the steps above.
				</p>
			</Card>
		</div>
	);
}
