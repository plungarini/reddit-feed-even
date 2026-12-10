# Reddit Feed

> Reddit. Now literally in front of you.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/plungarini/reddit-feed-even)

A full-featured Reddit client for the [Even Realities Glasses](https://www.evenrealities.com) smart glasses. Browse your favourite feeds, read posts and comments, and switch endpoints — all hands-free on a heads-up display.

## What it does

Reddit Feed brings the front page of the internet to your G2 glasses. It fetches live Reddit posts straight from Reddit's API (a small Cloudflare Worker only renews the login token), renders them in crisp 4-bit greyscale containers, and lets you navigate entirely with the glasses' touch gestures. A companion mobile UI (React) runs in the WebView for settings, login setup, and a rich post preview.

## Key Features

- **Multiple Feeds** – Hot, New, Rising, Top, Controversial, Popular, All, and Best (personalized with auth)
- **Paginated Browsing** – 4 posts per page; smooth highlight navigation with automatic prefetching
- **Post Detail View** – Read full titles, self-text, and live link previews fetched in the background
- **Comments** – Top-level comment threads with pagination and score-sorted ordering
- **Logged in or logged out** – Works without a login on public feeds; an optional login (the `reddit_session` cookie) unlocks New and your personal Best feed
- **Smart Rate-Limiting** – Retry countdowns and request throttling to stay within Reddit API limits
- **In-Memory Caching** – Configurable TTL cache for posts and link previews to reduce API churn
- **Double-Scroll Gestures** – Scroll twice within 2 s at page boundaries to advance/load more content
- **Companion Mobile UI** – React + Tailwind settings panel for your login, feed preferences, worker URL, and debug logs

## How it works / User flow

1. **Launch** → The app shows a loading animation while it fetches the default feed.
2. **Feed** → Scroll down/up to highlight one of four posts. Double-scroll at the bottom to load the next page.
3. **Detail** → Single-tap a highlighted post to open its full text and link preview. Scroll to read long content.
4. **Comments** → Single-tap again in detail to load top comments. Double-scroll paginates through comment pages.
5. **Menu** → Tap, then long press opens the native menu: Refresh, the feeds (Best, Hot, New, Rising, Top, Controversial, Popular, All). Detail and Comments menus offer Comments / Back to post / Back to feed. The OS adds its own Close row.
6. **Back / Exit** → Double-tap goes back from Detail and Comments; double-tap on the feed exits the app.

### Your own Reddit login

Without a login the app reads Reddit with a logged-out token, which covers hot, best, top, rising, controversial, r/popular and r/all but not **New** (Reddit refuses that to logged-out users). Settings > *Your Reddit login* has a step-by-step guide (Chrome/Edge, Firefox, Safari) for copying your `reddit_session` cookie. A personal login unlocks New and your personalised Best feed.

### Worker

The app calls `oauth.reddit.com` straight from the phone. The Cloudflare worker only (1) mints tokens for it, `POST /api/token`: logged-in when an `X-Reddit-Session` header is sent, logged-out otherwise; (2) builds link previews, `/api/preview`; and (3) answers health checks. `GET /api/health/upstream` mints a logged-out token, reads one listing with it, and reports `ok`, `blocked`, `rate_limited` or `error` (HTTP 503 when Reddit is not answering).

## Tech Stack

| Layer           | Technology                                             |
| --------------- | ------------------------------------------------------ |
| Glasses runtime | TypeScript + Even Hub SDK `^0.0.9`                     |
| Build tool      | Vite `^8.0.3`                                          |
| Companion UI    | React `^19.2.4`, Tailwind CSS `^4.2.2`, `even-toolkit` |
| Backend proxy   | Hono + Cloudflare Workers (`wrangler`)                 |
| Packaging       | `evenhub-cli` `0.2.0`                                |

## Getting Started

```bash
# Install dependencies
npm install

# Start dev server + QR code + local worker
npm run dev

# Test in the browser simulator
npm run emulator

# Build for production
npm run build

# Package as .ehpk for distribution
npm run pack
```

### Auth setup (optional)

1. Log in to [reddit.com](https://www.reddit.com) in a browser.
2. Open DevTools → **Application** → **Cookies**.
3. Copy the `reddit_session` value.
4. Open the app's **Settings** tab in the WebView and paste the values.

## Why it exists

Smart glasses are perfect for glanceable, hands-free content consumption. Reddit Feed lets you stay up to date with news, discussions, and memes while commuting, walking, or doing anything else — no phone required. It turns the G2 into a wearable Reddit reader with a UI crafted specifically for the 576 × 288 pixel, 4-bit greyscale display.

---

MIT License | Built by [Pietro Lungarini](https://github.com/plungarini) for the Even Realities Glasses
