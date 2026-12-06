/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { KeyCode, KeyMod } from '../../../../../base/common/keyCodes.js';
import { Disposable, MutableDisposable } from '../../../../../base/common/lifecycle.js';
import { localize, localize2 } from '../../../../../nls.js';
import { Categories } from '../../../../../platform/action/common/actionCommonCategories.js';
import { Action2, registerAction2 } from '../../../../../platform/actions/common/actions.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { ContextKeyExpr } from '../../../../../platform/contextkey/common/contextkey.js';
import { InputFocusedContext } from '../../../../../platform/contextkey/common/contextkeys.js';
import { InstantiationType, registerSingleton } from '../../../../../platform/instantiation/common/extensions.js';
import { ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { KeybindingWeight } from '../../../../../platform/keybinding/common/keybindingsRegistry.js';
import { WorkbenchTreeFindOpen } from '../../../../../platform/list/browser/listService.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { IWorkspaceContextService, WorkbenchState } from '../../../../../platform/workspace/common/workspace.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../../common/contributions.js';
import { IStatusbarEntryAccessor, IStatusbarService, StatusbarAlignment } from '../../../../services/statusbar/browser/statusbar.js';
import { DEFAULT_PLANS_FOLDERS, PLANS_STATUS_ENTRY_ID, PlansCommandId, PlansPopupFocusedContext, PlansSettingId } from '../../common/plans/plans.js';
import { IPlansPopupService, PlansPopupService } from './plansPopup.js';

registerSingleton(IPlansPopupService, PlansPopupService, InstantiationType.Delayed);

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'vsade.plans',
	title: localize('plansConfigurationTitle', "Plans"),
	type: 'object',
	properties: {
		[PlansSettingId.Folders]: {
			type: 'array',
			items: { type: 'string' },
			default: [...DEFAULT_PLANS_FOLDERS],
			scope: ConfigurationScope.RESOURCE,
			markdownDescription: localize('plans.folders', "Controls the folders the Plans popup of the status bar shows. A relative path is resolved against each workspace folder and, when the workspace folder is a git worktree, against the main checkout as well. Absolute paths and paths starting with `~` are also accepted. Folders that do not exist are left out."),
		},
	},
});

/** Shows the status bar entry of the plans popup while the window has a folder open. */
class PlansStatusContribution extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'vsade.plans.status';

	private readonly entry = this._register(new MutableDisposable<IStatusbarEntryAccessor>());

	constructor(
		@IStatusbarService private readonly statusbarService: IStatusbarService,
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
	) {
		super();
		this.update();
		this._register(this.workspaceContextService.onDidChangeWorkbenchState(() => this.update()));
	}

	private update(): void {
		if (this.workspaceContextService.getWorkbenchState() === WorkbenchState.EMPTY) {
			this.entry.clear();
			return;
		}
		if (this.entry.value) {
			return;
		}
		this.entry.value = this.statusbarService.addEntry({
			name: localize('plans.status.name', "Plans"),
			text: `$(checklist) ${localize('plans.status.text', "Plans")}`,
			ariaLabel: localize('plans.status.ariaLabel', "Plans"),
			tooltip: localize('plans.status.tooltip', "Show Plans"),
			command: PlansCommandId.Toggle,
		}, PLANS_STATUS_ENTRY_ID, StatusbarAlignment.LEFT, 0);
	}
}

registerWorkbenchContribution2(PlansStatusContribution.ID, PlansStatusContribution, WorkbenchPhase.AfterRestored);

registerAction2(class TogglePlansPopupAction extends Action2 {
	constructor() {
		super({
			id: PlansCommandId.Toggle,
			title: localize2('plans.toggle', "Toggle Plans Popup"),
			category: Categories.View,
			f1: true,
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		await accessor.get(IPlansPopupService).toggle();
	}
});

registerAction2(class ClosePlansPopupAction extends Action2 {
	constructor() {
		super({
			id: PlansCommandId.Close,
			title: localize2('plans.close', "Close Plans Popup"),
			precondition: PlansPopupFocusedContext,
			keybinding: {
				// Escape first closes the find widget of the tree
				when: ContextKeyExpr.and(PlansPopupFocusedContext, WorkbenchTreeFindOpen.negate()),
				primary: KeyCode.Escape,
				weight: KeybindingWeight.WorkbenchContrib + 50,
			},
		});
	}

	run(accessor: ServicesAccessor): void {
		accessor.get(IPlansPopupService).close();
	}
});

registerAction2(class DeletePlanAction extends Action2 {
	constructor() {
		super({
			id: PlansCommandId.Delete,
			title: localize2('plans.delete', "Delete File in Plans Popup"),
			precondition: PlansPopupFocusedContext,
			keybinding: {
				when: ContextKeyExpr.and(PlansPopupFocusedContext, InputFocusedContext.negate()),
				primary: KeyCode.Delete,
				mac: { primary: KeyMod.CtrlCmd | KeyCode.Backspace },
				weight: KeybindingWeight.WorkbenchContrib + 50,
			},
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		await accessor.get(IPlansPopupService).deleteFocused();
	}
});
