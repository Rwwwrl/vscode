/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Codicon } from '../../../../../base/common/codicons.js';
import { isEqual } from '../../../../../base/common/resources.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { URI } from '../../../../../base/common/uri.js';
import { localize, localize2 } from '../../../../../nls.js';
import { Action2, MenuId, registerAction2 } from '../../../../../platform/actions/common/actions.js';
import { ContextKeyExpr } from '../../../../../platform/contextkey/common/contextkey.js';
import { ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { ILabelService } from '../../../../../platform/label/common/label.js';
import { IQuickInputService, IQuickPickItem, IQuickPickSeparator } from '../../../../../platform/quickinput/common/quickInput.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { ViewMode } from '../../../scm/common/scm.js';
import { BRANCH_CHANGES_CHANGES_VIEW_ID, BRANCH_CHANGES_HISTORY_VIEW_ID, BranchChangesBaseSource, BranchChangesCommandId, BranchChangesContextKeys, BranchChangesTarget, toShortCommitId } from '../../common/branchChanges/branchChanges.js';
import { getVsadeRepositoryName } from '../../common/scmRepositories/scmRepositories.js';
import { BranchChangesModel } from './branchChangesModel.js';
import { openBranchChanges } from './branchChangesOpen.js';
import { IBranchChangesService } from './branchChangesService.js';

const category = localize2('branchChanges.category', "Branch Changes");
const changesView = ContextKeyExpr.equals('view', BRANCH_CHANGES_CHANGES_VIEW_ID);
const historyView = ContextKeyExpr.equals('view', BRANCH_CHANGES_HISTORY_VIEW_ID);

registerAction2(class extends Action2 {
	constructor() {
		const hasRepositories = BranchChangesContextKeys.RepositoryCount.notEqualsTo(0);
		const hasManyRepositories = ContextKeyExpr.greater(BranchChangesContextKeys.RepositoryCount.key, 1);
		super({
			id: BranchChangesCommandId.PickRepository,
			title: localize2('branchChanges.pickRepository', "Choose Repository..."),
			category,
			icon: Codicon.repo,
			f1: true,
			precondition: hasRepositories,
			menu: [
				{ id: MenuId.ViewTitle, when: ContextKeyExpr.and(changesView, hasManyRepositories), group: 'navigation', order: -1 },
				{ id: MenuId.ViewTitle, when: ContextKeyExpr.and(historyView, hasManyRepositories), group: 'navigation', order: -1 },
			],
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const branchChangesService = accessor.get(IBranchChangesService);
		const quickInputService = accessor.get(IQuickInputService);
		const labelService = accessor.get(ILabelService);

		type TargetPick = IQuickPickItem & { readonly target: BranchChangesTarget };
		const all: TargetPick = {
			target: { kind: 'all' },
			label: localize('branchChanges.pickRepository.all', "All Repositories"),
			description: localize('branchChanges.pickRepository.allDescription', "Show the branch changes of every repository"),
		};
		const auto: TargetPick = {
			target: { kind: 'auto' },
			label: localize('branchChanges.pickRepository.auto', "Auto"),
			description: localize('branchChanges.pickRepository.autoDescription', "Show the active repository of Source Control"),
		};
		const repositories = branchChangesService.repositories.get().map((repository): TargetPick => ({
			target: { kind: 'repository', root: repository.provider.rootUri!.toString() },
			label: getVsadeRepositoryName(repository),
			description: labelService.getUriLabel(repository.provider.rootUri!),
			iconClass: ThemeIcon.asClassName(Codicon.repo),
		}));
		// The picked repository while it is shown; Auto when the picked one is not open
		const target = branchChangesService.target.get();
		const shown = branchChangesService.shownModels.get()[0]?.root.toString();
		const activePick = target.kind === 'all' ? all
			: target.kind === 'repository' && target.root === shown ? repositories.find(pick => pick.target.kind === 'repository' && pick.target.root === shown) ?? auto
				: auto;

		const pick = await quickInputService.pick<TargetPick>([all, auto, { type: 'separator' }, ...repositories], {
			placeHolder: localize('branchChanges.pickRepository.placeholder', "Select the repositories to show the branch changes of"),
			matchOnDescription: true,
			activeItem: activePick,
		});
		if (pick) {
			branchChangesService.setTarget(pick.target);
		}
	}
});

/**
 * The model whose base to choose: the repository at `root` (from a repository row of the Changes
 * view), else the one with selected commits, else the only shown one; with several shown, the
 * repository the user picks.
 */
async function pickBaseModel(branchChangesService: IBranchChangesService, quickInputService: IQuickInputService, root: URI | string | undefined): Promise<BranchChangesModel | undefined> {
	const models = branchChangesService.shownModels.get();
	if (root) {
		const uri = URI.isUri(root) ? root : URI.parse(root);
		return models.find(model => isEqual(model.root, uri));
	}
	const model = branchChangesService.selectionModel.get() ?? (models.length <= 1 ? models[0] : undefined);
	if (model) {
		return model;
	}

	type ModelPick = IQuickPickItem & { readonly model: BranchChangesModel };
	const pick = await quickInputService.pick(models.map((model): ModelPick => {
		const head = model.head.get();
		const base = model.base.get();
		return {
			model,
			label: branchChangesService.getRepositoryName(model, undefined),
			description: head && base
				? localize('branchChanges.pickBase.repositoryDescription', "{0} vs {1}", head.name, base.name)
				: localize('branchChanges.pickBase.noBase', "No base"),
			iconClass: ThemeIcon.asClassName(Codicon.repo),
		};
	}), {
		placeHolder: localize('branchChanges.pickBase.repositoryPlaceholder', "Select the repository to choose the base of"),
		matchOnDescription: true,
	});
	return pick?.model;
}

registerAction2(class extends Action2 {
	constructor() {
		super({
			id: BranchChangesCommandId.PickBase,
			title: localize2('branchChanges.pickBase', "Choose Base..."),
			category,
			icon: Codicon.gitBranch,
			f1: true,
			menu: [
				{ id: MenuId.ViewTitle, when: changesView, group: 'navigation', order: 1 },
				{ id: MenuId.ViewTitle, when: historyView, group: 'navigation', order: 1 },
			],
		});
	}

	async run(accessor: ServicesAccessor, root?: URI | string): Promise<void> {
		const branchChangesService = accessor.get(IBranchChangesService);
		const quickInputService = accessor.get(IQuickInputService);

		const model = await pickBaseModel(branchChangesService, quickInputService, root);
		const historyProvider = model?.repository.provider.historyProvider.get();
		if (!model || !historyProvider) {
			return;
		}

		type BasePick = IQuickPickItem & { readonly base: string | undefined };
		const current = model.base.get();
		const picks = (async (): Promise<(BasePick | IQuickPickSeparator)[]> => {
			const refs = await historyProvider.provideHistoryItemRefs() ?? [];
			const detected = historyProvider.historyItemBaseRef.get() ?? historyProvider.historyItemRemoteRef.get();
			const result: (BasePick | IQuickPickSeparator)[] = [{
				base: undefined,
				label: localize('branchChanges.pickBase.detect', "Detect Automatically"),
				description: detected?.name,
				picked: current?.source !== BranchChangesBaseSource.Override,
			}];
			let category: string | undefined;
			for (const ref of refs) {
				if (ref.id === model.head.get()?.id) {
					continue;
				}
				if (ref.category && ref.category !== category) {
					category = ref.category;
					result.push({ type: 'separator', label: category });
				}
				result.push({
					base: ref.id,
					label: ref.name,
					description: ref.revision ? toShortCommitId(ref.revision) : undefined,
				});
			}
			return result;
		})();

		const pick = await quickInputService.pick(picks, {
			placeHolder: current
				? localize('branchChanges.pickBase.placeholderCurrent', "Compare {0} with (now {1})", model.head.get()?.name ?? '', current.name)
				: localize('branchChanges.pickBase.placeholder', "Compare {0} with", model.head.get()?.name ?? ''),
			matchOnDescription: true,
		});
		if (pick) {
			branchChangesService.setBaseOverride(model, pick.base);
		}
	}
});

registerAction2(class extends Action2 {
	constructor() {
		super({
			id: BranchChangesCommandId.Refresh,
			title: localize2('branchChanges.refresh', "Refresh"),
			category,
			icon: Codicon.refresh,
			f1: true,
			menu: [
				{ id: MenuId.ViewTitle, when: changesView, group: 'navigation', order: 10 },
				{ id: MenuId.ViewTitle, when: historyView, group: 'navigation', order: 10 },
			],
		});
	}

	run(accessor: ServicesAccessor): void {
		accessor.get(IBranchChangesService).refresh();
	}
});

registerAction2(class extends Action2 {
	constructor() {
		super({
			id: BranchChangesCommandId.SetViewModeTree,
			title: localize2('branchChanges.viewAsTree', "View as Tree"),
			category,
			icon: Codicon.listTree,
			f1: true,
			precondition: BranchChangesContextKeys.ViewMode.isEqualTo(ViewMode.List),
			menu: { id: MenuId.ViewTitle, when: ContextKeyExpr.and(changesView, BranchChangesContextKeys.ViewMode.isEqualTo(ViewMode.List)), group: 'navigation', order: 5 },
		});
	}

	run(accessor: ServicesAccessor): void {
		accessor.get(IBranchChangesService).setViewMode(ViewMode.Tree);
	}
});

registerAction2(class extends Action2 {
	constructor() {
		super({
			id: BranchChangesCommandId.SetViewModeList,
			title: localize2('branchChanges.viewAsList', "View as List"),
			category,
			icon: Codicon.listFlat,
			f1: true,
			precondition: BranchChangesContextKeys.ViewMode.isEqualTo(ViewMode.Tree),
			menu: { id: MenuId.ViewTitle, when: ContextKeyExpr.and(changesView, BranchChangesContextKeys.ViewMode.isEqualTo(ViewMode.Tree)), group: 'navigation', order: 5 },
		});
	}

	run(accessor: ServicesAccessor): void {
		accessor.get(IBranchChangesService).setViewMode(ViewMode.List);
	}
});

registerAction2(class extends Action2 {
	constructor() {
		super({
			id: BranchChangesCommandId.OpenAllChanges,
			title: localize2('branchChanges.openAllChanges', "Open All Changes"),
			category,
			icon: Codicon.diffMultiple,
			f1: true,
			precondition: BranchChangesContextKeys.State.isEqualTo('ready'),
			menu: { id: MenuId.ViewTitle, when: changesView, group: 'navigation', order: 2 },
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		await openBranchChanges(accessor.get(IEditorService));
	}
});

registerAction2(class extends Action2 {
	constructor() {
		super({
			id: BranchChangesCommandId.ClearCommitSelection,
			title: localize2('branchChanges.clearCommitSelection', "Show All Branch Changes"),
			category,
			icon: Codicon.clearAll,
			f1: true,
			precondition: BranchChangesContextKeys.HasCommitSelection,
			menu: { id: MenuId.ViewTitle, when: ContextKeyExpr.and(historyView, BranchChangesContextKeys.HasCommitSelection), group: 'navigation', order: 0 },
		});
	}

	run(accessor: ServicesAccessor): void {
		accessor.get(IBranchChangesService).clearCommitSelection();
	}
});
