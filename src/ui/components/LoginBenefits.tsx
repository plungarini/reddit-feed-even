/** Why a personal Reddit login beats browsing logged out. */
export function LoginBenefits() {
	return (
		<ul className="flex flex-col gap-2 text-normal-body text-text-dim">
			<li>
				<span className="text-text">Reliable:</span> unlocks New, which Reddit hides from logged-out visitors, and avoids "too many requests".
			</li>
			<li>
				<span className="text-text">Personal:</span> the Best feed shows your own subscriptions and Reddit
				personalization.
			</li>
			<li>
				<span className="text-text">Yours:</span> it is your account's real feed, not a generic one.
			</li>
		</ul>
	);
}
