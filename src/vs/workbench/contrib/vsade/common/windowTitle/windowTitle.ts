/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { RawContextKey } from '../../../../../platform/contextkey/common/contextkey.js';

export const PROJECT_TITLE_VARIABLE = 'vsadeProject';

export const WindowTitleProjectContext = new RawContextKey<string>('vsade.windowTitle.project', '');

/**
 * The project label of the window title: `<repository>/<worktree folder>` for a git worktree,
 * `<folder>/<branch>` for any other git checkout and the folder name without git.
 */
export function getVsadeProjectLabel(folderName: string, worktreeRepositoryName: string | undefined, branchName: string | undefined): string {
	if (worktreeRepositoryName) {
		return `${worktreeRepositoryName}/${folderName}`;
	}

	return branchName ? `${folderName}/${branchName}` : folderName;
}
