/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $ } from '../../../../../base/browser/dom.js';
import { ActionBar, IActionViewItemProvider } from '../../../../../base/browser/ui/actionbar/actionbar.js';
import { IconLabel } from '../../../../../base/browser/ui/iconLabel/iconLabel.js';
import { DisposableStore, IDisposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { autorun } from '../../../../../base/common/observable.js';
import { Command } from '../../../../../editor/common/languages.js';
import { MenuId } from '../../../../../platform/actions/common/actions.js';
import { ICommandService } from '../../../../../platform/commands/common/commands.js';
import { StatusBarAction } from '../../../scm/browser/util.js';
import { ISCMProvider, ISCMRepository, ISCMViewService } from '../../../scm/common/scm.js';
import { isVsadeCompactRepositoryHeader, isVsadeSCMViewService } from '../../common/scmRepositories/scmRepositories.js';
import './media/scmRepositories.css';

/**
 * What the repository renderer of the Source Control views has just rendered.
 */
export interface IVsadeRepositoryHeader {
	readonly repository: ISCMRepository;
	readonly label: IconLabel;
	readonly labelText: string;
	readonly description: string | undefined;
	readonly title: string;
	/** The repository icon, first child of the `.scm-provider` header. */
	readonly icon: HTMLElement;
	readonly toolbarMenuId: MenuId;
	readonly actionViewItemProvider: IActionViewItemProvider;
	readonly scmViewService: ISCMViewService;
	readonly commandService: ICommandService;
}

/**
 * Shows the repository name of a worktree instead of its folder name, and, in the
 * Source Control view, a compact git repository header: the branch name right after
 * the repository name, without icons.
 * The returned disposable undoes both when the row is rendered for another repository.
 */
export function renderVsadeRepositoryHeader(header: IVsadeRepositoryHeader): IDisposable {
	const store = new DisposableStore();
	const { repository, scmViewService } = header;

	// A label with a parent prefix or another custom form is left as it is
	if (isVsadeSCMViewService(scmViewService) && header.labelText === repository.provider.name) {
		store.add(autorun(reader => {
			const name = scmViewService.getVsadeRepositoryName(repository, reader);
			header.label.setLabel(name, header.description, { title: header.title });
		}));
	}

	const container = header.icon.parentElement;
	if (!container || !isCompactHeader(repository.provider, header.toolbarMenuId)) {
		return store;
	}

	// The branch name follows the repository name; the icons are hidden by CSS
	container.classList.add('vsade-scm-compact');
	const branch = $('.vsade-scm-branch');
	header.label.element.after(branch);
	store.add(toDisposable(() => {
		branch.remove();
		container.classList.remove('vsade-scm-compact');
	}));

	const actionBar = store.add(new ActionBar(branch, { actionViewItemProvider: header.actionViewItemProvider }));
	store.add(autorun(reader => {
		const branchCommand = repository.provider.statusBarCommands.read(reader)?.[0];

		actionBar.clear();
		if (branchCommand) {
			const title = branchCommand.title.replace(/\$\([^)]*\)\s*/g, '');
			actionBar.push(reader.store.add(new StatusBarAction({ ...branchCommand, title }, header.commandService)), { icon: false, label: true });
		}
	}));

	return store;
}

/**
 * The status bar commands for the toolbar of a repository header: none in a compact
 * header, which shows the branch next to the repository name and drops the sync status.
 */
export function getVsadeToolbarStatusBarCommands(provider: ISCMProvider, commands: readonly Command[], toolbarMenuId: MenuId): readonly Command[] {
	return isCompactHeader(provider, toolbarMenuId) ? [] : commands;
}

function isCompactHeader(provider: ISCMProvider, toolbarMenuId: MenuId): boolean {
	return toolbarMenuId === MenuId.SCMTitle && isVsadeCompactRepositoryHeader(provider);
}
