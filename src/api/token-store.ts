import { getStoredItem, removeStoredItem, setStoredItem } from '../shared/storage';
import type { TokenStore } from './token-manager';

const TOKEN_KEY = 'reddit-feed-oauth-token';

/** Keeps the refreshed token in the bridge storage so a restart does not need a new refresh. */
export const bridgeTokenStore: TokenStore = {
	read: () => getStoredItem(TOKEN_KEY),
	write: async (value) => {
		await setStoredItem(TOKEN_KEY, value);
	},
	clear: async () => {
		await removeStoredItem(TOKEN_KEY);
	},
};
