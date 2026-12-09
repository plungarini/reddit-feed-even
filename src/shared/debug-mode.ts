import { getStoredItem, setStoredItem } from './storage';

const KEY = 'reddit-feed-debug';
export const DEBUG_MODE_EVENT = 'app:debug-mode';

/** Whether the user switched on the Logs tab in Settings. */
export async function loadDebugMode(): Promise<boolean> {
	return (await getStoredItem(KEY)) === '1';
}

export async function saveDebugMode(on: boolean): Promise<void> {
	await setStoredItem(KEY, on ? '1' : '');
	globalThis.dispatchEvent(new CustomEvent<boolean>(DEBUG_MODE_EVENT, { detail: on }));
}
