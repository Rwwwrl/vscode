/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { URI } from '../../../../../base/common/uri.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { FileFilterSettingId, getFileFilterPath, IFileFilterQuery, IFileFilterState, matchesFileFilter, parseFileFilter } from '../../common/fileFilter/fileFilter.js';
import { compileFileFilterTemplates } from '../../common/fileFilter/fileFilterTemplates.js';

/** What the file filter input of a multibuffer asks for. */
export interface IMultibufferFileFilter {
	readonly query: IFileFilterQuery;
	/** Whether the filter shows `resource`, by its path in its workspace folder, else in `fallbackRoot`. */
	matches(resource: URI, fallbackRoot?: URI): boolean;
}

/** The filter of `state`, with the templates as the settings have them now; `undefined` when it filters nothing. */
export function createMultibufferFileFilter(state: IFileFilterState, configurationService: IConfigurationService, workspaceContextService: IWorkspaceContextService): IMultibufferFileFilter | undefined {
	const templates = compileFileFilterTemplates(configurationService.getValue(FileFilterSettingId.Templates));
	const query = parseFileFilter(state.text, state.fuzzy, templates);
	return query && {
		query,
		matches: (resource, fallbackRoot) => matchesFileFilter(query, getFileFilterPath(resource, workspaceContextService.getWorkspaceFolder(resource)?.uri, fallbackRoot)),
	};
}
