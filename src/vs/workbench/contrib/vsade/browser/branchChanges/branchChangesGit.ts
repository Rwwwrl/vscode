/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { isEqual } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IGitRepository, IGitService } from '../../../git/common/gitService.js';
import { IBranchChangesGitChange } from '../../common/branchChanges/branchChanges.js';

/** What `git diff` leaves out of the changes up to the working tree. */
export interface IBranchChangesWorkingTreeExtras {
	readonly untracked: readonly URI[];
	readonly conflicted: readonly URI[];
}

/**
 * The git calls of the Branch Changes view that the SCM history provider does not offer, made
 * through the workbench's git service. Kept in one place: the service is young and changes often.
 */
export interface IBranchChangesGit {
	/** The changes from `ref` to the working tree (`git diff <ref>`), untracked files excluded. */
	diffWithWorkingTree(root: URI, ref: string): Promise<readonly IBranchChangesGitChange[]>;
	/** The changes from `ref1` to `ref2` (`git diff ref1...ref2`). */
	diffBetween(root: URI, ref1: string, ref2: string): Promise<readonly IBranchChangesGitChange[]>;
	/** The untracked and conflicted files of the working tree. */
	getWorkingTreeExtras(root: URI): Promise<IBranchChangesWorkingTreeExtras>;
}

export class BranchChangesGit implements IBranchChangesGit {

	constructor(@IGitService private readonly gitService: IGitService) { }

	async diffWithWorkingTree(root: URI, ref: string): Promise<readonly IBranchChangesGitChange[]> {
		const repository = await this.getRepository(root);
		return repository ? repository.diffBetweenWithStats2(ref) : [];
	}

	async diffBetween(root: URI, ref1: string, ref2: string): Promise<readonly IBranchChangesGitChange[]> {
		const repository = await this.getRepository(root);
		return repository ? repository.diffBetweenWithStats(ref1, ref2) : [];
	}

	async getWorkingTreeExtras(root: URI): Promise<IBranchChangesWorkingTreeExtras> {
		const repository = await this.getRepository(root);
		if (!repository) {
			return { untracked: [], conflicted: [] };
		}

		const state = repository.state.get();
		// With `git.untrackedChanges` set to `mixed` untracked files are working tree changes without an original
		const untracked = [...state.untrackedChanges, ...state.workingTreeChanges.filter(change => !change.originalUri)];
		return {
			untracked: untracked.map(change => change.uri),
			conflicted: state.mergeChanges.map(change => change.uri),
		};
	}

	/**
	 * The open repository at `root`. Opening a repository replaces (and disposes) the instance
	 * other callers hold, so an open one is reused, and none is kept between calls.
	 */
	private async getRepository(root: URI): Promise<IGitRepository | undefined> {
		for (const repository of this.gitService.repositories) {
			if (isEqual(repository.rootUri, root)) {
				return repository;
			}
		}
		return this.gitService.openRepository(root);
	}
}
