/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize, localize2 } from '../../../../../nls.js';
import { Categories } from '../../../../../platform/action/common/actionCommonCategories.js';
import { Action2, registerAction2 } from '../../../../../platform/actions/common/actions.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { IViewsService } from '../../../../services/views/common/viewsService.js';
import { VIEW_ID as EXPLORER_VIEW_ID } from '../../../files/common/files.js';
import { FileFilterActiveContext, FileFilterCommandId, FileFilterSettingId } from '../../common/fileFilter/fileFilter.js';
import { getFileFilterWidget, getFocusedFileFilterWidget } from './fileFilterWidget.js';

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'vsade.fileFilter',
	title: localize('fileFilterConfigurationTitle', "File Filter"),
	type: 'object',
	properties: {
		[FileFilterSettingId.Enabled]: {
			type: 'boolean',
			default: true,
			markdownDescription: localize('fileFilter.enabled', "Controls whether the Explorer, Source Control and Branch Changes views show an input on top that filters their files by relative path. Terms are separated by spaces and must all match; a term starting with `!` excludes the paths that contain it. `?name` stands for a template of {0}.", '`#vsade.fileFilter.templates#`'),
		},
		[FileFilterSettingId.Templates]: {
			type: 'object',
			additionalProperties: {
				type: 'array',
				items: { type: 'string' },
			},
			default: {},
			scope: ConfigurationScope.WINDOW,
			markdownDescription: localize('fileFilter.templates', "Templates for the file filter inputs, by name: typing `?name` shows only the files that one of the globs of the template matches, and `!?name` hides them. The globs are relative to the workspace folder and work like the lines of a `.gitignore`: `*.py` matches at any depth, `docs/site/` everything below that folder, and `!*.min.js` takes files out again. For example, `{ \"py\": [\"*.py\"], \"docs\": [\"docs/site/\", \"*.md\"] }`."),
		},
	},
});

registerAction2(class FocusFileFilterAction extends Action2 {
	constructor() {
		super({
			id: FileFilterCommandId.Focus,
			title: localize2('fileFilter.focus', "Focus File Filter"),
			category: Categories.View,
			f1: true,
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const viewsService = accessor.get(IViewsService);

		const focused = getFocusedFileFilterWidget();
		if (focused) {
			focused.focus();
			return;
		}

		await viewsService.openView(EXPLORER_VIEW_ID, false);
		const explorer = getFileFilterWidget(EXPLORER_VIEW_ID);
		if (explorer?.isEnabled()) {
			explorer.focus();
		}
	}
});

registerAction2(class ClearFileFilterAction extends Action2 {
	constructor() {
		super({
			id: FileFilterCommandId.Clear,
			title: localize2('fileFilter.clear', "Clear File Filter"),
			category: Categories.View,
			f1: true,
			precondition: FileFilterActiveContext,
		});
	}

	run(): void {
		getFocusedFileFilterWidget()?.clear();
	}
});
