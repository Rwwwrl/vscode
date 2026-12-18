/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { matchesSomeScheme, Schemas } from '../../../../../base/common/network.js';

/** Whether a click on a web link asks where to open the link. */
export const LINK_MENU_ENABLED_SETTING = 'vsade.linkMenu.enabled';

/** How long after a click the opener service may take to ask for an opener, port forwarding included. */
const PENDING_CLICK_TIMEOUT = 2000;

/** The id that the integrated browser has as an external opener. Its constant is in desktop-only code. */
export const INTEGRATED_BROWSER_OPENER_ID = 'workbench.integratedBrowser';

/** Whether `href` is a link that a browser opens. */
export function isWebLink(href: string): boolean {
	return matchesSomeScheme(href, Schemas.http, Schemas.https);
}

type TerminalLinkMouseEvent = Pick<MouseEvent, 'type' | 'button' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>;

export interface ITerminalLinkClickContext {
	/** Whether the modifier that opens terminal links is held, as set by `editor.multiCursorModifier`. */
	readonly isLinkModifierDown: boolean;
	/** Whether text is selected, so that the click is the end of a drag over the link. */
	readonly hasSelection: boolean;
}

/**
 * What a click on a link in a terminal does: ask where to open it, open it in the default or in the
 * integrated browser, or `undefined` to leave the click to the terminal.
 */
export function getTerminalLinkClickAction(href: string, event: TerminalLinkMouseEvent, context: ITerminalLinkClickContext): 'menu' | 'default' | 'integrated' | undefined {
	// The link quick pick and the link hover activate links with events of other types
	if (!isWebLink(href) || event.type !== 'mouseup' || event.button !== 0) {
		return undefined;
	}
	if (context.isLinkModifierDown) {
		return event.shiftKey ? 'integrated' : 'default';
	}
	if (context.hasSelection || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) {
		return undefined;
	}
	return 'menu';
}

interface IPoint {
	readonly x: number;
	readonly y: number;
}

/**
 * Links clicked in webviews that have not reached the external openers yet. It tells a clicked link
 * from one that an extension opens by itself, such as a sign-in page.
 */
export class PendingLinkClicks {

	private readonly clicks = new Map<string, number>();

	note(href: string, now: number): void {
		for (const [pendingHref, time] of this.clicks) {
			if (now - time > PENDING_CLICK_TIMEOUT) {
				this.clicks.delete(pendingHref);
			}
		}
		this.clicks.set(href, now);
	}

	/** Whether `href` was clicked just now. Each click is reported once. */
	take(href: string, now: number): boolean {
		const time = this.clicks.get(href);
		this.clicks.delete(href);
		return time !== undefined && now - time <= PENDING_CLICK_TIMEOUT;
	}
}

/**
 * Converts a screen position to the client coordinates of a window. Screen positions do not scale
 * with the zoom of the window, client coordinates do. `windowContent` is the screen position of the
 * top left corner of the window's content.
 */
export function toClientPoint(screen: IPoint, windowContent: IPoint, zoomFactor: number): IPoint {
	return {
		x: (screen.x - windowContent.x) / zoomFactor,
		y: (screen.y - windowContent.y) / zoomFactor,
	};
}
