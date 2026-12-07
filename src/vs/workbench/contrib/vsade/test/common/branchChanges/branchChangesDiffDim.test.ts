/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { LineRange } from '../../../../../../editor/common/core/ranges/lineRange.js';
import { LineRangeMapping } from '../../../../../../editor/common/diff/rangeMapping.js';
import { classifyBranchDiff, refineLineChanges } from '../../../common/branchChanges/branchChangesDiffDim.js';

/** A change from the lines `[originalStart, originalEnd)` to the lines `[modifiedStart, modifiedEnd)`. */
function change(originalStart: number, originalEnd: number, modifiedStart: number, modifiedEnd: number): LineRangeMapping {
	return new LineRangeMapping(new LineRange(originalStart, originalEnd), new LineRange(modifiedStart, modifiedEnd));
}

function classify(total: LineRangeMapping[], uncommitted: LineRangeMapping[]): { modified: string[]; original: string[] } {
	const { modifiedBright, originalBright } = classifyBranchDiff(total, uncommitted, undefined);
	return { modified: modifiedBright.map(range => range.toString()), original: originalBright.map(range => range.toString()) };
}

function classifyStaged(total: LineRangeMapping[], uncommitted: LineRangeMapping[], unstaged: LineRangeMapping[] | undefined): { modified: string[]; original: string[] } {
	const { modifiedStaged, originalStaged } = classifyBranchDiff(total, uncommitted, unstaged);
	return { modified: modifiedStaged.map(range => range.toString()), original: originalStaged.map(range => range.toString()) };
}

suite('Branch changes diff dim', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('nothing is bright without uncommitted changes', () => {
		assert.deepStrictEqual({
			noChanges: classify([], []),
			committedOnly: classify([change(3, 6, 3, 8), change(20, 20, 22, 25)], []),
			nothingCommitted: classify([], [change(3, 4, 3, 4)]),
		}, {
			noChanges: { modified: [], original: [] },
			committedOnly: { modified: [], original: [] },
			nothingCommitted: { modified: [], original: [] },
		});
	});

	test('everything is bright when all of the file is uncommitted', () => {
		assert.deepStrictEqual(
			classify([change(3, 6, 3, 8), change(20, 20, 22, 25), change(30, 33, 40, 40)], [change(1, 1, 1, 100)]),
			{ modified: ['[3,8)', '[22,25)'], original: ['[3,6)', '[30,33)'] },
		);
	});

	test('only the lines changed by both diffs are bright on the modified side', () => {
		assert.deepStrictEqual(
			classify([change(3, 8, 3, 10)], [change(7, 9, 7, 9)]),
			{ modified: ['[7,9)'], original: ['[3,8)'] },
		);
	});

	test('a hunk is bright on the original side when any part of it is uncommitted', () => {
		assert.deepStrictEqual(
			classify(
				[change(2, 4, 2, 4), change(10, 12, 10, 14), change(30, 31, 32, 34)],
				[change(8, 9, 10, 11), change(12, 12, 20, 21), change(29, 30, 33, 34)],
			),
			{ modified: ['[10,11)', '[33,34)'], original: ['[10,12)', '[30,31)'] },
		);
	});

	test('a change spanning several hunks of the other diff is cut at each of them', () => {
		assert.deepStrictEqual(
			classify([change(1, 3, 1, 3), change(10, 12, 10, 12), change(20, 22, 20, 22)], [change(2, 21, 2, 21)]),
			{ modified: ['[2,3)', '[10,12)', '[20,21)'], original: ['[1,3)', '[10,12)', '[20,22)'] },
		);
	});

	test('an inserted block is bright only where it is uncommitted', () => {
		assert.deepStrictEqual(
			classify([change(5, 5, 5, 9)], [change(6, 6, 6, 7)]),
			{ modified: ['[6,7)'], original: [] },
		);
	});

	test('a deleted block is bright when the uncommitted diff deletes at the same position', () => {
		assert.deepStrictEqual({
			samePosition: classify([change(5, 8, 5, 5)], [change(5, 6, 5, 5)]),
			otherPosition: classify([change(5, 8, 5, 5)], [change(9, 10, 9, 9)]),
			nextToAnInsertion: classify([change(5, 8, 5, 5)], [change(5, 5, 5, 7)]),
			beforeAnInsertion: classify([change(5, 8, 5, 5)], [change(4, 4, 6, 7)]),
		}, {
			samePosition: { modified: [], original: ['[5,8)'] },
			otherPosition: { modified: [], original: [] },
			nextToAnInsertion: { modified: [], original: ['[5,8)'] },
			beforeAnInsertion: { modified: [], original: [] },
		});
	});

	test('an uncommitted deletion inside or next to a changed block makes its original lines bright', () => {
		assert.deepStrictEqual({
			inside: classify([change(4, 7, 4, 9)], [change(10, 11, 6, 6)]),
			atTheStart: classify([change(4, 7, 4, 9)], [change(3, 4, 4, 4)]),
			atTheEnd: classify([change(4, 7, 4, 9)], [change(9, 10, 9, 9)]),
			awayFromIt: classify([change(4, 7, 4, 9)], [change(20, 21, 11, 11)]),
		}, {
			inside: { modified: [], original: ['[4,7)'] },
			atTheStart: { modified: [], original: ['[4,7)'] },
			atTheEnd: { modified: [], original: ['[4,7)'] },
			awayFromIt: { modified: [], original: [] },
		});
	});

	test('changed blocks that only touch share no line', () => {
		assert.deepStrictEqual(
			classify([change(3, 5, 3, 5)], [change(5, 7, 5, 7)]),
			{ modified: [], original: [] },
		);
	});

	suite('staged', () => {

		test('nothing is staged when the unstaged changes are unknown or cover every uncommitted change', () => {
			assert.deepStrictEqual({
				unknown: classifyStaged([change(3, 6, 3, 8)], [change(3, 6, 3, 8)], undefined),
				allUnstaged: classifyStaged([change(3, 6, 3, 8)], [change(3, 6, 3, 8)], [change(3, 6, 3, 8)]),
				committedOnly: classifyStaged([change(3, 6, 3, 8)], [], []),
			}, {
				unknown: { modified: [], original: [] },
				allUnstaged: { modified: [], original: [] },
				committedOnly: { modified: [], original: [] },
			});
		});

		test('every uncommitted change is staged when the index matches the working tree', () => {
			assert.deepStrictEqual(
				classifyStaged([change(3, 6, 3, 8), change(20, 20, 22, 25)], [change(5, 6, 5, 8), change(20, 20, 22, 25)], []),
				{ modified: ['[5,8)', '[22,25)'], original: ['[3,6)'] },
			);
		});

		test('staged and unstaged lines of one hunk are told apart on the modified side, the hunk is unstaged on the original side', () => {
			assert.deepStrictEqual(
				classifyStaged([change(3, 8, 3, 12)], [change(3, 8, 3, 12)], [change(6, 7, 6, 8)]),
				{ modified: ['[3,6)', '[8,12)'], original: [] },
			);
		});

		test('a staged deletion is staged on the original side unless an unstaged change touches it', () => {
			assert.deepStrictEqual({
				staged: classifyStaged([change(5, 8, 5, 5)], [change(5, 8, 5, 5)], []),
				unstagedNextToIt: classifyStaged([change(5, 8, 5, 5)], [change(5, 8, 5, 5)], [change(4, 4, 4, 5)]),
				unstagedAwayFromIt: classifyStaged([change(5, 8, 5, 5)], [change(5, 8, 5, 5)], [change(10, 11, 10, 11)]),
			}, {
				staged: { modified: [], original: ['[5,8)'] },
				unstagedNextToIt: { modified: [], original: [] },
				unstagedAwayFromIt: { modified: [], original: ['[5,8)'] },
			});
		});

		test('a staged line edited again in the working tree is unstaged', () => {
			assert.deepStrictEqual(
				classifyStaged([change(10, 10, 10, 14)], [change(10, 10, 10, 14)], [change(11, 12, 11, 12)]),
				{ modified: ['[10,11)', '[12,14)'], original: [] },
			);
		});
	});

	suite('refine', () => {

		function refine(changes: LineRangeMapping[], original: string[], modified: string[]): string[] {
			return refineLineChanges(changes, lineNumber => original[lineNumber - 1], lineNumber => modified[lineNumber - 1]).map(c => `${c.original.toString()}->${c.modified.toString()}`);
		}

		test('splits the lines a change keeps out of it', () => {
			assert.deepStrictEqual({
				// The index ends with `}`; the working tree adds methods after it, the diff joins the `}` into the change
				keptAtTheStart: refine([change(3, 4, 3, 7)], ['a', 'b', '}'], ['a', 'b', '}', '', 'm', '}']),
				keptAtTheEnd: refine([change(2, 3, 2, 5)], ['a', '}', 'z'], ['a', 'x', 'y', '}', 'z']),
				keptInTheMiddle: refine([change(1, 4, 1, 4)], ['a', '}', 'b'], ['x', '}', 'y']),
				allKept: refine([change(1, 2, 1, 2)], ['}'], ['}']),
				pureInsertion: refine([change(2, 2, 2, 4)], ['a'], ['a', 'b', 'c']),
				noCommonLine: refine([change(1, 2, 1, 3)], ['a'], ['b', 'c']),
			}, {
				keptAtTheStart: ['[4,4)->[4,7)'],
				keptAtTheEnd: ['[2,2)->[2,4)'],
				keptInTheMiddle: ['[1,2)->[1,2)', '[3,4)->[3,4)'],
				allKept: [],
				pureInsertion: ['[2,2)->[2,4)'],
				noCommonLine: ['[1,2)->[1,3)'],
			});
		});
	});
});
