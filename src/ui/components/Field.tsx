import type React from 'react';
import type { LoginExpiry } from '../../core/auth-helpers';

/** Mobile-friendly stacked field: label + optional hint above the input. */
export function Field({
	label,
	hint,
	error,
	status,
	stacked,
	children,
}: {
	label: string;
	hint?: string;
	error?: string | null;
	status?: LoginExpiry | null;
	/** Control goes under the label at full width (selects, segmented controls, inputs). Otherwise it sits beside it (toggles). */
	stacked?: boolean;
	children: React.ReactNode;
}) {
	return (
		<div className={stacked ? 'bg-surface py-4 flex flex-col gap-3' : 'bg-surface py-4 flex flex-row items-center justify-between gap-4'}>
			<div className="flex min-w-0 flex-1 flex-col gap-2">
				<span className="text-normal-title text-text">{label}</span>
				{hint && <span className="text-detail text-text-dim">{hint}</span>}
				{error && <span className="text-detail text-negative">{error}</span>}
				{!error && status && (
					<span className={status.tone === 'ok' ? 'text-detail text-text-dim' : 'text-detail text-negative'}>{status.text}</span>
				)}
			</div>
			{stacked ? <div className="w-full [&_input]:w-full">{children}</div> : children}
		</div>
	);
}
