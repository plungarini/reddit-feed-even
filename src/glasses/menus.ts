// menus.ts - Native contextual menus (tap, then long press) per glasses view.
// Order: page-specific actions first, then the destinations. No Close item: the OS adds its
// own Close row. A menu only changes on page rebuild, so every page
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
	new MenuContainerProperty({ menuItems: items });

/** Feed: Refresh, then every feed (current one included). */
export const feedMenu = () =>
	menu(
		item('Refresh', MENU_ID.refresh),
		...ENDPOINT_KEYS.map((key, index) => item(ENDPOINTS[key].name, ENDPOINT_MENU_BASE + index)),
	);

export const detailMenu = () => menu(item('Comments', MENU_ID.openComments), item('Back to feed', MENU_ID.backToFeed));

export const commentsMenu = () => menu(item('Back to post', MENU_ID.backToPost), item('Back to feed', MENU_ID.backToFeed));

/** Loading / rate-limit page has no items (omit the menu). Error page: retry first. */
export const statusMenu = (isError: boolean): MenuContainerProperty | undefined =>
	isError ? menu(item('Retry', MENU_ID.retry)) : undefined;
