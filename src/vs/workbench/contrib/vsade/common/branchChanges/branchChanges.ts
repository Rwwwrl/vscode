/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ResourceMap } from '../../../../../base/common/map.js';
import { isEqual } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { RawContextKey } from '../../../../../platform/contextkey/common/contextkey.js';
import { ISCMHistoryItem } from '../../../scm/common/history.js';
import { computeVsadeBranchHistoryItemIds } from '../scmGraph/scmGraph.js';
import { IGitResourceContext, toGitResource } from '../gitResource.js';

export const BRANCH_CHANGES_VIEW_CONTAINER_ID = 'vsade.branchChanges';
export const BRANCH_CHANGES_CHANGES_VIEW_ID = 'vsade.branchChanges.changes';
export const BRANCH_CHANGES_HISTORY_VIEW_ID = 'vsade.branchChanges.history';

/** The scheme of the source of the multi-file diff editor that shows the changes of the view. */
export const BRANCH_CHANGES_MULTI_DIFF_SCHEME = 'vsade-branch-changes';

export const enum BranchChangesCommandId {
	PickBase = 'vsade.branchChanges.pickBase',
	Refresh = 'vsade.branchChanges.refresh',
	SetViewModeList = 'vsade.branchChanges.setViewModeList',
	SetViewModeTree = 'vsade.branchChanges.setViewModeTree',
	OpenAllChanges = 'vsade.branchChanges.openAllChanges',
	ClearCommitSelection = 'vsade.branchChanges.clearCommitSelection',
	PickRepository = 'vsade.branchChanges.pickRepository',
	UnstageSelectedRanges = 'vsade.branchChanges.unstageSelectedRanges',
}

export const enum BranchChangesSettingId {
	/** The ref the branch is compared with; empty to detect it. */
	Base = 'vsade.branchChanges.base',
	/** Whether the committed changes of a diff of all the changes are dimmer than the uncommitted ones. */
	DimCommittedChanges = 'vsade.branchChanges.dimCommittedChanges',
}

export const enum BranchChangesStorageKey {
	/** `{ [repository root]: { [branch ref id]: base ref id } }`, workspace scope. */
	BaseOverrides = 'vsade.branchChanges.baseOverrides',
	/** {@link ViewMode} of the Changes view, workspace scope. */
	ViewMode = 'vsade.branchChanges.viewMode',
	/** The {@link BranchChangesTarget} of the view, workspace scope: absent for all repositories, `auto`, or the root URI of the picked repository. */
	Repository = 'vsade.branchChanges.repository',
}

/**
 * What the view shows: every git repository of Source Control (`all`), the active one (`auto`), or
 * the repository whose root URI (as a string) is `root`.
 */
export type BranchChangesTarget =
	| { readonly kind: 'all' }
	| { readonly kind: 'auto' }
	| { readonly kind: 'repository'; readonly root: string };

const AUTO_TARGET = 'auto';

/** The target stored under {@link BranchChangesStorageKey.Repository}; all repositories when nothing is stored. */
export function parseBranchChangesTarget(stored: string | undefined): BranchChangesTarget {
	if (!stored) {
		return { kind: 'all' };
	}
	return stored === AUTO_TARGET ? { kind: 'auto' } : { kind: 'repository', root: stored };
}

/** The value to store for `target`; undefined to remove the key (all repositories, the default). */
export function serializeBranchChangesTarget(target: BranchChangesTarget): string | undefined {
	switch (target.kind) {
		case 'all': return undefined;
		case 'auto': return AUTO_TARGET;
		case 'repository': return target.root;
	}
}

/** The states of the models of several repositories, in the order one of them makes the view show. */
const STATE_PRIORITY = ['ready', 'loading', 'noBase', 'noHistory'];

/**
 * The state of the view from those of the repositories it shows: ready when one of them is, else
 * loading when one is, else why none can be shown; `none` without repositories.
 */
export function combineBranchChangesStates(states: readonly string[]): string {
	return STATE_PRIORITY.find(state => states.includes(state)) ?? 'none';
}

/**
 * Merges lists that are each sorted newest first into one, newest first: at each step the newest of
 * the heads of the lists, so each list keeps its own order even where its times are not sorted (a
 * rebased commit can be older than its parent). Ties go to the earlier list.
 */
export function mergeBranchCommits<T>(lists: readonly (readonly T[])[], getTimestamp: (item: T) => number | undefined): T[] {
	const result: T[] = [];
	const positions = lists.map(() => 0);
	for (; ;) {
		let next = -1;
		let nextTime = -Infinity;
		lists.forEach((list, index) => {
			if (positions[index] < list.length) {
				const time = getTimestamp(list[positions[index]]) ?? -Infinity;
				if (next === -1 || time > nextTime) {
					next = index;
					nextTime = time;
				}
			}
		});
		if (next === -1) {
			return result;
		}
		result.push(lists[next][positions[next]++]);
	}
}

/**
 * The changes without those of the folders at `roots`: the commits of a submodule show up in its
 * superproject as a change of the submodule's folder (a gitlink), which is no file to diff or search.
 */
export function withoutRepositoryRoots<T extends IBranchChange>(changes: readonly T[], roots: Iterable<URI>): readonly T[] {
	const excluded = new ResourceMap<true>();
	for (const root of roots) {
		excluded.set(root, true);
	}
	return excluded.size && changes.some(change => excluded.has(change.uri)) ? changes.filter(change => !excluded.has(change.uri)) : changes;
}

export const BranchChangesContextKeys = {
	ViewMode: new RawContextKey<'list' | 'tree'>('vsade.branchChanges.viewMode', 'list'),
	HasCommitSelection: new RawContextKey<boolean>('vsade.branchChanges.hasCommitSelection', false),
	/** The {@link BranchChangesState} of the model of the active repository; `none` without a git repository. */
	State: new RawContextKey<string>('vsade.branchChanges.state', 'none'),
	/** How many git repositories the view can show. */
	RepositoryCount: new RawContextKey<number>('vsade.branchChanges.repositoryCount', 0),
	/** Set on a diff editor that shows all the changes of a branch: the file at the merge base ↔ the working tree file. */
	IsWholeBranchDiff: new RawContextKey<boolean>('vsade.branchChanges.isWholeBranchDiff', false),
};

/** A git repository the view can show. */
export interface IBranchChangesRepositoryCandidate {
	readonly id: string;
	/** The root URI of the repository, as a string. */
	readonly root: string;
}

/**
 * The repository the view shows, out of `candidates` (in the order of Source Control): the picked one
 * (`picked` is its root) while it is open; otherwise, as when nothing is picked, the active repository
 * of Source Control, then the first candidate.
 */
export function resolveBranchChangesRepository<T extends IBranchChangesRepositoryCandidate>(candidates: readonly T[], picked: string | undefined, activeId: string | undefined): T | undefined {
	return (picked !== undefined ? candidates.find(candidate => candidate.root === picked) : undefined)
		?? (activeId !== undefined ? candidates.find(candidate => candidate.id === activeId) : undefined)
		?? candidates[0];
}

/** How a file differs between the two sides of the shown changes. */
export const enum BranchChangeStatus {
	Added = 'A',
	Modified = 'M',
	Deleted = 'D',
	Renamed = 'R',
	/** A new file that git does not track yet; only in the changes up to the working tree. */
	Untracked = 'U',
	/** A file with merge conflicts; only in the changes up to the working tree. */
	Conflicted = '!',
}

/** A file changed on the branch. */
export interface IBranchChange {
	readonly status: BranchChangeStatus;
	/** The `file:` resource of the file: its new path when renamed, its old path when deleted. */
	readonly uri: URI;
	/** The `file:` resource of the old path of a renamed file. */
	readonly originalUri?: URI;
}

/**
 * The changes shown by the view:
 * - `all`: from the merge base of the branch to the working tree, uncommitted changes included;
 * - `commits`: those of a range of commits, from `original` (the parent of `oldest`) to `newest`.
 */
export type BranchChangesScope =
	| { readonly kind: 'all'; readonly mergeBase: string }
	| { readonly kind: 'commits'; readonly newest: string; readonly oldest: string; readonly original: string };

/** Where the ref the branch is compared with comes from. */
export const enum BranchChangesBaseSource {
	/** Chosen for this branch with Choose Base. */
	Override = 'override',
	/** The {@link BranchChangesSettingId.Base} setting. */
	Setting = 'setting',
	/** The base branch the git extension detected. */
	Detected = 'detected',
	/** The upstream of the branch, when no base is detected. */
	Upstream = 'upstream',
}

export interface IBranchChangesBase {
	/** A ref that git understands: a ref id such as `refs/remotes/origin/main`, a branch name or a commit. */
	readonly id: string;
	readonly name: string;
	readonly source: BranchChangesBaseSource;
}

export interface IBranchChangesRef {
	readonly id: string;
	readonly name: string;
}

/**
 * The ref the branch is compared with: the one chosen for this branch, then the setting, then the
 * base the git extension detected, then the branch's upstream.
 */
export function resolveBranchChangesBase(candidates: {
	readonly override?: string;
	readonly setting?: string;
	readonly detected?: IBranchChangesRef;
	readonly upstream?: IBranchChangesRef;
}): IBranchChangesBase | undefined {
	const override = candidates.override?.trim();
	if (override) {
		return { id: override, name: toRefName(override), source: BranchChangesBaseSource.Override };
	}
	const setting = candidates.setting?.trim();
	if (setting) {
		return { id: setting, name: toRefName(setting), source: BranchChangesBaseSource.Setting };
	}
	if (candidates.detected) {
		return { id: candidates.detected.id, name: candidates.detected.name, source: BranchChangesBaseSource.Detected };
	}
	if (candidates.upstream) {
		return { id: candidates.upstream.id, name: candidates.upstream.name, source: BranchChangesBaseSource.Upstream };
	}
	return undefined;
}

/** A short name for a ref id: `refs/remotes/origin/main` is `origin/main`. */
export function toRefName(ref: string): string {
	return ref.replace(/^refs\/(?:heads|remotes|tags)\//, '');
}

/** The first 8 characters of a commit id. */
export function toShortCommitId(commitId: string): string {
	return commitId.substring(0, 8);
}

/**
 * The commits of the branch, newest first: those of `items` that are reachable from `head` and not
 * from `mergeBase`. `items` is the log from `head` down to `mergeBase`, which includes the merge base
 * and, when it is a merge commit, the commits it merged.
 */
export function getBranchCommits(items: readonly ISCMHistoryItem[], head: string, mergeBase: string): ISCMHistoryItem[] {
	if (head === mergeBase) {
		return [];
	}

	const branchIds = computeVsadeBranchHistoryItemIds(items, [head], mergeBase);
	return items.filter(item => branchIds.has(item.id));
}

export interface IBranchCommitSelection {
	/** The selected range of commits, newest first, as in `commits`. */
	readonly ids: readonly string[];
	readonly newest: string;
	readonly oldest: string;
	/** The first parent of `oldest`; undefined for the first commit of the repository. */
	readonly oldestParent: string | undefined;
}

/**
 * The contiguous range of `commits` (newest first) that spans the selected commits: selecting
 * commits that are not next to each other selects every commit between them.
 * Undefined when none of the selected commits is in `commits`.
 */
export function resolveCommitSelection(commits: readonly ISCMHistoryItem[], selectedIds: readonly string[]): IBranchCommitSelection | undefined {
	const selected = new Set(selectedIds);
	let first = -1;
	let last = -1;
	commits.forEach((commit, index) => {
		if (selected.has(commit.id)) {
			if (first === -1) {
				first = index;
			}
			last = index;
		}
	});
	if (first === -1) {
		return undefined;
	}

	const range = commits.slice(first, last + 1);
	const oldest = range[range.length - 1];
	return {
		ids: range.map(commit => commit.id),
		newest: range[0].id,
		oldest: oldest.id,
		oldestParent: oldest.parentIds[0],
	};
}

const SHA1_EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const SHA256_EMPTY_TREE = '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321';

/** The id of the empty tree in a repository whose commit ids look like `commitId`. */
export function getEmptyTreeId(commitId: string): string {
	return commitId.length === 64 ? SHA256_EMPTY_TREE : SHA1_EMPTY_TREE;
}

/** A change between two refs, as the git service reports it: no original for an added file, no modified for a deleted one. */
export interface IBranchChangesGitChange {
	readonly uri: URI;
	readonly originalUri: URI | undefined;
	readonly modifiedUri: URI | undefined;
}

/**
 * The changed files, sorted by path: `diff` are the changes between two refs, `untracked` and
 * `conflicted` the files of the working tree that git does not track or that have conflicts,
 * which `git diff` leaves out. A path is listed once, with the status of `diff` when it has one.
 */
export function toBranchChanges(diff: readonly IBranchChangesGitChange[], untracked: readonly URI[] = [], conflicted: readonly URI[] = []): IBranchChange[] {
	const changes = new Map<string, IBranchChange>();
	for (const change of diff) {
		const result = toBranchChange(change);
		if (result && !changes.has(result.uri.toString())) {
			changes.set(result.uri.toString(), result);
		}
	}
	for (const uri of conflicted) {
		if (!changes.has(uri.toString())) {
			changes.set(uri.toString(), { status: BranchChangeStatus.Conflicted, uri });
		}
	}
	for (const uri of untracked) {
		if (!changes.has(uri.toString())) {
			changes.set(uri.toString(), { status: BranchChangeStatus.Untracked, uri });
		}
	}
	return [...changes.values()].sort((a, b) => compareStrings(a.uri.path, b.uri.path));
}

function toBranchChange(change: IBranchChangesGitChange): IBranchChange | undefined {
	if (!change.originalUri && !change.modifiedUri) {
		return undefined;
	}
	if (!change.originalUri) {
		return { status: BranchChangeStatus.Added, uri: change.modifiedUri! };
	}
	if (!change.modifiedUri) {
		return { status: BranchChangeStatus.Deleted, uri: change.originalUri };
	}
	if (!isEqual(change.originalUri, change.modifiedUri)) {
		return { status: BranchChangeStatus.Renamed, uri: change.modifiedUri, originalUri: change.originalUri };
	}
	return { status: BranchChangeStatus.Modified, uri: change.modifiedUri };
}

/** Where the uncommitted changes of a file stand: in the index, in the working tree only, or both. */
export const enum BranchChangeWorkingTreeState {
	/** Every uncommitted change of the file is staged. */
	Staged = 'staged',
	/** Some uncommitted changes of the file are staged, others are not. */
	PartiallyStaged = 'partiallyStaged',
	/** No uncommitted change of the file is staged; also an untracked or conflicted file. */
	Unstaged = 'unstaged',
}

/** A resource group of Source Control, such as the staged changes of the git extension (`index`). */
interface IWorkingTreeGroup {
	readonly id: string;
	readonly resources: readonly { readonly sourceUri: URI }[];
}

/** The ids of the resource groups of the git extension that hold changes that are not staged. */
const UNSTAGED_GROUP_IDS: ReadonlySet<string> = new Set(['workingTree', 'untracked', 'merge']);

/**
 * The state of every file with uncommitted changes, from the resource groups of the git extension's
 * Source Control: `index` holds the staged changes; `workingTree`, `untracked` and `merge` the others.
 */
export function getWorkingTreeStates(groups: readonly IWorkingTreeGroup[]): ResourceMap<BranchChangeWorkingTreeState> {
	const staged: URI[] = [];
	const unstaged: URI[] = [];
	for (const group of groups) {
		const target = group.id === 'index' ? staged : UNSTAGED_GROUP_IDS.has(group.id) ? unstaged : undefined;
		target?.push(...group.resources.map(resource => resource.sourceUri));
	}
	return toWorkingTreeStates(staged, unstaged);
}

/**
 * The state of every file with uncommitted changes: `staged` are the files with changes in the index,
 * `unstaged` those with changes in the working tree only (modified, untracked or conflicted).
 * A file without uncommitted changes has no entry.
 */
export function toWorkingTreeStates(staged: readonly URI[], unstaged: readonly URI[]): ResourceMap<BranchChangeWorkingTreeState> {
	const states = new ResourceMap<BranchChangeWorkingTreeState>();
	for (const uri of staged) {
		states.set(uri, BranchChangeWorkingTreeState.Staged);
	}
	for (const uri of unstaged) {
		states.set(uri, states.has(uri) ? BranchChangeWorkingTreeState.PartiallyStaged : BranchChangeWorkingTreeState.Unstaged);
	}
	return states;
}

/**
 * The state of a folder from those of its files: staged when all of them are, unstaged when none
 * is, partially staged otherwise. Files without uncommitted changes do not count; undefined when
 * no file has any.
 */
export function combineWorkingTreeStates(states: Iterable<BranchChangeWorkingTreeState | undefined>): BranchChangeWorkingTreeState | undefined {
	let staged = false;
	let unstaged = false;
	for (const state of states) {
		staged ||= state === BranchChangeWorkingTreeState.Staged || state === BranchChangeWorkingTreeState.PartiallyStaged;
		unstaged ||= state === BranchChangeWorkingTreeState.Unstaged || state === BranchChangeWorkingTreeState.PartiallyStaged;
	}
	return staged && unstaged ? BranchChangeWorkingTreeState.PartiallyStaged
		: staged ? BranchChangeWorkingTreeState.Staged
			: unstaged ? BranchChangeWorkingTreeState.Unstaged
				: undefined;
}

function compareStrings(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Whether the file of `change` is in the working tree (or, for the changes of commits, at the newest commit). */
export function hasModifiedSide(change: IBranchChange): boolean {
	return change.status !== BranchChangeStatus.Deleted;
}

/** Whether the file of `change` exists on the original side of the shown changes. */
export function hasOriginalSide(change: IBranchChange): boolean {
	return change.status !== BranchChangeStatus.Added && change.status !== BranchChangeStatus.Untracked;
}

export interface IBranchChangeResources {
	/** The original side; undefined when the file did not exist there. */
	readonly original: URI | undefined;
	/** The modified side; undefined when the file was deleted. */
	readonly modified: URI | undefined;
}

/**
 * The documents of the two sides of the diff of `change`: in the `all` scope the file at the merge
 * base and the file in the working tree; in the `commits` scope the file at the parent of the oldest
 * commit and at the newest commit. Their `git:` resources carry a {@link IGitResourceContext}.
 */
export function getBranchChangeResources(change: IBranchChange, scope: BranchChangesScope, root: URI): IBranchChangeResources {
	const originalFile = change.originalUri ?? change.uri;
	if (scope.kind === 'all') {
		const context: IGitResourceContext = { kind: 'base', root: root.fsPath };
		return {
			original: hasOriginalSide(change) ? toGitResource(originalFile, scope.mergeBase, context) : undefined,
			modified: hasModifiedSide(change) ? change.uri : undefined,
		};
	}

	return {
		original: hasOriginalSide(change) ? toGitResource(originalFile, scope.original, { kind: 'commit', root: root.fsPath }) : undefined,
		modified: hasModifiedSide(change)
			? toGitResource(change.uri, scope.newest, { kind: 'commit', root: root.fsPath, ...(scope.oldest !== scope.newest ? { oldest: scope.oldest } : {}) })
			: undefined,
	};
}

/**
 * The two sides of the diff of `change` for a diff editor, which needs both: a missing side is the
 * file in the empty tree, an empty document, so a new file shows as all added and a deleted one as
 * all removed.
 */
export function getBranchChangeDiffResources(change: IBranchChange, scope: BranchChangesScope, root: URI): { readonly original: URI; readonly modified: URI } {
	const resources = getBranchChangeResources(change, scope, root);
	const emptyTree = getEmptyTreeId(scope.kind === 'all' ? scope.mergeBase : scope.newest);
	const context: IGitResourceContext = { kind: scope.kind === 'all' ? 'base' : 'commit', root: root.fsPath };
	return {
		original: resources.original ?? toGitResource(change.originalUri ?? change.uri, emptyTree, context),
		modified: resources.modified ?? toGitResource(change.uri, emptyTree, context),
	};
}

/** The resource a drag of `change` carries: the modified side, or the original side of a deleted file. */
export function getBranchChangeDragResource(change: IBranchChange, scope: BranchChangesScope, root: URI): URI {
	const resources = getBranchChangeResources(change, scope, root);
	return resources.modified ?? resources.original ?? change.uri;
}

/** A short description of `scope` for titles: `Since a1b2c3d4`, `a1b2c3d4` or `a1b2c3d4^..e5f6a7b8`. */
export function describeBranchChangesScope(scope: BranchChangesScope): { readonly kind: 'all'; readonly mergeBase: string } | { readonly kind: 'commit'; readonly commit: string } | { readonly kind: 'range'; readonly range: string } {
	if (scope.kind === 'all') {
		return { kind: 'all', mergeBase: toShortCommitId(scope.mergeBase) };
	}
	if (scope.newest === scope.oldest) {
		return { kind: 'commit', commit: toShortCommitId(scope.newest) };
	}
	return { kind: 'range', range: `${toShortCommitId(scope.oldest)}^..${toShortCommitId(scope.newest)}` };
}

/** The source of the multi-file diff editor of the changes of the repository at `root`. */
export function getBranchChangesMultiDiffSource(root: URI): URI {
	return URI.from({ scheme: BRANCH_CHANGES_MULTI_DIFF_SCHEME, path: root.path, query: JSON.stringify({ root: root.toString() }) });
}

/** The source of the multi-file diff editor of the changes the view shows, of every shown repository. */
export function getBranchChangesViewMultiDiffSource(): URI {
	return URI.from({ scheme: BRANCH_CHANGES_MULTI_DIFF_SCHEME, path: '/', query: JSON.stringify({ view: true }) });
}

/** What a source created by {@link getBranchChangesMultiDiffSource} or {@link getBranchChangesViewMultiDiffSource} shows. */
export type BranchChangesMultiDiffSource =
	| { readonly kind: 'repository'; readonly root: URI }
	| { readonly kind: 'view' };

export function parseBranchChangesMultiDiffSource(source: URI): BranchChangesMultiDiffSource | undefined {
	if (source.scheme !== BRANCH_CHANGES_MULTI_DIFF_SCHEME) {
		return undefined;
	}
	try {
		const { root, view } = JSON.parse(source.query) as { root?: unknown; view?: unknown };
		if (view === true) {
			return { kind: 'view' };
		}
		return typeof root === 'string' ? { kind: 'repository', root: URI.parse(root) } : undefined;
	} catch {
		return undefined;
	}
}
