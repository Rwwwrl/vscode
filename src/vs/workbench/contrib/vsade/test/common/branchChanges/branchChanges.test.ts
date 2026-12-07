/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { ISCMHistoryItem } from '../../../../scm/common/history.js';
import { BranchChangesMultiDiffSource, BranchChangesScope, BranchChangeStatus, combineBranchChangesStates, getBranchChangesViewMultiDiffSource, mergeBranchCommits, parseBranchChangesTarget, serializeBranchChangesTarget, withoutRepositoryRoots, BranchChangeWorkingTreeState, combineWorkingTreeStates, describeBranchChangesScope, getBranchChangeDiffResources, getBranchChangeDragResource, getBranchChangeResources, getBranchChangesMultiDiffSource, getBranchCommits, getEmptyTreeId, IBranchChange, parseBranchChangesMultiDiffSource, resolveBranchChangesBase, resolveBranchChangesRepository, resolveCommitSelection, toBranchChanges, toRefName, getWorkingTreeStates, toWorkingTreeStates } from '../../../common/branchChanges/branchChanges.js';
import { parseGitResource } from '../../../common/gitResource.js';

function describeSource(source: BranchChangesMultiDiffSource | undefined): string | undefined {
	return source && (source.kind === 'view' ? 'view' : `repository ${source.root.toString()}`);
}

function item(id: string, ...parentIds: string[]): ISCMHistoryItem {
	return { id, parentIds, subject: id, message: id };
}

const root = URI.file('/repo');
const file = (path: string) => URI.joinPath(root, path);

/** A readable form of a side of a diff: `file:path` or `ref:path {context}`. */
function describe(resource: URI | undefined): string | undefined {
	if (!resource) {
		return undefined;
	}
	const git = parseGitResource(resource);
	if (!git) {
		return `${resource.scheme}:${resource.path}`;
	}
	const context = git.context ? ` ${git.context.kind}${git.context.oldest ? ` from ${git.context.oldest}` : ''}` : '';
	return `${git.ref}:${git.file.path}${context}`;
}

suite('Branch changes', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('tells where the uncommitted changes of files and folders stand', () => {
		const uri = (path: string) => URI.file(`/repo/${path}`);
		const states = toWorkingTreeStates([uri('staged.ts'), uri('both.ts')], [uri('both.ts'), uri('unstaged.ts')]);
		assert.deepStrictEqual({
			files: [...states].map(([file, state]) => `${state} ${file.path}`),
			committedOnly: states.get(uri('committed.ts')),
			fromGroups: [...getWorkingTreeStates([
				{ id: 'index', resources: [{ sourceUri: uri('staged.ts') }, { sourceUri: uri('both.ts') }] },
				{ id: 'workingTree', resources: [{ sourceUri: uri('both.ts') }] },
				{ id: 'untracked', resources: [{ sourceUri: uri('new.ts') }] },
				{ id: 'merge', resources: [{ sourceUri: uri('conflict.ts') }] },
				{ id: 'other', resources: [{ sourceUri: uri('other.ts') }] },
			])].map(([file, state]) => `${state} ${file.path}`),
			folders: {
				empty: combineWorkingTreeStates([]),
				committedOnly: combineWorkingTreeStates([undefined, undefined]),
				staged: combineWorkingTreeStates([BranchChangeWorkingTreeState.Staged, undefined, BranchChangeWorkingTreeState.Staged]),
				unstaged: combineWorkingTreeStates([BranchChangeWorkingTreeState.Unstaged, undefined]),
				mixed: combineWorkingTreeStates([BranchChangeWorkingTreeState.Staged, BranchChangeWorkingTreeState.Unstaged]),
				partial: combineWorkingTreeStates([BranchChangeWorkingTreeState.Staged, BranchChangeWorkingTreeState.PartiallyStaged]),
			},
		}, {
			files: ['staged /repo/staged.ts', 'partiallyStaged /repo/both.ts', 'unstaged /repo/unstaged.ts'],
			committedOnly: undefined,
			fromGroups: ['staged /repo/staged.ts', 'partiallyStaged /repo/both.ts', 'unstaged /repo/new.ts', 'unstaged /repo/conflict.ts'],
			folders: { empty: undefined, committedOnly: undefined, staged: BranchChangeWorkingTreeState.Staged, unstaged: BranchChangeWorkingTreeState.Unstaged, mixed: BranchChangeWorkingTreeState.PartiallyStaged, partial: BranchChangeWorkingTreeState.PartiallyStaged },
		});
	});

	test('resolves the base the branch is compared with', () => {
		const detected = { id: 'refs/remotes/origin/main', name: 'origin/main' };
		const upstream = { id: 'refs/remotes/origin/feature', name: 'origin/feature' };
		assert.deepStrictEqual({
			override: resolveBranchChangesBase({ override: 'refs/heads/develop', setting: 'origin/next', detected, upstream }),
			setting: resolveBranchChangesBase({ override: ' ', setting: ' origin/next ', detected, upstream }),
			detected: resolveBranchChangesBase({ setting: '', detected, upstream }),
			upstream: resolveBranchChangesBase({ upstream }),
			none: resolveBranchChangesBase({}),
			names: [toRefName('refs/heads/a/b'), toRefName('refs/remotes/origin/main'), toRefName('refs/tags/v1'), toRefName('main')],
		}, {
			override: { id: 'refs/heads/develop', name: 'develop', source: 'override' },
			setting: { id: 'origin/next', name: 'origin/next', source: 'setting' },
			detected: { id: 'refs/remotes/origin/main', name: 'origin/main', source: 'detected' },
			upstream: { id: 'refs/remotes/origin/feature', name: 'origin/feature', source: 'upstream' },
			none: undefined,
			names: ['a/b', 'origin/main', 'v1', 'main'],
		});
	});

	test('finds the commits of the branch in the log down to the merge base', () => {
		// b3 - m (merged develop d2) - b1 over d2 - d1 - d0; merge base d2, whose log also brings d1
		const log = [item('b3', 'm'), item('m', 'b1', 'd2'), item('d2', 'd1'), item('b1', 'd1'), item('d1', 'd0')];
		const ids = (items: ISCMHistoryItem[]) => items.map(item => item.id);
		assert.deepStrictEqual({
			branch: ids(getBranchCommits(log, 'b3', 'd2')),
			onBase: ids(getBranchCommits([item('d2', 'd1')], 'd2', 'd2')),
		}, {
			branch: ['b3', 'm', 'b1'],
			onBase: [],
		});
	});

	test('widens a commit selection to a contiguous range', () => {
		const commits = [item('c4', 'c3'), item('c3', 'c2'), item('c2', 'c1'), item('c1')];
		assert.deepStrictEqual({
			one: resolveCommitSelection(commits, ['c3']),
			apart: resolveCommitSelection(commits, ['c2', 'c4']),
			first: resolveCommitSelection(commits, ['c1']),
			gone: resolveCommitSelection(commits, ['x']),
			partlyGone: resolveCommitSelection(commits, ['x', 'c2']),
			none: resolveCommitSelection(commits, []),
		}, {
			one: { ids: ['c3'], newest: 'c3', oldest: 'c3', oldestParent: 'c2' },
			apart: { ids: ['c4', 'c3', 'c2'], newest: 'c4', oldest: 'c2', oldestParent: 'c1' },
			first: { ids: ['c1'], newest: 'c1', oldest: 'c1', oldestParent: undefined },
			gone: undefined,
			partlyGone: { ids: ['c2'], newest: 'c2', oldest: 'c2', oldestParent: 'c1' },
			none: undefined,
		});
	});

	test('maps the changes of git to the changed files', () => {
		const changes = toBranchChanges([
			{ uri: file('b.ts'), originalUri: file('b.ts'), modifiedUri: file('b.ts') },
			{ uri: file('a/new.ts'), originalUri: undefined, modifiedUri: file('a/new.ts') },
			{ uri: file('gone.ts'), originalUri: file('gone.ts'), modifiedUri: undefined },
			{ uri: file('renamed.ts'), originalUri: file('old.ts'), modifiedUri: file('renamed.ts') },
			{ uri: file('conflict.ts'), originalUri: file('conflict.ts'), modifiedUri: file('conflict.ts') },
		], [file('untracked.ts'), file('b.ts')], [file('conflict.ts'), file('other-conflict.ts')]);
		assert.deepStrictEqual(changes.map(change => ({ status: change.status, path: change.uri.path, original: change.originalUri?.path })), [
			{ status: 'A', path: '/repo/a/new.ts', original: undefined },
			{ status: 'M', path: '/repo/b.ts', original: undefined },
			{ status: 'M', path: '/repo/conflict.ts', original: undefined },
			{ status: 'D', path: '/repo/gone.ts', original: undefined },
			{ status: '!', path: '/repo/other-conflict.ts', original: undefined },
			{ status: 'R', path: '/repo/renamed.ts', original: '/repo/old.ts' },
			{ status: 'U', path: '/repo/untracked.ts', original: undefined },
		]);
	});

	test('builds the sides of the diff of a change', () => {
		const all: BranchChangesScope = { kind: 'all', mergeBase: 'base' };
		const commit: BranchChangesScope = { kind: 'commits', newest: 'c2', oldest: 'c2', original: 'c1' };
		const range: BranchChangesScope = { kind: 'commits', newest: 'c4', oldest: 'c2', original: 'c1' };
		const modified: IBranchChange = { status: BranchChangeStatus.Modified, uri: file('m.ts') };
		const added: IBranchChange = { status: BranchChangeStatus.Added, uri: file('a.ts') };
		const deleted: IBranchChange = { status: BranchChangeStatus.Deleted, uri: file('d.ts') };
		const renamed: IBranchChange = { status: BranchChangeStatus.Renamed, uri: file('r.ts'), originalUri: file('old.ts') };
		const sides = (change: IBranchChange, scope: BranchChangesScope) => {
			const { original, modified } = getBranchChangeResources(change, scope, root);
			return `${describe(original)} -> ${describe(modified)} (drag ${describe(getBranchChangeDragResource(change, scope, root))})`;
		};
		const diffSides = (change: IBranchChange, scope: BranchChangesScope) => {
			const { original, modified } = getBranchChangeDiffResources(change, scope, root);
			return `${describe(original)} -> ${describe(modified)}`;
		};
		const emptyTree = getEmptyTreeId('base');
		assert.deepStrictEqual({
			allModified: sides(modified, all),
			allAdded: sides(added, all),
			allDeleted: sides(deleted, all),
			allRenamed: sides(renamed, all),
			commitModified: sides(modified, commit),
			rangeModified: sides(modified, range),
			rangeDeleted: sides(deleted, range),
			diffAdded: diffSides(added, all),
			diffDeleted: diffSides(deleted, commit),
		}, {
			allModified: 'base:/repo/m.ts base -> file:/repo/m.ts (drag file:/repo/m.ts)',
			allAdded: 'undefined -> file:/repo/a.ts (drag file:/repo/a.ts)',
			allDeleted: 'base:/repo/d.ts base -> undefined (drag base:/repo/d.ts base)',
			allRenamed: 'base:/repo/old.ts base -> file:/repo/r.ts (drag file:/repo/r.ts)',
			commitModified: 'c1:/repo/m.ts commit -> c2:/repo/m.ts commit (drag c2:/repo/m.ts commit)',
			rangeModified: 'c1:/repo/m.ts commit -> c4:/repo/m.ts commit from c2 (drag c4:/repo/m.ts commit from c2)',
			rangeDeleted: 'c1:/repo/d.ts commit -> undefined (drag c1:/repo/d.ts commit)',
			diffAdded: `${emptyTree}:/repo/a.ts base -> file:/repo/a.ts`,
			diffDeleted: `c1:/repo/d.ts commit -> ${emptyTree}:/repo/d.ts commit`,
		});
	});

	test('describes the scope and round-trips the multi-diff source', () => {
		const source = getBranchChangesMultiDiffSource(root);
		assert.deepStrictEqual({
			all: describeBranchChangesScope({ kind: 'all', mergeBase: '0123456789abcdef' }),
			commit: describeBranchChangesScope({ kind: 'commits', newest: 'a1b2c3d4e5', oldest: 'a1b2c3d4e5', original: 'x' }),
			range: describeBranchChangesScope({ kind: 'commits', newest: 'e5f6a7b8c9', oldest: 'a1b2c3d4e5', original: 'x' }),
			emptyTrees: [getEmptyTreeId('a'.repeat(40)), getEmptyTreeId('a'.repeat(64))],
			source: describeSource(parseBranchChangesMultiDiffSource(source)),
			viewSource: describeSource(parseBranchChangesMultiDiffSource(getBranchChangesViewMultiDiffSource())),
			notASource: parseBranchChangesMultiDiffSource(root),
		}, {
			all: { kind: 'all', mergeBase: '01234567' },
			commit: { kind: 'commit', commit: 'a1b2c3d4' },
			range: { kind: 'range', range: 'a1b2c3d4^..e5f6a7b8' },
			emptyTrees: ['4b825dc642cb6eb9a060e54bf8d69288fbee4904', '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321'],
			source: `repository ${root.toString()}`,
			viewSource: 'view',
			notASource: undefined,
		});
	});

	test('resolves the repository to show: the picked one while open, then the active one, then the first', () => {
		const candidates = [{ id: 'app', root: 'file:///app' }, { id: 'enterprise', root: 'file:///app/enterprise' }, { id: 'cvat', root: 'file:///app/enterprise/cvat' }];
		const resolve = (picked: string | undefined, activeId: string | undefined, from = candidates) => resolveBranchChangesRepository(from, picked, activeId)?.id;
		assert.deepStrictEqual({
			picked: resolve('file:///app/enterprise/cvat', 'enterprise'),
			pickedNotOpen: resolve('file:///other', 'enterprise'),
			auto: resolve(undefined, 'enterprise'),
			autoWithActiveNotCandidate: resolve(undefined, 'svn'),
			autoWithoutActive: resolve(undefined, undefined),
			none: resolve('file:///app', 'app', []),
		}, {
			picked: 'cvat',
			pickedNotOpen: 'enterprise',
			auto: 'enterprise',
			autoWithActiveNotCandidate: 'app',
			autoWithoutActive: 'app',
			none: undefined,
		});
	});

	test('stores what the view shows: all repositories by default, Auto or a picked repository', () => {
		const stored = [undefined, '', 'auto', 'file:///app/enterprise'];
		assert.deepStrictEqual({
			parsed: stored.map(value => parseBranchChangesTarget(value)),
			roundTrip: stored.map(value => serializeBranchChangesTarget(parseBranchChangesTarget(value))),
		}, {
			parsed: [{ kind: 'all' }, { kind: 'all' }, { kind: 'auto' }, { kind: 'repository', root: 'file:///app/enterprise' }],
			roundTrip: [undefined, undefined, 'auto', 'file:///app/enterprise'],
		});
	});

	test('combines the states of the shown repositories', () => {
		assert.deepStrictEqual([
			combineBranchChangesStates([]),
			combineBranchChangesStates(['noBase', 'ready', 'loading']),
			combineBranchChangesStates(['noHistory', 'loading']),
			combineBranchChangesStates(['noHistory', 'noBase']),
			combineBranchChangesStates(['noHistory']),
		], ['none', 'ready', 'loading', 'noBase', 'noHistory']);
	});

	test('merges the commits of several repositories by time, keeping the order of each', () => {
		const commit = (id: string, timestamp: number | undefined) => ({ id, timestamp });
		const app = [commit('a3', 30), commit('a2', 10), commit('a1', 20)];
		const cvat = [commit('c2', 25), commit('c1', 5)];
		const models = [commit('m1', 30)];
		const ids = (lists: readonly (readonly { id: string; timestamp: number | undefined }[])[]) => mergeBranchCommits(lists, item => item.timestamp).map(item => item.id);
		assert.deepStrictEqual({
			merged: ids([app, cvat, models]),
			oneList: ids([app]),
			withoutTimes: ids([[commit('x2', undefined), commit('x1', undefined)], [commit('y1', 1)]]),
			none: ids([[], []]),
		}, {
			merged: ['a3', 'm1', 'c2', 'a2', 'a1', 'c1'],
			oneList: ['a3', 'a2', 'a1'],
			withoutTimes: ['y1', 'x2', 'x1'],
			none: [],
		});
	});

	test('leaves out the folders of other repositories (submodules)', () => {
		const changes = toBranchChanges([
			{ uri: file('src/a.ts'), originalUri: file('src/a.ts'), modifiedUri: file('src/a.ts') },
			{ uri: file('cvat'), originalUri: file('cvat'), modifiedUri: file('cvat') },
		]);
		assert.deepStrictEqual({
			withSubmodule: withoutRepositoryRoots(changes, [file('cvat'), URI.file('/other')]).map(change => change.uri.path),
			withoutRoots: withoutRepositoryRoots(changes, []) === changes,
			noneMatching: withoutRepositoryRoots(changes, [URI.file('/other')]) === changes,
		}, {
			withSubmodule: ['/repo/src/a.ts'],
			withoutRoots: true,
			noneMatching: true,
		});
	});
});
