/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Codicon } from '../../../../../base/common/codicons.js';
import { localize, localize2 } from '../../../../../nls.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { ContextKeyExpr } from '../../../../../platform/contextkey/common/contextkey.js';
import { SyncDescriptor } from '../../../../../platform/instantiation/common/descriptors.js';
import { InstantiationType, registerSingleton } from '../../../../../platform/instantiation/common/extensions.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { registerIcon } from '../../../../../platform/theme/common/iconRegistry.js';
import { ViewPaneContainer } from '../../../../browser/parts/views/viewPaneContainer.js';
import { registerWorkbenchContribution2, WorkbenchPhase } from '../../../../common/contributions.js';
import { Extensions as ViewExtensions, IViewContainersRegistry, IViewsRegistry, ViewContainerLocation } from '../../../../common/views.js';
import { BRANCH_CHANGES_VIEW_CONTAINER_ID, BranchChangesCommandId, BranchChangesContextKeys, BranchChangesSettingId } from '../../common/branchChanges/branchChanges.js';
import './branchChangesActions.js';
import { BranchChangesChangesViewPane } from './branchChangesChangesView.js';
import { BranchChangesDecorations } from './branchChangesDecorations.js';
import './branchChangesDiffDim.js';
import './branchChangesStagingActions.js';
import { BranchChangesHistoryViewPane } from './branchChangesHistoryView.js';
import { BranchChangesState } from './branchChangesModel.js';
import { BranchChangesMultiDiffSourceResolver } from './branchChangesMultiDiff.js';
import { BranchChangesService, IBranchChangesService } from './branchChangesService.js';

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'vsade.branchChanges',
	title: localize('branchChangesConfigurationTitle', "Branch Changes"),
	type: 'object',
	properties: {
		[BranchChangesSettingId.Base]: {
			type: 'string',
			default: '',
			scope: ConfigurationScope.RESOURCE,
			markdownDescription: localize('branchChanges.base', "The branch, tag or commit the current branch is compared with in the Branch Changes view, for example `origin/main`. When empty, the base branch git detects is used, or the upstream of the branch. **Choose Base** in the view overrides it for one branch."),
		},
		[BranchChangesSettingId.DimCommittedChanges]: {
			type: 'boolean',
			default: true,
			scope: ConfigurationScope.WINDOW,
			markdownDescription: localize('branchChanges.dimCommittedChanges', "Controls whether a diff of all the changes of the branch, opened from the Branch Changes view, shows the changes that are already committed in dimmer colors than the uncommitted ones, and the staged changes in colors of their own (`vsade.branchChanges.staged*` in `#workbench.colorCustomizations#`)."),
		},
	},
});

registerSingleton(IBranchChangesService, BranchChangesService, InstantiationType.Delayed);

const branchChangesViewIcon = registerIcon('vsade-branch-changes-view-icon', Codicon.gitCompare, localize('branchChangesViewIcon', "View icon of the Branch Changes view."));

const viewContainer = Registry.as<IViewContainersRegistry>(ViewExtensions.ViewContainersRegistry).registerViewContainer({
	id: BRANCH_CHANGES_VIEW_CONTAINER_ID,
	title: localize2('branchChanges.container', "Branch Changes"),
	icon: branchChangesViewIcon,
	ctorDescriptor: new SyncDescriptor(ViewPaneContainer, [BRANCH_CHANGES_VIEW_CONTAINER_ID, { mergeViewWithContainerWhenSingleView: true }]),
	storageId: BRANCH_CHANGES_VIEW_CONTAINER_ID,
	hideIfEmpty: true,
	// Right after Source Control
	order: 2.5,
}, ViewContainerLocation.Sidebar);

// Like the Graph view of Source Control: only with a repository that has a history
const hasHistoryProvider = ContextKeyExpr.and(ContextKeyExpr.has('scm.historyProviderCount'), ContextKeyExpr.notEquals('scm.historyProviderCount', 0));

const viewsRegistry = Registry.as<IViewsRegistry>(ViewExtensions.ViewsRegistry);
viewsRegistry.registerViews([{
	id: BranchChangesChangesViewPane.ID,
	name: localize2('branchChanges.changesView', "Changes"),
	containerIcon: branchChangesViewIcon,
	ctorDescriptor: new SyncDescriptor(BranchChangesChangesViewPane),
	when: hasHistoryProvider,
	canToggleVisibility: true,
	canMoveView: true,
	order: 0,
	weight: 60,
	openCommandActionDescriptor: { id: 'vsade.branchChanges.focusChanges', title: localize2('branchChanges.focusChanges', "Focus Branch Changes") },
}, {
	id: BranchChangesHistoryViewPane.ID,
	name: localize2('branchChanges.historyView', "History"),
	containerIcon: branchChangesViewIcon,
	ctorDescriptor: new SyncDescriptor(BranchChangesHistoryViewPane),
	when: hasHistoryProvider,
	canToggleVisibility: true,
	canMoveView: true,
	order: 1,
	weight: 40,
}], viewContainer);

viewsRegistry.registerViewWelcomeContent(BranchChangesChangesViewPane.ID, {
	content: localize('branchChanges.noBase', "There is no branch to compare the current branch with: git detected no base branch and the branch has no upstream.\n[Choose Base]({0})", `command:${BranchChangesCommandId.PickBase}`),
	when: BranchChangesContextKeys.State.isEqualTo(BranchChangesState.NoBase),
});
viewsRegistry.registerViewWelcomeContent(BranchChangesChangesViewPane.ID, {
	content: localize('branchChanges.noHistory', "The repository has no commits yet."),
	when: BranchChangesContextKeys.State.isEqualTo(BranchChangesState.NoHistory),
});

registerWorkbenchContribution2(BranchChangesDecorations.ID, BranchChangesDecorations, WorkbenchPhase.AfterRestored);
// Restores open editors of the changes, as upstream does for its multi-file diff sources
registerWorkbenchContribution2(BranchChangesMultiDiffSourceResolver.ID, BranchChangesMultiDiffSourceResolver, WorkbenchPhase.BlockStartup);
