/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IDisposable, toDisposable } from '../../../base/common/lifecycle.js';

/** The handlers of clicks on the icons of view containers, by the id of the view container. */
const handlers = new Map<string, () => boolean>();

/**
 * Lets `handler` take over a click on the icon of a view container, such as in the activity bar. It returns whether it
 * did; else the click shows or hides the view container as usual.
 */
export function registerVsadeViewContainerClickHandler(viewContainerId: string, handler: () => boolean): IDisposable {
	handlers.set(viewContainerId, handler);
	return toDisposable(() => {
		if (handlers.get(viewContainerId) === handler) {
			handlers.delete(viewContainerId);
		}
	});
}

/** Runs the handler registered for the view container, if any, and tells whether it took over the click on the icon. */
export function handleVsadeViewContainerClick(viewContainerId: string): boolean {
	return handlers.get(viewContainerId)?.() ?? false;
}
