/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize } from '../../../../../nls.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { InstantiationType, registerSingleton } from '../../../../../platform/instantiation/common/extensions.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { ISCMViewService } from '../../../scm/common/scm.js';
import { ScmRepositoriesSettingId } from '../../common/scmRepositories/scmRepositories.js';
import { VsadeSCMViewService } from './vsadeScmViewService.js';

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'vsade.scm.repositories',
	title: localize('scmRepositoriesConfigurationTitle', "Source Control Repositories"),
	type: 'object',
	properties: {
		[ScmRepositoriesSettingId.Order]: {
			type: 'array',
			items: { type: 'string' },
			default: [],
			scope: ConfigurationScope.WINDOW,
			markdownDescription: localize('scmRepositories.order', "Names of the repositories shown in the Source Control view, in the order they appear. A repository that is not listed is hidden. When the list is empty, or none of the open repositories is in it, all repositories are shown in the usual order."),
		},
		[ScmRepositoriesSettingId.WorktreeRepositoryName]: {
			type: 'boolean',
			default: true,
			scope: ConfigurationScope.WINDOW,
			markdownDescription: localize('scmRepositories.worktreeRepositoryName', "Controls whether a git worktree opened as a workspace folder is named after its repository instead of the worktree folder, in the Source Control views and in {0}.", '`#vsade.scm.repositories.order#`'),
		},
		[ScmRepositoriesSettingId.CompactHeader]: {
			type: 'boolean',
			default: true,
			scope: ConfigurationScope.WINDOW,
			markdownDescription: localize('scmRepositories.compactHeader', "Controls whether the header of a git repository in the Source Control view shows the branch name right after the repository name, without the repository icon, the branch icon and the sync status. Applies after a window reload."),
		},
	},
});

registerSingleton(ISCMViewService, VsadeSCMViewService, InstantiationType.Delayed);
