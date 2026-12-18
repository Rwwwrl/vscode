/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { getWindow } from '../../../../../base/browser/dom.js';
import { StandardMouseEvent } from '../../../../../base/browser/mouseEvent.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { defaultExternalUriOpenerId, IOpenerService, OpenOptions } from '../../../../../platform/opener/common/opener.js';
import { getTerminalLinkClickAction, INTEGRATED_BROWSER_OPENER_ID, ITerminalLinkClickContext, LINK_MENU_ENABLED_SETTING } from '../../common/linkMenu/linkMenu.js';
import { showLinkMenu } from './linkMenu.js';

/**
 * Handles a click on a link in a terminal: a plain click on a web link shows the link menu, and a
 * click with the link modifier opens the default browser, or the integrated one with Shift. Returns
 * false when the click is left to the terminal.
 */
export function handleTerminalLinkClick(accessor: ServicesAccessor, event: MouseEvent, href: string, context: ITerminalLinkClickContext & { readonly isRemote: boolean }): boolean {
	const configurationService = accessor.get(IConfigurationService);
	if (!configurationService.getValue<boolean>(LINK_MENU_ENABLED_SETTING)) {
		return false;
	}
	const action = getTerminalLinkClickAction(href, event, context);
	if (!action) {
		return false;
	}

	// The same options as TerminalUrlLinkOpener
	const options: OpenOptions = {
		allowTunneling: context.isRemote && configurationService.getValue<boolean>('remote.forwardOnOpen'),
		openExternal: true,
	};
	if (action === 'menu') {
		showLinkMenu(accessor, href, new StandardMouseEvent(getWindow(event), event), options);
	} else {
		accessor.get(IOpenerService).open(href, { ...options, allowContributedOpeners: action === 'integrated' ? INTEGRATED_BROWSER_OPENER_ID : defaultExternalUriOpenerId });
	}
	return true;
}
