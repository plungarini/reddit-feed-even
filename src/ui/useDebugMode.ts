import { useEffect, useState } from 'react';
import { DEBUG_MODE_EVENT, loadDebugMode } from '../shared/debug-mode';

/** True in dev builds, or in any build once the user enabled debug logs in Settings. */
export function useDebugMode(): boolean {
	const [on, setOn] = useState(false);

	useEffect(() => {
		let alive = true;
		void loadDebugMode().then((value) => alive && setOn(value));
		const onChange = (e: Event) => setOn(Boolean((e as CustomEvent<boolean>).detail));
		globalThis.addEventListener(DEBUG_MODE_EVENT, onChange);
		return () => {
			alive = false;
			globalThis.removeEventListener(DEBUG_MODE_EVENT, onChange);
		};
	}, []);

	return import.meta.env.DEV || on;
}
