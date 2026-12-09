/**
 * Reddit Authentication Manager
 *
 * Holds the user's pasted reddit_session; TokenManager turns it into bearer tokens.
 */

import { AuthConfig } from '../core/types';

export class AuthManager {
	private config: AuthConfig;
	private isInitialized: boolean = false;

	constructor(config: AuthConfig) {
		this.config = config;
	}

	/**
	 * Initialize authentication.
	 * For feed reading, we just need to have the tokens.
	 */
	async initialize(): Promise<void> {
		if (this.isInitialized) {
			return;
		}

		console.log('[AuthManager] Session present:', !!this.config.session);

		this.isInitialized = true;
	}

	/**
	 * True when the user saved a reddit_session (a personal login)
	 */
	isAuthenticated(): boolean {
		return !!this.config.session;
	}

	/**
	 * Update auth configuration
	 */
	updateConfig(config: Partial<AuthConfig>): void {
		this.config = { ...this.config, ...config };
		this.isInitialized = false;
	}

	/**
	 * Get auth configuration
	 */
	getConfig(): AuthConfig {
		return { ...this.config };
	}
}
