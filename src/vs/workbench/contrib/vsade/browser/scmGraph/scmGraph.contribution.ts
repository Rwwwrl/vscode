/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/scmGraph.css';
import { Disposable } from '../../../../../base/common/lifecycle.js';
import { localize } from '../../../../../nls.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../../common/contributions.js';
import { ScmGraphSettingId, setVsadeDimOtherCommits } from '../../common/scmGraph/scmGraph.js';

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'vsade.scm.graph',
	title: localize('scmGraphConfigurationTitle', "Source Control Graph"),
	type: 'object',
	properties: {
		[ScmGraphSettingId.DimOtherCommits]: {
			type: 'boolean',
			default: true,
			scope: ConfigurationScope.WINDOW,
			markdownDescription: localize('scmGraph.dimOtherCommits', "Controls whether the Source Control Graph dims the commits that are not on the current branch, so the commits of the branch stand out. A commit is on the branch when it is reachable from the branch or its remote but not from the base branch. Applies when the graph refreshes."),
		},
	},
});

class ScmGraphContribution extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'workbench.contrib.vsade.scmGraph';

	constructor(@IConfigurationService configurationService: IConfigurationService) {
		super();

		const update = () => setVsadeDimOtherCommits(configurationService.getValue<boolean>(ScmGraphSettingId.DimOtherCommits) !== false);
		update();
		this._register(configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration(ScmGraphSettingId.DimOtherCommits)) {
				update();
			}
		}));
	}
}

registerWorkbenchContribution2(ScmGraphContribution.ID, ScmGraphContribution, WorkbenchPhase.BlockStartup);
