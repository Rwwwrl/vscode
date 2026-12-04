/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize2 } from '../../../../../nls.js';
import { Categories } from '../../../../../platform/action/common/actionCommonCategories.js';
import { Action2, registerAction2 } from '../../../../../platform/actions/common/actions.js';
import { ICommandService } from '../../../../../platform/commands/common/commands.js';
import { ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { IsSessionsWindowContext } from '../../../../common/contextkeys.js';
import { EditorResourceAccessor, SideBySideEditor } from '../../../../common/editor.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { REVEAL_IN_EXPLORER_COMMAND_ID } from '../../../files/browser/fileConstants.js';
import { parseGitResource } from '../../common/gitResource.js';

/**
 * Reveals the active file in the Explorer like `workbench.files.action.showActiveFileInExplorer`,
 * but maps a `git:` document (a staged file, a file at a ref) to its file in the working tree.
 */
class RevealActiveFileInExplorerAction extends Action2 {
	constructor() {
		super({
			id: 'vsade.revealActiveFileInExplorer',
			title: localize2('vsade.revealActiveFileInExplorer', "Reveal Active File in Explorer View (Including Git Documents)"),
			category: Categories.File,
			f1: true,
			precondition: IsSessionsWindowContext.negate(),
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const commandService = accessor.get(ICommandService);
		const editorService = accessor.get(IEditorService);
		const resource = EditorResourceAccessor.getOriginalUri(editorService.activeEditor, { supportSideBySide: SideBySideEditor.PRIMARY });
		if (!resource) {
			return;
		}

		await commandService.executeCommand(REVEAL_IN_EXPLORER_COMMAND_ID, parseGitResource(resource)?.file ?? resource);
	}
}

registerAction2(RevealActiveFileInExplorerAction);
