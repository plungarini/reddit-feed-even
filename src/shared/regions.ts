/**
 * Regions for Reddit's r/popular listing (the `geo_filter` query parameter).
 *
 * Verified on 2026-12-09 against https://oauth.reddit.com/r/popular/hot with a logged-out token:
 * only the codes below return a different list than GLOBAL. US returns exactly the GLOBAL list,
 * and BR and NL are not recognised (Reddit ignores them and falls back to the caller's own region),
 * so they are left out. Re-run that check before adding a code.
 *
 * `geo_filter` only affects /r/popular; /r/all, Hot, Best and subreddits ignore it.
 */

export const DEFAULT_REGION = 'GLOBAL';

export interface RegionOption {
	code: string;
	label: string;
}

export const REGIONS: readonly RegionOption[] = [
	{ code: 'GLOBAL', label: 'Global (worldwide)' },
	{ code: 'AU', label: 'Australia (AU)' },
	{ code: 'CA', label: 'Canada (CA)' },
	{ code: 'FR', label: 'France (FR)' },
	{ code: 'DE', label: 'Germany (DE)' },
	{ code: 'IN', label: 'India (IN)' },
	{ code: 'IT', label: 'Italy (IT)' },
	{ code: 'JP', label: 'Japan (JP)' },
	{ code: 'MX', label: 'Mexico (MX)' },
	{ code: 'PL', label: 'Poland (PL)' },
	{ code: 'ES', label: 'Spain (ES)' },
	{ code: 'SE', label: 'Sweden (SE)' },
	{ code: 'GB', label: 'United Kingdom (GB)' },
];

/** Returns a supported region code, or GLOBAL for anything else (including empty or lower-case input fixed up). */
export function normalizeRegion(input: string | null | undefined): string {
	const code = (input ?? '').trim().toUpperCase();
	return REGIONS.some((region) => region.code === code) ? code : DEFAULT_REGION;
}

/** True for the listing paths of /r/popular (any sort), such as "/r/popular", "/r/popular.json" or "/r/popular/top". */
export function isPopularListing(path: string): boolean {
	return /^\/r\/popular(\.json)?(\/(hot|new|top|rising|controversial|best))?(\.json)?\/?$/i.test(path);
}

/** The `geo_filter` value to send for this path, or undefined when none should be sent. */
export function geoFilterFor(path: string, region: string | null | undefined): string | undefined {
	return isPopularListing(path) ? normalizeRegion(region) : undefined;
}
