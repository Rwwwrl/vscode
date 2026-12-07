/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { LineRange } from '../../../../../../editor/common/core/ranges/lineRange.js';
import { LineRangeMapping } from '../../../../../../editor/common/diff/rangeMapping.js';
import { getBranchChangesStagingDiffInformation, getIndexContentWithout, onDidChangeBranchChangesWorkingTreeDiffs, projectFileLinesToIndex, selectStagedChanges, setBranchChangesWorkingTreeDiff } from '../../../common/branchChanges/branchChangesStaging.js';
import { parseGitResource, toGitResource } from '../../../common/gitResource.js';

suite('Branch changes staging', () => {

	const store = ensureNoDisposablesAreLeakedInTestSuite();

	test('adds the published diff from the index to whole-branch diffs only, until its owner removes it', () => {
		const file = URI.file('/repo/new.ts');
		const base = toGitResource(file, 'm0', { kind: 'base', root: '/repo' });
		const commit = toGitResource(file, 'c1', { kind: 'commit', root: '/repo' });
		const owner = {};
		const other = {};
		let changes = 0;
		store.add(onDidChangeBranchChangesWorkingTreeDiffs(() => changes++));
		const describe = (original: URI) => getBranchChangesStagingDiffInformation(original, file).map(diff => ({
			ref: parseGitResource(diff.original)?.ref,
			context: parseGitResource(diff.original)?.context,
			modified: diff.modified.path,
			changes: diff.changes.map(change => change.toString()),
		}));

		setBranchChangesWorkingTreeDiff(owner, file, [new LineRangeMapping(new LineRange(1, 1), new LineRange(1, 4))]);
		const published = { base: describe(base), commit: describe(commit), file: describe(file) };
		setBranchChangesWorkingTreeDiff(other, file, undefined);
		const removedByOther = describe(base).length;
		setBranchChangesWorkingTreeDiff(owner, file, undefined);

		assert.deepStrictEqual({ published, removedByOther, removed: describe(base), changes }, {
			published: {
				base: [{ ref: '~', context: undefined, modified: '/repo/new.ts', changes: ['{[1,1)->[1,4)}'] }],
				commit: [],
				file: [],
			},
			removedByOther: 1,
			removed: [],
			changes: 2,
		});
	});

	suite('unstage selected ranges', () => {

		const change = (original: [number, number], modified: [number, number]) => new LineRangeMapping(new LineRange(...original), new LineRange(...modified));

		/** The index content after unstaging the selected file lines (inclusive, 1-based) of each selection. */
		function unstage(head: string[], index: string[], staged: LineRangeMapping[], unstaged: LineRangeMapping[], selections: [number, number][][]): string[] {
			return selections.map(selection => {
				const changes = selectStagedChanges(staged, unstaged, selection.map(([start, end]) => new LineRange(start, end + 1)));
				return changes.length ? getIndexContentWithout(index, head, changes, '\n') : '(nothing staged)';
			});
		}

		test('maps lines of the working tree file to lines of the index', () => {
			// File: inserted line 1, index lines 3-4 removed, index line 6 changed into file lines 4-5
			const unstaged = [change([1, 1], [1, 2]), change([3, 5], [4, 4]), change([6, 7], [5, 7])];
			const project = (start: number, end: number) => projectFileLinesToIndex(unstaged, new LineRange(start, end + 1)).toString();
			assert.deepStrictEqual({
				insertedOnly: project(1, 1),
				aroundRemoval: project(3, 4),
				beforeRemoval: project(2, 3),
				insideChange: project(6, 6),
				afterChange: project(7, 7),
			}, {
				insertedOnly: '[1,1)',
				aroundRemoval: '[2,6)',
				beforeRemoval: '[1,3)',
				insideChange: '[6,7)',
				afterChange: '[7,8)',
			});
		});

		test('reverts the staged changes the selection covers', () => {
			const head = ['a', 'b', 'c', ''];
			const index = ['a', 'B', 'c', 'd', ''];
			// The file adds an unstaged line `x` at the top: x a B c d
			const staged = [change([2, 3], [2, 3]), change([4, 4], [4, 5])];
			const unstaged = [change([1, 1], [1, 2])];
			assert.deepStrictEqual(unstage(head, index, staged, unstaged, [[[3, 3]], [[5, 5]], [[1, 2]], [[3, 3], [5, 5]], [[1, 6]]]), [
				'a\nb\nc\nd\n',
				'a\nB\nc\n',
				'(nothing staged)',
				'a\nb\nc\n',
				'a\nb\nc\n',
			]);
		});

		test('takes removals the selection touches, changes under unstaged edits, and partial changes like the git extension', () => {
			assert.deepStrictEqual({
				// Staged removal of `b`: selecting the line before or after it unstages it
				removal: unstage(['a', 'b', 'c', ''], ['a', 'c', ''], [change([2, 3], [2, 2])], [], [[[1, 1]], [[2, 2]]]),
				// Staged `B`, edited again to `BB` in the file
				underUnstagedEdit: unstage(['a', 'b', ''], ['a', 'B', ''], [change([2, 3], [2, 3])], [change([2, 3], [2, 3])], [[[2, 2]]]),
				// Same line count on both sides: line by line
				sameLength: unstage(['a', 'b', 'c', ''], ['A', 'B', 'C', ''], [change([1, 4], [1, 4])], [], [[[2, 2]]]),
				// Otherwise the selected lines take all the HEAD lines of the change
				otherLength: unstage(['a', 'b', ''], ['a', 'X', 'Y', 'Z', ''], [change([2, 3], [2, 5])], [], [[[3, 3]]]),
				// No final line break
				noFinalLineBreak: unstage(['a'], ['a', 'b'], [change([2, 2], [2, 3])], [], [[[2, 2]]]),
			}, {
				removal: ['a\nb\nc\n', 'a\nb\nc\n'],
				underUnstagedEdit: ['a\nb\n'],
				sameLength: ['A\nb\nC\n'],
				otherLength: ['a\nX\nb\nZ\n'],
				noFinalLineBreak: ['a'],
			});
		});

		test('removes lines of a new file, down to an empty index', () => {
			const index = ['x', 'y', ''];
			const staged = [change([1, 1], [1, 4])];
			assert.deepStrictEqual(unstage([], index, staged, [], [[[1, 1]], [[1, 3]]]), ['y\n', '']);
		});
	});
});
