// menus.ts - Native contextual menus (tap, then long press) per glasses view.
// Order: page-specific actions first, then the destinations, then Close last (the OS does
// not add a close row on device). A menu only changes on page rebuild, so every page
// rebuild carries the menu of the view it draws.

import { MenuContainerProperty, MenuItemProperty } from '@evenrealities/even_hub_sdk';
import { ENDPOINTS } from '../core/config';
import type { FeedEndpoint } from '../core/types';

export const MENU_ID = {
	refresh: 1,
	openComments: 2,
	backToPost: 3,
	backToFeed: 4,
	retry: 5,
	close: 99,
} as const;

/** Feed endpoint items use IDs 10+ in ENDPOINTS order. */
const ENDPOINT_MENU_BASE = 10;
const ENDPOINT_KEYS = Object.keys(ENDPOINTS) as FeedEndpoint[];

export function endpointForMenuItem(itemID: number): FeedEndpoint | null {
	if (itemID < ENDPOINT_MENU_BASE) return null;
	return ENDPOINT_KEYS[itemID - ENDPOINT_MENU_BASE] ?? null;
}

const item = (itemName: string, itemID: number) => new MenuItemProperty({ itemName, itemID });
const menu = (...items: MenuItemProperty[]) =>
	new MenuContainerProperty({ menuItems: [...items, item('Close', MENU_ID.close)] });

/** Feed: Refresh, then every feed (current one included), then Close (10 items max). */
export const feedMenu = () =>
	menu(
		item('Refresh', MENU_ID.refresh),
		...ENDPOINT_KEYS.map((key, index) => item(ENDPOINTS[key].name, ENDPOINT_MENU_BASE + index)),
	);

export const detailMenu = () => menu(item('Comments', MENU_ID.openComments), item('Back to feed', MENU_ID.backToFeed));

export const commentsMenu = () => menu(item('Back to post', MENU_ID.backToPost), item('Back to feed', MENU_ID.backToFeed));

/** Loading / rate-limit page: nothing to do but leave. Error page: retry first. */
export const statusMenu = (isError: boolean) => (isError ? menu(item('Retry', MENU_ID.retry)) : menu());
