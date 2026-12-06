/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { LineRange } from '../../../../../../editor/common/core/ranges/lineRange.js';
import { LineRangeMapping } from '../../../../../../editor/common/diff/rangeMapping.js';
import { ChangeType, QuickDiff, QuickDiffChange } from '../../../../scm/common/quickDiff.js';
import { computeQuickDiffGutterMarks } from '../../../common/multibuffer/multibufferQuickDiff.js';

const file = URI.file('/workspace/a.ts');

function quickDiff(id: string, kind: QuickDiff['kind']): QuickDiff {
	return { id, label: id, originalResource: file.with({ scheme: 'git', query: id }), kind };
}

/** Lines `modifiedStart`..`modifiedEnd` of the file in place of `originalStart`..`originalEnd`; an end of 0 means none. */
function change(providerId: string, originalStart: number, originalEnd: number, modifiedStart: number, modifiedEnd: number): QuickDiffChange {
	const original = originalEnd === 0 ? new LineRange(originalStart + 1, originalStart + 1) : new LineRange(originalStart, originalEnd + 1);
	const modified = modifiedEnd === 0 ? new LineRange(modifiedStart + 1, modifiedStart + 1) : new LineRange(modifiedStart, modifiedEnd + 1);
	return {
		providerId,
		original: file.with({ scheme: 'git' }),
		modified: file,
		change: { originalStartLineNumber: originalStart, originalEndLineNumber: originalEnd, modifiedStartLineNumber: modifiedStart, modifiedEndLineNumber: modifiedEnd },
		change2: new LineRangeMapping(original, modified),
	};
}

suite('Multibuffer Quick Diff', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('marks the changes of the shown quick diffs as the editor of the file does', () => {
		const quickDiffs = [quickDiff('git', 'primary'), quickDiff('staged', 'secondary'), quickDiff('hidden', 'contributed'), quickDiff('chat', 'contributed')];
		const changes = [
			// Lines 3 to 4 added
			change('git', 2, 0, 3, 4),
			// Line 10 changed
			change('git', 9, 9, 10, 10),
			// Lines removed below line 20
			change('git', 21, 22, 20, 0),
			// Staged: one touches the change of line 10, one does not
			change('staged', 10, 10, 11, 11),
			change('staged', 30, 31, 30, 31),
			// Of a quick diff that is not shown
			change('hidden', 40, 40, 40, 40),
			// Of a quick diff of an extension, shown as primary
			change('chat', 50, 0, 50, 50),
		];

		assert.deepStrictEqual(computeQuickDiffGutterMarks(changes, quickDiffs, id => id !== 'hidden'), [
			{ type: ChangeType.Add, startLineNumber: 3, endLineNumber: 4, secondary: false },
			{ type: ChangeType.Modify, startLineNumber: 10, endLineNumber: 10, secondary: false },
			{ type: ChangeType.Delete, startLineNumber: 20, endLineNumber: 20, secondary: false },
			{ type: ChangeType.Modify, startLineNumber: 30, endLineNumber: 31, secondary: true },
			{ type: ChangeType.Add, startLineNumber: 50, endLineNumber: 50, secondary: false },
		]);
	});
});
