/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/linear.css';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { localize, localize2 } from '../../../../../nls.js';
import { Action2, MenuId, registerAction2 } from '../../../../../platform/actions/common/actions.js';
import { BrowserViewCommandId } from '../../../../../platform/browserView/common/browserView.js';
import { ICommandService } from '../../../../../platform/commands/common/commands.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { ContextKeyExpr } from '../../../../../platform/contextkey/common/contextkey.js';
import { ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { EditorsOrder } from '../../../../common/editor.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { BrowserEditorInput } from '../../../browserView/common/browserEditorInput.js';
import { isWebLink } from '../../common/linkMenu/linkMenu.js';
import { isSamePage, LINEAR_URL_SETTING, OPEN_LINEAR_COMMAND_ID, toInBrowserUrl } from '../../common/linear/linear.js';

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'vsade.linear',
	title: localize('linearConfigurationTitle', "Linear"),
	type: 'object',
	properties: {
		[LINEAR_URL_SETTING]: {
			type: 'string',
			default: '',
			scope: ConfigurationScope.WINDOW,
			markdownDescription: localize('linear.url', "The Linear page, such as a project, that the Linear button of the title bar opens in the integrated browser. Without a URL the button is hidden. A browser tab that shows exactly this page is reused, so use the address the page ends on after Linear redirects it (for example `https://linear.app/<workspace>/project/<slug>/issues`)."),
		},
	},
});

registerAction2(class OpenLinearAction extends Action2 {
	constructor() {
		super({
			id: OPEN_LINEAR_COMMAND_ID,
			title: localize2('linear.open', "Open Linear"),
			icon: ThemeIcon.fromId('vsade-linear'),
			f1: true,
			precondition: ContextKeyExpr.has(`config.${LINEAR_URL_SETTING}`),
			menu: {
				id: MenuId.TitleBar,
				group: 'navigation',
				order: 11,
				when: ContextKeyExpr.has(`config.${LINEAR_URL_SETTING}`),
			},
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const editorService = accessor.get(IEditorService);
		const commandService = accessor.get(ICommandService);
		const url = accessor.get(IConfigurationService).getValue<string>(LINEAR_URL_SETTING)?.trim();
		if (!url || !isWebLink(url)) {
			return;
		}

		const openTab = editorService.getEditors(EditorsOrder.MOST_RECENTLY_ACTIVE)
			.find(({ editor }) => editor instanceof BrowserEditorInput && isSamePage(editor.url, url));
		if (openTab) {
			await editorService.openEditor(openTab.editor, undefined, openTab.groupId);
			return;
		}

		await commandService.executeCommand(BrowserViewCommandId.Open, toInBrowserUrl(url));
	}
});
