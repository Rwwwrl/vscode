/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IReader } from '../../../../../base/common/observable.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { IStorageService } from '../../../../../platform/storage/common/storage.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { IExtensionService } from '../../../../services/extensions/common/extensions.js';
import { RepositoryContextKeys, SCMViewService } from '../../../scm/browser/scmViewService.js';
import { ISCMRepository, ISCMRepositorySortKey, ISCMService } from '../../../scm/common/scm.js';
import { IVsadeSCMViewService, ScmRepositoriesSettingId, setVsadeCompactRepositoryHeader, setVsadeRepositoryNameResolver } from '../../common/scmRepositories/scmRepositories.js';
import { VsadeFilteredSCMService } from './filteredScmService.js';

/**
 * The SCM view service over the repositories listed in `vsade.scm.repositories.order`,
 * in the order of that list. With the list empty it behaves exactly like upstream.
 */
export class VsadeSCMViewService extends SCMViewService implements IVsadeSCMViewService {

	// Assigned after `super()`, whose constructor already reads the repositories
	private filteredScmService: VsadeFilteredSCMService | undefined;

	constructor(
		@ISCMService scmService: ISCMService,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IEditorService editorService: IEditorService,
		@IExtensionService extensionService: IExtensionService,
		@IInstantiationService instantiationService: IInstantiationService,
		@IConfigurationService configurationService: IConfigurationService,
		@IStorageService storageService: IStorageService,
		@IWorkspaceContextService workspaceContextService: IWorkspaceContextService
	) {
		setVsadeCompactRepositoryHeader(configurationService.getValue<boolean>(ScmRepositoriesSettingId.CompactHeader) !== false);

		const filteredScmService = new VsadeFilteredSCMService(scmService, configurationService, workspaceContextService);
		super(filteredScmService, contextKeyService, editorService, extensionService, instantiationService, configurationService, storageService, workspaceContextService);
		this.filteredScmService = filteredScmService;
		setVsadeRepositoryNameResolver(repository => this.getVsadeRepositoryName(repository, undefined));

		// A new order with the same repositories: re-sort and let the views refresh
		filteredScmService.onDidChangeOrder(() => {
			const sortKey = RepositoryContextKeys.RepositorySortKey.getValue(contextKeyService) ?? ISCMRepositorySortKey.DiscoveryTime;
			this.toggleSortKey(sortKey);
		});
	}

	override get repositories(): ISCMRepository[] {
		return this.sortByRank(super.repositories);
	}

	override get visibleRepositories(): ISCMRepository[] {
		return this.sortByRank(super.visibleRepositories);
	}

	override set visibleRepositories(visibleRepositories: ISCMRepository[]) {
		super.visibleRepositories = visibleRepositories;
	}

	getVsadeRepositoryName(repository: ISCMRepository, reader: IReader | undefined): string {
		return this.filteredScmService?.getRepositoryName(repository, reader) ?? repository.provider.name;
	}

	override dispose(): void {
		super.dispose();
		this.filteredScmService?.dispose();
	}

	private sortByRank(repositories: ISCMRepository[]): ISCMRepository[] {
		const filteredScmService = this.filteredScmService;
		if (!filteredScmService) {
			return repositories;
		}

		// Stable: repositories without a rank (no list) keep the upstream order
		const rank = (repository: ISCMRepository) => filteredScmService.getRank(repository) ?? Number.MAX_SAFE_INTEGER;
		return repositories.sort((r1, r2) => rank(r1) - rank(r2));
	}
}
