/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { Emitter } from '../../../../../../base/common/event.js';
import { DisposableStore } from '../../../../../../base/common/lifecycle.js';
import { autorun, constObservable, IObservable, ISettableObservable, observableValue, waitForState } from '../../../../../../base/common/observable.js';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { NullLogService } from '../../../../../../platform/log/common/log.js';
import { ISCMHistoryItem, ISCMHistoryItemRef, ISCMHistoryItemRefsChangeEvent, ISCMHistoryOptions, ISCMHistoryProvider } from '../../../../scm/common/history.js';
import { ISCMRepository } from '../../../../scm/common/scm.js';
import { BranchChangesScope, IBranchChangesGitChange } from '../../../common/branchChanges/branchChanges.js';
import { IBranchChangesGit, IBranchChangesWorkingTreeExtras } from '../../../browser/branchChanges/branchChangesGit.js';
import { BranchChangesModel, BranchChangesState } from '../../../browser/branchChanges/branchChangesModel.js';

const root = URI.file('/repo');
const file = (path: string) => URI.joinPath(root, path);

function item(id: string, ...parentIds: string[]): ISCMHistoryItem {
	return { id, parentIds, subject: id, message: id };
}

class TestHistoryProvider implements Pick<ISCMHistoryProvider, 'historyItemRef' | 'historyItemRemoteRef' | 'historyItemBaseRef' | 'historyItemRefChanges' | 'resolveHistoryItemRefsCommonAncestor' | 'provideHistoryItems'> {
	readonly historyItemRef: ISettableObservable<ISCMHistoryItemRef | undefined> = observableValue<ISCMHistoryItemRef | undefined>(this, { id: 'refs/heads/feature', name: 'feature', revision: 'c3' });
	readonly historyItemRemoteRef: ISettableObservable<ISCMHistoryItemRef | undefined> = observableValue<ISCMHistoryItemRef | undefined>(this, undefined);
	readonly historyItemBaseRef: ISettableObservable<ISCMHistoryItemRef | undefined> = observableValue<ISCMHistoryItemRef | undefined>(this, { id: 'refs/remotes/origin/main', name: 'origin/main', revision: 'm1' });
	readonly historyItemRefChanges: IObservable<ISCMHistoryItemRefsChangeEvent> = constObservable({ added: [], modified: [], removed: [], silent: false });

	readonly calls: string[] = [];
	log: ISCMHistoryItem[] = [item('c3', 'c2'), item('c2', 'c1'), item('c1', 'm0'), item('m0')];

	async resolveHistoryItemRefsCommonAncestor(refs: string[]): Promise<string | undefined> {
		this.calls.push(`merge-base ${refs.join(' ')}`);
		return 'm0';
	}

	async provideHistoryItems(options: ISCMHistoryOptions): Promise<ISCMHistoryItem[]> {
		this.calls.push(`log ${options.historyItemRefs?.join(' ')}`);
		return this.log;
	}
}

class TestGit implements IBranchChangesGit {
	readonly calls: string[] = [];

	async diffWithWorkingTree(_root: URI, ref: string): Promise<readonly IBranchChangesGitChange[]> {
		this.calls.push(`diff ${ref}`);
		return [{ uri: file('a.ts'), originalUri: file('a.ts'), modifiedUri: file('a.ts') }];
	}

	async diffBetween(_root: URI, ref1: string, ref2: string): Promise<readonly IBranchChangesGitChange[]> {
		this.calls.push(`diff ${ref1}...${ref2}`);
		return [{ uri: file(`${ref2}.ts`), originalUri: undefined, modifiedUri: file(`${ref2}.ts`) }];
	}

	async getWorkingTreeExtras(): Promise<IBranchChangesWorkingTreeExtras> {
		return { untracked: [file('new.ts')], conflicted: [] };
	}
}

interface ITestGroup {
	readonly id: string;
	readonly resources: readonly { readonly sourceUri: URI }[];
}

suite('Branch changes model', () => {

	const store = ensureNoDisposablesAreLeakedInTestSuite();

	function createModel(historyProvider: TestHistoryProvider, git: TestGit, disposables: DisposableStore) {
		const onDidChangeResources = disposables.add(new Emitter<void>());
		const provider = { providerId: 'git', rootUri: root, historyProvider: constObservable(historyProvider), onDidChangeResources: onDidChangeResources.event, groups: [] as ITestGroup[] };
		const repository = { id: 'repo', provider } as unknown as ISCMRepository;
		const model = disposables.add(new BranchChangesModel(repository, constObservable(undefined), constObservable(''), git, new NullLogService()));
		/** Sets the resource groups of Source Control, by group id, and reports the change as Source Control does. */
		const setGroups = (groups: Record<string, string[]>) => {
			provider.groups = Object.entries(groups).map(([id, paths]) => ({ id, resources: paths.map(path => ({ sourceUri: file(path) })) }));
			onDidChangeResources.fire();
		};
		return { model, setGroups };
	}

	function snapshot(model: BranchChangesModel) {
		return {
			state: model.state.get(),
			base: model.base.get()?.name,
			mergeBase: model.mergeBase.get(),
			commits: model.commits.get().map(commit => commit.id),
			changes: model.changes.get().map(change => `${change.status} ${change.uri.path}`),
		};
	}

	const loaded = (model: BranchChangesModel, scope: (scope: BranchChangesScope | undefined) => boolean) =>
		waitForState(model.changesScope, scope).then(() => waitForState(model.isLoading, loading => !loading));

	test('reads nothing until acquired, then the branch and its changes up to the working tree', async () => {
		const disposables = store.add(new DisposableStore());
		const historyProvider = new TestHistoryProvider();
		const git = new TestGit();
		const { model } = createModel(historyProvider, git, disposables);

		const before = [...historyProvider.calls, ...git.calls];
		disposables.add(model.acquire());
		await loaded(model, scope => scope?.kind === 'all');

		assert.deepStrictEqual({ before, calls: [...historyProvider.calls, ...git.calls], model: snapshot(model) }, {
			before: [],
			calls: ['merge-base c3 refs/remotes/origin/main', 'log c3', 'diff m0'],
			model: {
				state: BranchChangesState.Ready,
				base: 'origin/main',
				mergeBase: 'm0',
				commits: ['c3', 'c2', 'c1'],
				changes: ['M /repo/a.ts', 'U /repo/new.ts'],
			},
		});
	});

	test('shows the changes of the selected range of commits', async () => {
		const disposables = store.add(new DisposableStore());
		const historyProvider = new TestHistoryProvider();
		const git = new TestGit();
		const { model } = createModel(historyProvider, git, disposables);
		disposables.add(model.acquire());
		await loaded(model, scope => scope?.kind === 'all');

		const selection = model.selectCommits(['c3', 'c1']);
		await loaded(model, scope => scope?.kind === 'commits');
		const range = { scope: model.changesScope.get(), changes: snapshot(model).changes };

		model.selectCommits([]);
		await loaded(model, scope => scope?.kind === 'all');

		assert.deepStrictEqual({ selection, range, gitCalls: git.calls }, {
			selection: { ids: ['c3', 'c2', 'c1'], newest: 'c3', oldest: 'c1', oldestParent: 'm0' },
			range: { scope: { kind: 'commits', newest: 'c3', oldest: 'c1', original: 'm0' }, changes: ['A /repo/c3.ts'] },
			gitCalls: ['diff m0', 'diff m0...c3', 'diff m0'],
		});
	});

	test('reads the changes of the whole branch on request, whatever commits are selected', async () => {
		const disposables = store.add(new DisposableStore());
		const historyProvider = new TestHistoryProvider();
		const git = new TestGit();
		const { model } = createModel(historyProvider, git, disposables);
		const paths = (changes: readonly { readonly uri: URI }[] | undefined) => changes?.map(change => change.uri.path);

		// Not acquired: it reads the branch first
		const unread = paths(await model.readAllChanges());

		disposables.add(model.acquire());
		model.selectCommits(['c3']);
		await loaded(model, scope => scope?.kind === 'commits');
		const withSelection = paths(await model.readAllChanges());

		assert.deepStrictEqual({ unread, withSelection, shown: snapshot(model).changes }, {
			unread: ['/repo/a.ts', '/repo/new.ts'],
			withSelection: ['/repo/a.ts', '/repo/new.ts'],
			shown: ['A /repo/c3.ts'],
		});
	});

	test('follows where the uncommitted changes of the files stand, whatever commits are selected', async () => {
		const disposables = store.add(new DisposableStore());
		const { model, setGroups } = createModel(new TestHistoryProvider(), new TestGit(), disposables);
		const states = () => [...model.workingTreeStates.get()].map(([uri, state]) => `${state} ${uri.path}`);
		disposables.add(autorun(reader => { model.workingTreeStates.read(reader); }));
		disposables.add(model.acquire());
		setGroups({ index: ['a.ts', 'b.ts'], workingTree: ['a.ts'], untracked: ['new.ts'], other: ['c.ts'] });
		await loaded(model, scope => scope?.kind === 'all');
		const all = states();

		model.selectCommits(['c3']);
		await loaded(model, scope => scope?.kind === 'commits');
		const commits = states();

		setGroups({ index: ['a.ts', 'new.ts'] });

		assert.deepStrictEqual({ all, commits, updated: states() }, {
			all: ['partiallyStaged /repo/a.ts', 'staged /repo/b.ts', 'unstaged /repo/new.ts'],
			commits: ['partiallyStaged /repo/a.ts', 'staged /repo/b.ts', 'unstaged /repo/new.ts'],
			updated: ['staged /repo/a.ts', 'staged /repo/new.ts'],
		});
	});

	test('reads no changes of the whole branch without a base', async () => {
		const disposables = store.add(new DisposableStore());
		const historyProvider = new TestHistoryProvider();
		historyProvider.historyItemBaseRef.set(undefined, undefined);
		const { model } = createModel(historyProvider, new TestGit(), disposables);

		assert.deepStrictEqual({ changes: await model.readAllChanges(), state: model.state.get() }, { changes: undefined, state: BranchChangesState.NoBase });
	});

	test('has no base when none is set, detected or tracked', async () => {
		const disposables = store.add(new DisposableStore());
		const historyProvider = new TestHistoryProvider();
		historyProvider.historyItemBaseRef.set(undefined, undefined);
		const git = new TestGit();
		const { model } = createModel(historyProvider, git, disposables);
		disposables.add(model.acquire());
		await waitForState(model.state, state => state === BranchChangesState.NoBase);

		assert.deepStrictEqual({ calls: [...historyProvider.calls, ...git.calls], model: snapshot(model) }, {
			calls: [],
			model: { state: BranchChangesState.NoBase, base: undefined, mergeBase: undefined, commits: [], changes: [] },
		});
	});
});
