/**
 * Reddit API Rate Limiter
 * 
 * Automatically tracks rate limits from Reddit API headers and throttles
 * requests when approaching limits.
 * 
 * Reddit rate limits:
 * - oauth.reddit.com answers ~100 requests per 10 minutes (reported in x-ratelimit-* headers)
 * - Logged-out tokens may be limited more strictly (not measured)
 */

import { RateLimitState } from '../core/types';

export class RateLimiter {
  private state: RateLimitState = {
    used: 0,
    remaining: 60,
    resetSeconds: 60,
    lastUpdated: Date.now(),
  };

  private minRemaining: number;
  private safetyBufferMs: number;

  constructor(options: { minRemaining?: number; safetyBufferMs?: number } = {}) {
    this.minRemaining = options.minRemaining ?? 5;
    this.safetyBufferMs = options.safetyBufferMs ?? 1000;
  }

  /**
   * Update rate limit state from API response headers
   */
  updateFromHeaders(headers: Headers): void {
    const used = parseHeaderNumber(headers.get('x-ratelimit-used'));
    const remaining = parseHeaderNumber(headers.get('x-ratelimit-remaining'));
    const reset = parseHeaderNumber(headers.get('x-ratelimit-reset'));

    if (used !== null) {
      this.state.used = used;
    }
    if (remaining !== null) {
      this.state.remaining = remaining;
    }
    if (reset !== null) {
      this.state.resetSeconds = reset;
    }

    this.state.lastUpdated = Date.now();

    console.log(`[RateLimiter] Status: ${this.state.used} used, ${this.state.remaining} remaining, reset in ${this.state.resetSeconds}s`);
  }

  /**
   * Check if we should throttle before making a request
   */
  async throttle(): Promise<void> {
    if (this.state.remaining > this.minRemaining) {
      return;
    }

    // Calculate wait time with safety buffer
    const waitMs = (this.state.resetSeconds * 1000) + this.safetyBufferMs;

    console.log(`[RateLimiter] Throttling for ${waitMs}ms (${this.state.remaining} remaining)`);

    await new Promise(resolve => setTimeout(resolve, waitMs));

    // Reset state estimate after throttle
    this.state.remaining = 60;
    this.state.used = 0;
  }

  /**
   * Get current rate limit state
   */
  getState(): RateLimitState {
    return { ...this.state };
  }

  /**
   * Estimate if we can make a request without hitting the limit
   */
  canMakeRequest(): boolean {
    return this.state.remaining > this.minRemaining;
  }

  /**
   * Get estimated time until rate limit resets
   */
  getTimeUntilReset(): number {
    return this.state.resetSeconds * 1000;
  }
}

function parseHeaderNumber(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}
