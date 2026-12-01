/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IReader } from '../../../../../base/common/observable.js';
import { ISCMProvider, ISCMRepository, ISCMViewService } from '../../../scm/common/scm.js';

export const enum ScmRepositoriesSettingId {
	Order = 'vsade.scm.repositories.order',
	WorktreeRepositoryName = 'vsade.scm.repositories.worktreeRepositoryName',
	CompactHeader = 'vsade.scm.repositories.compactHeader',
}

/**
 * Ranks repositories by the configured list of repository names.
 *
 * Returns, for each name, its position in `order`, or `undefined` for a name
 * the list does not contain (that repository is hidden). Returns `undefined`
 * as a whole when the list does not apply: it is empty, or none of the
 * repositories is in it (a list kept in user settings must never empty the
 * panel of an unrelated project).
 */
export function rankRepositories(names: readonly string[], order: readonly string[]): (number | undefined)[] | undefined {
	if (order.length === 0) {
		return undefined;
	}

	const ranks = new Map<string, number>();
	order.forEach((name, index) => {
		if (!ranks.has(name)) {
			ranks.set(name, index);
		}
	});

	const result = names.map(name => ranks.get(name));
	return result.some(rank => rank !== undefined) ? result : undefined;
}

const GIT_PROVIDER_ID = 'git';

let compactRepositoryHeader = false;

/**
 * Turns the compact repository header (no icons, branch name next to the repository name) on or off.
 * Read once at startup by the SCM view service.
 */
export function setVsadeCompactRepositoryHeader(enabled: boolean): void {
	compactRepositoryHeader = enabled;
}

/**
 * Whether the header of this provider's repository is compact. Only the git provider
 * qualifies: its first status bar command is the branch, its second the sync status.
 */
export function isVsadeCompactRepositoryHeader(provider: ISCMProvider): boolean {
	return compactRepositoryHeader && provider.providerId === GIT_PROVIDER_ID;
}

/**
 * The SCM view service of the fork, which knows the name a repository is listed and shown by.
 */
export interface IVsadeSCMViewService extends ISCMViewService {
	getVsadeRepositoryName(repository: ISCMRepository, reader: IReader | undefined): string;
}

export function isVsadeSCMViewService(service: ISCMViewService): service is IVsadeSCMViewService {
	return typeof (service as Partial<IVsadeSCMViewService>).getVsadeRepositoryName === 'function';
}

let repositoryNameResolver: ((repository: ISCMRepository) => string) | undefined;

/**
 * Sets how {@link getVsadeRepositoryName} names a repository. Called once by the SCM view service.
 */
export function setVsadeRepositoryNameResolver(resolver: (repository: ISCMRepository) => string): void {
	repositoryNameResolver = resolver;
}

/**
 * The name a repository is shown by in the Source Control views, for views that have no access
 * to the fork's SCM view service (the Graph view): the repository name of a worktree instead of
 * its folder name. Falls back to the provider name.
 */
export function getVsadeRepositoryName(repository: ISCMRepository): string {
	return repositoryNameResolver?.(repository) ?? repository.provider.name;
}
