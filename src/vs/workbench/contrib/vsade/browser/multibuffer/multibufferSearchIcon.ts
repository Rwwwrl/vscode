/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable } from '../../../../../base/common/lifecycle.js';
import { ICommandService } from '../../../../../platform/commands/common/commands.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { registerVsadeViewContainerClickHandler } from '../../../../../platform/vsade/common/viewContainerClick.js';
import { IWorkspaceContextService, WorkbenchState } from '../../../../../platform/workspace/common/workspace.js';
import { IWorkbenchContribution } from '../../../../common/contributions.js';
import { VIEWLET_ID } from '../../../../services/search/common/search.js';
import { MultibufferCommandId, MultibufferSettingId } from '../../common/multibuffer/multibuffer.js';

/** Makes the Search icon of the activity bar open a new text search multibuffer instead of the Search view. */
export class MultibufferSearchIconContribution extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'vsade.multibuffer.searchIcon';

	constructor(
		@ICommandService commandService: ICommandService,
		@IConfigurationService configurationService: IConfigurationService,
		@IWorkspaceContextService workspaceContextService: IWorkspaceContextService,
	) {
		super();
		this._register(registerVsadeViewContainerClickHandler(VIEWLET_ID, () => {
			if (!configurationService.getValue<boolean>(MultibufferSettingId.SearchIconOpensMultibuffer) || workspaceContextService.getWorkbenchState() === WorkbenchState.EMPTY) {
				return false;
			}
			void commandService.executeCommand(MultibufferCommandId.Search);
			return true;
		}));
	}
}
