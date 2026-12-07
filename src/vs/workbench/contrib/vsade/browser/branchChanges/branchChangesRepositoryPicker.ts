/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, reset } from '../../../../../base/browser/dom.js';
import { ActionViewItem } from '../../../../../base/browser/ui/actionbar/actionViewItems.js';
import { IDropdownMenuActionViewItemOptions } from '../../../../../base/browser/ui/dropdown/dropdownActionViewItem.js';
import { IAction } from '../../../../../base/common/actions.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { autorun, IReader } from '../../../../../base/common/observable.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { localize } from '../../../../../nls.js';
import { IBranchChangesService } from './branchChangesService.js';

/**
 * The repository picker in the titles of the Branch Changes views: All Repositories or the name of the shown repository,
 * like the repository picker of the Graph view, whose styles it shares.
 */
export class BranchChangesRepositoryActionViewItem extends ActionViewItem {

	constructor(
		action: IAction,
		options: IDropdownMenuActionViewItemOptions | undefined,
		@IBranchChangesService private readonly branchChangesService: IBranchChangesService,
	) {
		super(null, action, { ...options, icon: false, label: true });
	}

	override render(container: HTMLElement): void {
		super.render(container);

		this._register(autorun(reader => {
			this.getName(reader);
			this.updateLabel();
			this.updateTooltip();
		}));
	}

	/** The name of what the view shows: all repositories, or the name of the shown one. */
	private getName(reader: IReader | undefined): string | undefined {
		if (this.branchChangesService.target.read(reader).kind === 'all') {
			return localize('branchChanges.repository.all', "All Repositories");
		}
		const model = this.branchChangesService.shownModels.read(reader)[0];
		return model && this.branchChangesService.getRepositoryName(model, reader);
	}

	protected override updateLabel(): void {
		if (this.options.label && this.label) {
			this.label.classList.add('scm-graph-repository-picker', 'vsade-branch-changes-repository-picker');

			const icon = $('.icon');
			icon.classList.add(...ThemeIcon.asClassNameArray(Codicon.repo));
			const name = $('.name');
			name.textContent = this.getName(undefined) ?? '';

			reset(this.label, icon, name);
		}
	}

	protected override getTooltip(): string | undefined {
		const name = this.getName(undefined);
		if (!name) {
			return this.action.label;
		}
		const target = this.branchChangesService.target.get();
		const shown = this.branchChangesService.shownModels.get()[0]?.root.toString();
		return target.kind === 'all' || (target.kind === 'repository' && target.root === shown)
			? name
			: localize('branchChanges.repository.auto', "{0} (the active repository of Source Control)", name);
	}
}
