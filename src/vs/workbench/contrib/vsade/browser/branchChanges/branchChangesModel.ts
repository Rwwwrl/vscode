/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { RunOnceScheduler } from '../../../../../base/common/async.js';
import { structuralEquals } from '../../../../../base/common/equals.js';
import { onUnexpectedError } from '../../../../../base/common/errors.js';
import { LRUCache } from '../../../../../base/common/map.js';
import { Disposable, IDisposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { autorun, derivedOpts, IObservable, ITransaction, observableFromEvent, observableValue, transaction, waitForState } from '../../../../../base/common/observable.js';
import { URI } from '../../../../../base/common/uri.js';
import { ILogService } from '../../../../../platform/log/common/log.js';
import { ISCMHistoryItem, ISCMHistoryItemRef, ISCMHistoryProvider } from '../../../scm/common/history.js';
import { ISCMRepository } from '../../../scm/common/scm.js';
import { BranchChangesBaseSource, BranchChangesScope, BranchChangeWorkingTreeState, getBranchCommits, getWorkingTreeStates, getEmptyTreeId, IBranchChange, IBranchChangesBase, IBranchCommitSelection, resolveBranchChangesBase, resolveCommitSelection, toBranchChanges } from '../../common/branchChanges/branchChanges.js';
import { IBranchChangesGit } from './branchChangesGit.js';

export const enum BranchChangesState {
	/** The branch, its base or its commits are being read. */
	Loading = 'loading',
	/** The repository has no history provider or no commit. */
	NoHistory = 'noHistory',
	/** No base is set, detected or tracked, or it has no common ancestor with the branch. */
	NoBase = 'noBase',
	Ready = 'ready',
}

interface IBranchInputs {
	readonly historyProvider: ISCMHistoryProvider | undefined;
	readonly head: ISCMHistoryItemRef | undefined;
	readonly base: IBranchChangesBase | undefined;
	/** The revision of the base, when the history provider knows it; a change reloads the branch. */
	readonly baseRevision: string | undefined;
}

/** How long changes of the working tree are collected before the changes are read again. */
const WORKING_TREE_REFRESH_DELAY = 300;

/**
 * The changes of the current branch of one repository: its base, merge base and commits, the
 * selected commits and the changed files of either the whole branch or the selected commits.
 * Reads git only while {@link acquire}d; changes in between are read on the next acquire.
 */
export class BranchChangesModel extends Disposable {

	private readonly _head = observableValue<ISCMHistoryItemRef | undefined>(this, undefined);
	/** The branch (or commit, when detached) the changes are those of. */
	readonly head: IObservable<ISCMHistoryItemRef | undefined> = this._head;

	private readonly _base = observableValue<IBranchChangesBase | undefined>(this, undefined);
	/** The ref the branch is compared with. */
	readonly base: IObservable<IBranchChangesBase | undefined> = this._base;

	private readonly _mergeBase = observableValue<string | undefined>(this, undefined);
	readonly mergeBase: IObservable<string | undefined> = this._mergeBase;

	private readonly _commits = observableValue<readonly ISCMHistoryItem[]>(this, []);
	/** The commits of the branch, newest first. */
	readonly commits: IObservable<readonly ISCMHistoryItem[]> = this._commits;

	private readonly _selection = observableValue<IBranchCommitSelection | undefined>(this, undefined);
	/** The selected range of commits; undefined to show the changes of the whole branch. */
	readonly selection: IObservable<IBranchCommitSelection | undefined> = this._selection;

	/** What {@link changes} are the changes of. */
	readonly scope: IObservable<BranchChangesScope | undefined> = derivedOpts<BranchChangesScope | undefined>({ owner: this, equalsFn: structuralEquals }, reader => {
		const mergeBase = this._mergeBase.read(reader);
		if (!mergeBase) {
			return undefined;
		}
		const selection = this._selection.read(reader);
		if (!selection) {
			return { kind: 'all', mergeBase };
		}
		return {
			kind: 'commits',
			newest: selection.newest,
			oldest: selection.oldest,
			original: selection.oldestParent ?? getEmptyTreeId(selection.newest),
		};
	});

	private readonly _changes = observableValue<readonly IBranchChange[]>(this, []);
	/** The changed files of {@link changes}' scope, sorted by path. */
	readonly changes: IObservable<readonly IBranchChange[]> = this._changes;

	/**
	 * Where the uncommitted changes of each file stand, whatever the scope; files without uncommitted
	 * changes have no entry. Read from the resource groups of Source Control, which are current as
	 * soon as it reports a change, unlike the state of the git service.
	 */
	readonly workingTreeStates: IObservable<ReadonlyMap<URI, BranchChangeWorkingTreeState>>;

	private readonly _changesScope = observableValue<BranchChangesScope | undefined>(this, undefined);
	/** The scope {@link changes} belong to; lags behind {@link scope} while they load. */
	readonly changesScope: IObservable<BranchChangesScope | undefined> = this._changesScope;

	private readonly _state = observableValue<BranchChangesState>(this, BranchChangesState.Loading);
	readonly state: IObservable<BranchChangesState> = this._state;

	private readonly _loadingCount = observableValue<number>(this, 0);
	readonly isLoading: IObservable<boolean> = this._loadingCount.map(count => count > 0);

	private readonly _inputs: IObservable<IBranchInputs>;
	private readonly _commitChangesCache = new LRUCache<string, readonly IBranchChange[]>(20);
	private readonly _workingTreeRefresh = this._register(new RunOnceScheduler(() => this.loadChanges(), WORKING_TREE_REFRESH_DELAY));

	private _users = 0;
	private _stale = true;
	private _branchLoad = 0;
	private _changesLoad = 0;

	/** The root of the repository. */
	readonly root: URI;

	constructor(
		readonly repository: ISCMRepository,
		baseOverride: IObservable<string | undefined>,
		baseSetting: IObservable<string>,
		private readonly git: IBranchChangesGit,
		@ILogService private readonly logService: ILogService,
	) {
		super();

		this.root = repository.provider.rootUri!;
		this.workingTreeStates = observableFromEvent(this, repository.provider.onDidChangeResources, () => getWorkingTreeStates(repository.provider.groups));

		this._inputs = derivedOpts<IBranchInputs>({ owner: this, equalsFn: structuralEquals }, reader => {
			const historyProvider = repository.provider.historyProvider.read(reader);
			const head = historyProvider?.historyItemRef.read(reader);
			const detected = historyProvider?.historyItemBaseRef.read(reader);
			const upstream = historyProvider?.historyItemRemoteRef.read(reader);
			const base = head ? resolveBranchChangesBase({
				override: baseOverride.read(reader),
				setting: baseSetting.read(reader),
				detected,
				upstream,
			}) : undefined;
			const baseRevision = base?.id === detected?.id ? detected?.revision : base?.id === upstream?.id ? upstream?.revision : undefined;
			return { historyProvider, head: head && { id: head.id, name: head.name, revision: head.revision }, base, baseRevision };
		});

		this._register(autorun(reader => {
			this._inputs.read(reader);
			this.invalidate(() => this.loadBranch());
		}));

		// A base that is not the detected one or the upstream is not tracked by the history provider
		this._register(autorun(reader => {
			const event = this._inputs.read(reader).historyProvider?.historyItemRefChanges.read(reader);
			const base = this._base.read(undefined);
			if (!event || !base || base.source === BranchChangesBaseSource.Detected || base.source === BranchChangesBaseSource.Upstream) {
				return;
			}
			const refs = [...event.added, ...event.modified, ...event.removed];
			if (refs.some(ref => ref.id === base.id || ref.name === base.id)) {
				this.invalidate(() => this.loadBranch());
			}
		}));

		this._register(autorun(reader => {
			this.scope.read(reader);
			this.invalidate(() => this.loadChanges());
		}));

		this._register(repository.provider.onDidChangeResources(() => {
			if (this.scope.get()?.kind === 'all') {
				this.invalidate(() => this._workingTreeRefresh.schedule());
			}
		}));
	}

	/**
	 * Keeps the model reading git until the returned disposable is disposed. Reads what changed in
	 * the meantime when the first user arrives.
	 */
	acquire(): IDisposable {
		if (this._users++ === 0 && this._stale) {
			this.refresh();
		}
		return toDisposable(() => this._users--);
	}

	/** Reads the branch and its changes again. */
	refresh(): void {
		this._commitChangesCache.clear();
		this._stale = false;
		this.reload();
	}

	private async reload(): Promise<void> {
		const scope = this.scope.get();
		await this.loadBranch();
		// A new scope reads its changes on its own; the same scope does not
		if (this.scope.get() === scope) {
			await this.loadChanges();
		}
	}

	/**
	 * The changes of the whole branch, from its merge base to the working tree, whatever commits
	 * are selected; undefined when the branch has no merge base (no history or no base). Reads git
	 * first when the model is not up to date.
	 */
	async readAllChanges(): Promise<readonly IBranchChange[] | undefined> {
		const user = this.acquire();
		try {
			await waitForState(this.isLoading, loading => !loading);
			const mergeBase = this._mergeBase.get();
			return mergeBase ? await this.readChanges({ kind: 'all', mergeBase }) : undefined;
		} finally {
			user.dispose();
		}
	}

	/**
	 * Shows the changes of the range of commits that spans `ids`, or of the whole branch when
	 * `ids` is empty. Returns the selected range.
	 */
	selectCommits(ids: readonly string[], tx?: ITransaction): IBranchCommitSelection | undefined {
		const selection = resolveCommitSelection(this._commits.get(), ids);
		this._selection.set(selection, tx);
		return selection;
	}

	private invalidate(load: () => void): void {
		if (this._users > 0) {
			load();
		} else {
			this._stale = true;
		}
	}

	private async loadBranch(): Promise<void> {
		const id = ++this._branchLoad;
		const { historyProvider, head, base } = this._inputs.get();
		this._loadingCount.set(this._loadingCount.get() + 1, undefined);
		try {
			if (!historyProvider || !head?.revision) {
				this.setBranch(head, base, undefined, [], historyProvider ? BranchChangesState.NoHistory : BranchChangesState.Loading);
				return;
			}
			if (!base) {
				this.setBranch(head, undefined, undefined, [], BranchChangesState.NoBase);
				return;
			}

			const mergeBase = await historyProvider.resolveHistoryItemRefsCommonAncestor([head.revision, base.id]);
			if (id !== this._branchLoad) {
				return;
			}
			if (!mergeBase) {
				this.setBranch(head, base, undefined, [], BranchChangesState.NoBase);
				return;
			}

			const items = mergeBase === head.revision ? [] : await historyProvider.provideHistoryItems({ historyItemRefs: [head.revision], limit: { id: mergeBase } }) ?? [];
			if (id !== this._branchLoad) {
				return;
			}
			this.setBranch(head, base, mergeBase, getBranchCommits(items, head.revision, mergeBase), BranchChangesState.Ready);
		} catch (error) {
			if (id === this._branchLoad) {
				this.logService.error('[BranchChanges] Could not read the branch', error);
				this.setBranch(head, base, undefined, [], BranchChangesState.NoHistory);
			}
		} finally {
			this._loadingCount.set(this._loadingCount.get() - 1, undefined);
		}
	}

	private setBranch(head: ISCMHistoryItemRef | undefined, base: IBranchChangesBase | undefined, mergeBase: string | undefined, commits: readonly ISCMHistoryItem[], state: BranchChangesState): void {
		transaction(tx => {
			this._head.set(head, tx);
			this._base.set(base, tx);
			this._mergeBase.set(mergeBase, tx);
			this._commits.set(commits, tx);
			// Commits that are gone (amended, rebased) leave the selection; a selection whose commits are all gone shows the whole branch
			const selectedIds = this._selection.get()?.ids ?? [];
			this._selection.set(selectedIds.length ? resolveCommitSelection(commits, selectedIds) : undefined, tx);
			this._state.set(state, tx);
			if (!mergeBase) {
				this._changes.set([], tx);
				this._changesScope.set(undefined, tx);
			}
		});
	}

	private async loadChanges(): Promise<void> {
		const id = ++this._changesLoad;
		const scope = this.scope.get();
		if (!scope) {
			return;
		}

		this._loadingCount.set(this._loadingCount.get() + 1, undefined);
		try {
			const changes = await this.readChanges(scope);
			if (id === this._changesLoad) {
				transaction(tx => {
					this._changes.set(changes, tx);
					this._changesScope.set(scope, tx);
				});
			}
		} catch (error) {
			onUnexpectedError(error);
		} finally {
			this._loadingCount.set(this._loadingCount.get() - 1, undefined);
		}
	}

	private async readChanges(scope: BranchChangesScope): Promise<readonly IBranchChange[]> {
		if (scope.kind === 'all') {
			const [diff, extras] = await Promise.all([
				this.git.diffWithWorkingTree(this.root, scope.mergeBase),
				this.git.getWorkingTreeExtras(this.root),
			]);
			return toBranchChanges(diff, extras.untracked, extras.conflicted);
		}

		// The changes between two commits never change
		const key = `${scope.original}..${scope.newest}`;
		const cached = this._commitChangesCache.get(key);
		if (cached) {
			return cached;
		}
		const changes = toBranchChanges(await this.git.diffBetween(this.root, scope.original, scope.newest));
		this._commitChangesCache.set(key, changes);
		return changes;
	}
}
