/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { StandardMouseEvent } from '../../../../../base/browser/mouseEvent.js';
import { IAnchor } from '../../../../../base/browser/ui/contextview/contextview.js';
import { Separator, toAction } from '../../../../../base/common/actions.js';
import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { localize } from '../../../../../nls.js';
import { IClipboardService } from '../../../../../platform/clipboard/common/clipboardService.js';
import { IContextMenuService } from '../../../../../platform/contextview/browser/contextView.js';
import { ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { IOpenerService, OpenOptions } from '../../../../../platform/opener/common/opener.js';
import { IExternalUriOpenerService } from '../../../externalUriOpener/common/externalUriOpenerService.js';

/**
 * Shows a menu with the ways to open a web link. `options` are those of the open call that the menu
 * stands in for, so that for example trusted domains are checked the same way. Returns false without
 * a menu when there is nothing to choose from.
 */
export async function showLinkMenu(accessor: ServicesAccessor, href: string, anchor: HTMLElement | StandardMouseEvent | IAnchor, options: OpenOptions): Promise<boolean> {
	const openerService = accessor.get(IOpenerService);
	const contextMenuService = accessor.get(IContextMenuService);
	const clipboardService = accessor.get(IClipboardService);
	const externalUriOpenerService = accessor.get(IExternalUriOpenerService);

	const handlers = await externalUriOpenerService.getLinkHandlers(href, CancellationToken.None);
	if (handlers.length === 0) {
		return false;
	}

	contextMenuService.showContextMenu({
		getAnchor: () => anchor,
		getActions: () => [
			...handlers.map(handler => toAction({
				id: `vsade.linkMenu.open.${handler.id}`,
				label: handler.label,
				run: () => openerService.open(href, { ...options, allowContributedOpeners: handler.id }),
			})),
			new Separator(),
			toAction({
				id: 'vsade.linkMenu.copy',
				label: localize('linkMenu.copy', "Copy Link"),
				run: () => clipboardService.writeText(href),
			}),
		],
	});
	return true;
}
