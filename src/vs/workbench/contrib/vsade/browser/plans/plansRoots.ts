/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { untildify } from '../../../../../base/common/labels.js';
import { Schemas } from '../../../../../base/common/network.js';
import { joinPath } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IFileService } from '../../../../../platform/files/common/files.js';
import { IUriIdentityService } from '../../../../../platform/uriIdentity/common/uriIdentity.js';
import { IWorkspaceContextService, IWorkspaceFolder } from '../../../../../platform/workspace/common/workspace.js';
import { IPathService } from '../../../../services/path/common/pathService.js';
import { IPlansRootCandidate, labelPlansRoots, PlansSettingId, readPlansFolders } from '../../common/plans/plans.js';

/** A configured folder of the plans popup that exists on disk. */
export interface IPlansRoot {
	readonly resource: URI;
	readonly label: string;
	readonly description: string | undefined;
}

interface IResolvedCandidate extends IPlansRootCandidate {
	readonly resource: URI;
}

/**
 * Resolves `vsade.plans.folders` into the folders the plans popup shows. A relative path is resolved against every
 * workspace folder only, so a git worktree shows its own files. Missing folders are left out.
 */
export class PlansRootResolver {

	constructor(
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
		@IPathService private readonly pathService: IPathService,
		@IFileService private readonly fileService: IFileService,
		@IUriIdentityService private readonly uriIdentityService: IUriIdentityService,
	) { }

	async resolve(): Promise<IPlansRoot[]> {
		const candidates: IResolvedCandidate[] = [];
		for (const folder of this.workspaceContextService.getWorkspace().folders) {
			candidates.push(...await this.resolveFolder(folder));
		}

		const seen = new Set<string>();
		const unique = candidates.filter(candidate => {
			const key = this.uriIdentityService.extUri.getComparisonKey(candidate.resource);
			if (seen.has(key)) {
				return false;
			}
			seen.add(key);
			return true;
		});

		const existing = (await Promise.all(unique.map(async candidate => await this.isFolder(candidate.resource) ? candidate : undefined)))
			.filter((candidate): candidate is IResolvedCandidate => !!candidate);
		const labels = labelPlansRoots(existing);
		return existing.map((candidate, index) => ({ resource: candidate.resource, ...labels[index] }));
	}

	private async resolveFolder(folder: IWorkspaceFolder): Promise<IResolvedCandidate[]> {
		const paths = readPlansFolders(this.configurationService.getValue<unknown>(PlansSettingId.Folders, { resource: folder.uri }));
		if (paths.length === 0) {
			return [];
		}

		const pathLibrary = await this.pathService.path;
		const userHome = await this.pathService.userHome();
		const userHomePath = userHome.scheme === Schemas.file ? userHome.fsPath : userHome.path;
		const candidates: IResolvedCandidate[] = [];
		for (const path of paths) {
			if (/^~($|\/|\\)/.test(path)) {
				candidates.push({ path, folderName: undefined, resource: await this.pathService.fileURI(untildify(path, userHomePath)) });
			} else if (pathLibrary.isAbsolute(path)) {
				candidates.push({ path, folderName: undefined, resource: await this.pathService.fileURI(path) });
			} else {
				const relativePath = pathLibrary.sep === '\\' ? path.replace(/\\/g, '/') : path;
				candidates.push({ path, folderName: folder.name, resource: joinPath(folder.uri, relativePath) });
			}
		}
		return candidates;
	}

	private async isFolder(resource: URI): Promise<boolean> {
		try {
			return (await this.fileService.stat(resource)).isDirectory;
		} catch {
			return false;
		}
	}
}
