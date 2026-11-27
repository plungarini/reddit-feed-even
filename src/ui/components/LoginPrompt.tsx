import { Button, Card } from 'even-toolkit/web';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LoginBenefits } from './LoginBenefits';

const DISMISS_KEY = 'reddit-feed.loginPrompt.dismissed';

function readDismissed(): boolean {
	try {
		return globalThis.localStorage?.getItem(DISMISS_KEY) === '1';
	} catch {
		return false;
	}
}

function writeDismissed(): void {
	try {
		globalThis.localStorage?.setItem(DISMISS_KEY, '1');
	} catch {
		// Storage can be unavailable (private mode, wiped webview); the prompt simply returns next time.
	}
}

/**
 * Shown on Home while the app runs on the shared connection. Turns into a stronger,
 * non-dismissible notice when Reddit is rate limiting that shared connection.
 */
export function LoginPrompt({ customAuth, rateLimited }: { customAuth: boolean; rateLimited: boolean }) {
	const navigate = useNavigate();
	const [dismissed, setDismissed] = useState(readDismissed);

	if (customAuth) return null;
	if (dismissed && !rateLimited) return null;

	const goToSetup = () => navigate('/settings', { state: { focus: 'login' } });

	return (
		<div className="px-4 pt-4" data-testid="login-prompt">
			<Card padding="default" className={`flex flex-col gap-3 ${rateLimited ? 'bg-negative-alpha' : ''}`}>
				<div className="flex flex-col gap-1">
					<p className="text-detail uppercase tracking-wide text-text-dim">
						{rateLimited ? 'Reddit is limiting the shared connection' : 'Make it yours'}
					</p>
					<p className="text-normal-title text-text">
						{rateLimited ? 'Add your own Reddit login to keep reading' : 'Connect your own Reddit account'}
					</p>
				</div>
				{rateLimited ? (
					<p className="text-normal-body text-text-dim">
						Everyone without a personal login shares one connection, and Reddit slows it down when it gets busy. Your
						own login is not shared, so it is far more reliable.
					</p>
				) : (
					<LoginBenefits />
				)}
				<div className="flex gap-3">
					<Button variant="highlight" onClick={goToSetup} className="flex-1">
						Set up my login
					</Button>
					{!rateLimited && (
						<Button
							variant="default"
							onClick={() => {
								writeDismissed();
								setDismissed(true);
							}}
						>
							Not now
						</Button>
					)}
				</div>
			</Card>
		</div>
	);
}
