import { HINT_BLANKS, HINT_W, MESSAGE_VIEWS, TITLE_BLANKS, TITLE_CONTAINER, type MessageView } from './widget-logo';
import { CONTAINER_NAMES, g2TextPx, type ViewContent } from './widget-preview';

/**
 * The widget's message screens, shown instead of posts when there is nothing to list: the app logo, a centred title (what
 * happened) and a dimmer hint line (what to do). Used by the server (widget-core.ts) and by the Settings preview, so both
 * draw the same text. Every title fits the card (336 px) and every hint its 272 px container on one line.
 */

export type MessageId = 'login' | 'notFound' | 'noAccess' | 'loginFailed' | 'loginExpired' | 'nsfwHidden' | 'empty' | 'unavailable';

export interface Message {
	title: string;
	hint: string;
}

export const WIDGET_MESSAGES: Record<MessageId, Message> = {
	/** A feed that needs a login (new, saved, multireddits), or a private community, without a login. */
	login: { title: 'Log in to see this feed', hint: 'Open Reddit Feed settings' },
	/** Reddit answered 404. */
	notFound: { title: 'Feed not found', hint: 'Check the source in Settings' },
	/** Reddit answered 401 or 403 to a logged-in user. */
	noAccess: { title: 'No access to this feed', hint: 'Try another source in Settings' },
	/** The login could not be used to get a token. */
	loginFailed: { title: "Couldn't log you in", hint: 'Sign in again in Settings' },
	/** The login worked before but Reddit does not know the user any more. */
	loginExpired: { title: 'Your login has expired', hint: 'Sign in again in Settings' },
	/** Every post of the feed is NSFW and the filter is on. */
	nsfwHidden: { title: 'Only NSFW posts here', hint: 'Show NSFW in Settings' },
	/** A feed with no posts at all. */
	empty: { title: 'No posts here yet', hint: 'Check back a bit later' },
	/** Reddit is down, rate limiting, or no token could be had, and no earlier copy exists. */
	unavailable: { title: "Couldn't load posts", hint: 'Try again in a few minutes' },
};

/** What the widget shows before its first answer (manifest defaultData: at most 32 bytes per field). */
export const LOADING_TEXT = 'Loading...';

const space = (n: number) => ' '.repeat(Math.max(0, n));
const blankLines = (n: number) => ' \n'.repeat(n);

/** `text` padded with leading spaces (5 px each, exact advance of the device font) so it is centred in a box `boxPx` wide. */
export const centred = (text: string, boxPx: number) => space(Math.round((boxPx - g2TextPx(text)) / 2 / g2TextPx(' '))) + text;

export interface MessageViewText {
	/** The seven text containers in layout order. */
	containers: string[];
	/** The hint container. */
	hint: string;
}

/** One view of a message: the title in post3 after five blank lines, the hint in the hint container after two. */
export function messageViewText(message: Message, view: MessageView): MessageViewText {
	const containers = CONTAINER_NAMES.map((_, i) => (i === TITLE_CONTAINER ? blankLines(TITLE_BLANKS) + centred(message.title, MESSAGE_VIEWS[view].w) : ''));
	return { containers, hint: blankLines(HINT_BLANKS) + centred(message.hint, HINT_W) };
}

/** The loading placeholder: one centred line in the hint container (no blank lines, so it fits 32 bytes). */
export function loadingViewText(): MessageViewText {
	return { containers: CONTAINER_NAMES.map(() => ''), hint: centred(LOADING_TEXT, HINT_W) };
}

/** What the Settings preview can show besides posts. */
export type PreviewScreen = MessageId | 'loading';

/** Both views of a message screen (or the loading placeholder) in the preview's model. The loading placeholder has no logo. */
export function messagePreview(screen: PreviewScreen): Record<MessageView, ViewContent> {
	const one = (view: MessageView): ViewContent => {
		if (screen === 'loading') return { ...loadingViewText(), logo: false };
		return { ...messageViewText(WIDGET_MESSAGES[screen], view), logo: true };
	};
	return { card: one('card'), expanded: one('expanded') };
}
