/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { URI } from '../../../../../base/common/uri.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { ILogService } from '../../../../../platform/log/common/log.js';
import { IUriIdentityService } from '../../../../../platform/uriIdentity/common/uriIdentity.js';
import { IWorkspaceContextService, IWorkspaceFolderData } from '../../../../../platform/workspace/common/workspace.js';
import { IEditorGroupsService } from '../../../../services/editor/common/editorGroupsService.js';
import { IPathService } from '../../../../services/path/common/pathService.js';
import { IFileQueryBuilderOptions, QueryBuilder } from '../../../../services/search/common/queryBuilder.js';
import { IFileQuery } from '../../../../services/search/common/search.js';
import { applyQuickOpenIgnoreFile, QUICK_OPEN_IGNORE_FILE_SETTING } from '../../common/quickOpenIgnoreFile/quickOpenIgnoreFile.js';

/**
 * The query builder of Go to File: builds file queries that the
 * `vsade.quickOpen.ignoreFile` setting filters by one ignore file only.
 */
export class QuickOpenQueryBuilder extends QueryBuilder {

	constructor(
		@IConfigurationService private readonly ignoreFileConfigurationService: IConfigurationService,
		@IWorkspaceContextService workspaceContextService: IWorkspaceContextService,
		@IEditorGroupsService editorGroupsService: IEditorGroupsService,
		@ILogService logService: ILogService,
		@IPathService pathService: IPathService,
		@IUriIdentityService uriIdentityService: IUriIdentityService
	) {
		super(ignoreFileConfigurationService, workspaceContextService, editorGroupsService, logService, pathService, uriIdentityService);
	}

	override file(folders: (IWorkspaceFolderData | URI)[], options?: IFileQueryBuilderOptions): IFileQuery {
		const ignoreFile = this.ignoreFileConfigurationService.getValue<string>(QUICK_OPEN_IGNORE_FILE_SETTING);
		return applyQuickOpenIgnoreFile(super.file(folders, options), typeof ignoreFile === 'string' ? ignoreFile.trim() : '');
	}
}
