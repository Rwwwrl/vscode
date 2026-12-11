/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IFileQuery } from '../../../../services/search/common/search.js';

export const QUICK_OPEN_IGNORE_FILE_SETTING = 'vsade.quickOpen.ignoreFile';

/**
 * Makes a Go to File query filtered by one ignore file only.
 *
 * With a non-empty `ignoreFile` name, the query no longer uses `.gitignore`
 * and the other ignore files, `files.exclude` or `search.exclude`. Each folder
 * lists every file except those under `.git`, minus the paths matched by the
 * ignore file of that name at the folder's root, when the folder has one.
 * An empty name returns the query unchanged.
 */
export function applyQuickOpenIgnoreFile(query: IFileQuery, ignoreFile: string): IFileQuery {
	if (!ignoreFile) {
		return query;
	}

	return {
		...query,
		excludePattern: undefined,
		folderQueries: query.folderQueries.map(folderQuery => ({
			...folderQuery,
			excludePattern: [{ folder: folderQuery.folder, pattern: { '**/.git': true } }],
			disregardIgnoreFiles: true,
			disregardParentIgnoreFiles: true,
			disregardGlobalIgnoreFiles: true,
			vsadeIgnoreFile: ignoreFile,
		})),
	};
}
