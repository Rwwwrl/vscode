/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { untildify } from '../../../../../base/common/labels.js';
import { Schemas } from '../../../../../base/common/network.js';
import { basename, joinPath } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IFileService } from '../../../../../platform/files/common/files.js';
import { IUriIdentityService } from '../../../../../platform/uriIdentity/common/uriIdentity.js';
import { IWorkspaceContextService, IWorkspaceFolder } from '../../../../../platform/workspace/common/workspace.js';
import { IPathService } from '../../../../services/path/common/pathService.js';
import { IPlansRootCandidate, labelPlansRoots, parseWorktreeMainCheckout, PlansSettingId, readPlansFolders } from '../../common/plans/plans.js';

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
 * workspace folder and, for a workspace folder that is a git worktree, against its main checkout too, where tools
 * such as task-context keep their files. Missing folders are left out.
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
		const mainCheckout = await this.findMainCheckout(folder.uri);
		const bases = [{ uri: folder.uri, name: folder.name }];
		if (mainCheckout) {
			bases.push({ uri: mainCheckout, name: basename(mainCheckout) });
		}

		const candidates: IResolvedCandidate[] = [];
		for (const path of paths) {
			if (/^~($|\/|\\)/.test(path)) {
				candidates.push({ path, folderName: undefined, resource: await this.pathService.fileURI(untildify(path, userHomePath)) });
			} else if (pathLibrary.isAbsolute(path)) {
				candidates.push({ path, folderName: undefined, resource: await this.pathService.fileURI(path) });
			} else {
				const relativePath = pathLibrary.sep === '\\' ? path.replace(/\\/g, '/') : path;
				for (const base of bases) {
					candidates.push({ path, folderName: base.name, resource: joinPath(base.uri, relativePath) });
				}
			}
		}
		return candidates;
	}

	/** The main checkout of a workspace folder that is a git worktree, or undefined. */
	private async findMainCheckout(folder: URI): Promise<URI | undefined> {
		let content: string;
		try {
			// A `.git` folder fails to read, which is the common case of a folder that is not a worktree
			content = (await this.fileService.readFile(joinPath(folder, '.git'), { limits: { size: 4096 } })).value.toString();
		} catch {
			return undefined;
		}
		const checkout = parseWorktreeMainCheckout(content);
		if (!checkout) {
			return undefined;
		}
		const pathLibrary = await this.pathService.path;
		return pathLibrary.isAbsolute(checkout) ? this.pathService.fileURI(checkout) : joinPath(folder, checkout);
	}

	private async isFolder(resource: URI): Promise<boolean> {
		try {
			return (await this.fileService.stat(resource)).isDirectory;
		} catch {
			return false;
		}
	}
}
