/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ISCMHistoryItem, ISCMHistoryItemViewModel, ISCMHistoryProvider } from '../../../scm/common/history.js';

export const enum ScmGraphSettingId {
	DimOtherCommits = 'vsade.scm.graph.dimOtherCommits',
}

/**
 * Ids of the commits that belong to the current branch: reachable from one of
 * `headRevisions` (the branch and its remote) and not from `baseRevision` (the
 * base branch), walking only the loaded `items`.
 *
 * Empty when there is no base, or when the base or every head is not loaded:
 * without both ends the branch cannot be told apart from the base.
 */
export function computeVsadeBranchHistoryItemIds(items: readonly ISCMHistoryItem[], headRevisions: readonly (string | undefined)[], baseRevision: string | undefined): Set<string> {
	const itemsById = new Map(items.map(item => [item.id, item]));
	const heads = headRevisions.filter((revision): revision is string => !!revision && itemsById.has(revision));
	if (!baseRevision || !itemsById.has(baseRevision) || heads.length === 0) {
		return new Set();
	}

	const reachable = (start: readonly string[]): Set<string> => {
		const visited = new Set<string>();
		const stack = [...start];
		while (stack.length > 0) {
			const id = stack.pop()!;
			const item = itemsById.get(id);
			if (!item || visited.has(id)) {
				continue;
			}
			visited.add(id);
			stack.push(...item.parentIds);
		}
		return visited;
	};

	const fromBase = reachable([baseRevision]);
	const result = new Set<string>();
	for (const id of reachable(heads)) {
		if (!fromBase.has(id)) {
			result.add(id);
		}
	}
	return result;
}

let dimOtherCommits = true;

/**
 * Turns dimming of the commits outside the current branch on or off. Kept in sync with
 * {@link ScmGraphSettingId.DimOtherCommits} by the contribution.
 */
export function setVsadeDimOtherCommits(enabled: boolean): void {
	dimOtherCommits = enabled;
}

const otherHistoryItems = new WeakSet<ISCMHistoryItemViewModel>();

/**
 * Marks the commits of the Graph view that are not on the current branch, so the
 * renderer can dim them. Marks nothing when the branch has no commits of its own.
 */
export function markVsadeBranchHistoryItems(viewModels: readonly ISCMHistoryItemViewModel[], historyProvider: ISCMHistoryProvider): void {
	if (!dimOtherCommits) {
		return;
	}

	const commits = viewModels.filter(viewModel => viewModel.kind === 'HEAD' || viewModel.kind === 'node');
	const branchIds = computeVsadeBranchHistoryItemIds(
		commits.map(viewModel => viewModel.historyItem),
		[historyProvider.historyItemRef.get()?.revision, historyProvider.historyItemRemoteRef.get()?.revision],
		historyProvider.historyItemBaseRef.get()?.revision);
	if (branchIds.size === 0) {
		return;
	}

	for (const viewModel of commits) {
		if (!branchIds.has(viewModel.historyItem.id)) {
			otherHistoryItems.add(viewModel);
		}
	}
}

/**
 * Whether this commit of the Graph view is outside the current branch and shown dimmed.
 */
export function isVsadeOtherHistoryItem(viewModel: ISCMHistoryItemViewModel): boolean {
	return otherHistoryItems.has(viewModel);
}
