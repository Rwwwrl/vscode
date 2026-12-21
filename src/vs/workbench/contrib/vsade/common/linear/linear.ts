/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/** The Linear page that the Linear button of the title bar opens. */
export const LINEAR_URL_SETTING = 'vsade.linear.url';

export const OPEN_LINEAR_COMMAND_ID = 'vsade.linear.open';

/**
 * The query parameter that keeps a Linear page in the browser. Without it a page that loads in a
 * browser hands itself to a running Linear desktop app and shows only "Link opened in the Linear app".
 */
const NO_REDIRECT_PARAMETER = 'noRedirect';

/** `url` as the Linear button opens it: with `noRedirect=1`, so it stays in the integrated browser. */
export function toInBrowserUrl(url: string): string {
	const parsed = URL.parse(url);
	if (!parsed) {
		return url;
	}
	parsed.searchParams.set(NO_REDIRECT_PARAMETER, '1');
	return parsed.href;
}

/** Whether a browser tab at `url` shows exactly the page `target`, a trailing slash and `noRedirect` aside. */
export function isSamePage(url: string | undefined, target: string): boolean {
	return url !== undefined && toPageKey(url) === toPageKey(target);
}

function toPageKey(url: string): string {
	const parsed = URL.parse(url);
	if (!parsed) {
		return url;
	}
	parsed.searchParams.delete(NO_REDIRECT_PARAMETER);
	if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
		parsed.pathname = parsed.pathname.slice(0, -1);
	}
	return parsed.href;
}
