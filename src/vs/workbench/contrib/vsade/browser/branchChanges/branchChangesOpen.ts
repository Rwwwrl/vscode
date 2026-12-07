/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { basename } from '../../../../../base/common/resources.js';
import { localize } from '../../../../../nls.js';
import { ITextEditorOptions } from '../../../../../platform/editor/common/editor.js';
import { ACTIVE_GROUP, IEditorService, SIDE_GROUP } from '../../../../services/editor/common/editorService.js';
import { BranchChangesScope, describeBranchChangesScope, getBranchChangeDiffResources, getBranchChangesMultiDiffSource, getBranchChangesViewMultiDiffSource, IBranchChange } from '../../common/branchChanges/branchChanges.js';
import { BranchChangesModel } from './branchChangesModel.js';

/** The title of a diff of `change`: the file name and what the changes are those of. */
export function getBranchChangeEditorLabel(change: IBranchChange, scope: BranchChangesScope): string {
	const name = basename(change.uri);
	const description = describeBranchChangesScope(scope);
	switch (description.kind) {
		case 'all': return localize('branchChanges.editorLabel.all', "{0} (Branch Changes)", name);
		case 'commit': return localize('branchChanges.editorLabel.commit', "{0} ({1})", name, description.commit);
		case 'range': return localize('branchChanges.editorLabel.range', "{0} ({1})", name, description.range);
	}
}

/** The title of the multi-file diff editor of the changes of `scope`. */
export function getBranchChangesEditorLabel(scope: BranchChangesScope | undefined): string {
	const description = scope && describeBranchChangesScope(scope);
	switch (description?.kind) {
		case 'commit': return localize('branchChanges.multiDiffLabel.commit', "Changes in {0}", description.commit);
		case 'range': return localize('branchChanges.multiDiffLabel.range', "Changes in {0}", description.range);
		default: return localize('branchChanges.multiDiffLabel.all', "Branch Changes");
	}
}

/** Opens the diff of `change`, one of the changes of `model`. */
export async function openBranchChange(editorService: IEditorService, model: BranchChangesModel, change: IBranchChange, options?: ITextEditorOptions & { readonly sideBySide?: boolean }): Promise<void> {
	const scope = model.changesScope.get();
	if (!scope) {
		return;
	}

	const { original, modified } = getBranchChangeDiffResources(change, scope, model.root);
	const { sideBySide, ...editorOptions } = options ?? {};
	await editorService.openEditor({
		original: { resource: original },
		modified: { resource: modified },
		label: getBranchChangeEditorLabel(change, scope),
		options: editorOptions,
	}, sideBySide ? SIDE_GROUP : ACTIVE_GROUP);
}

/**
 * Opens the changes the view shows, of every shown repository, in one multi-file diff editor that
 * follows the view: the repositories shown and the selected commits.
 */
export async function openBranchChanges(editorService: IEditorService): Promise<void> {
	await editorService.openEditor({
		multiDiffSource: getBranchChangesViewMultiDiffSource(),
		// The label follows the selected commits once the editor resolves its source; this one is kept for restoring it
		label: getBranchChangesEditorLabel(undefined),
		options: { pinned: true },
	});
}

/** Opens the changes of `model` in one multi-file diff editor that follows its selected commits. */
export async function openRepositoryBranchChanges(editorService: IEditorService, model: BranchChangesModel): Promise<void> {
	await editorService.openEditor({
		multiDiffSource: getBranchChangesMultiDiffSource(model.root),
		label: getBranchChangesEditorLabel(model.changesScope.get()),
		options: { pinned: true },
	});
}
