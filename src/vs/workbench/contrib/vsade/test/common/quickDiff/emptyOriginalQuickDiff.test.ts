/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { linesDiffComputers } from '../../../../../../editor/common/diff/linesDiffComputers.js';
import { ChangeType, getChangeType } from '../../../../scm/common/quickDiff.js';
import { toVsadeAddedChanges } from '../../../common/quickDiff/emptyOriginalQuickDiff.js';

suite('Empty Original Quick Diff', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('shows all lines of a file with an empty original as added', () => {
		const diff = linesDiffComputers.getDefault().computeDiff([''], ['a', 'b', ''], { ignoreTrimWhitespace: false, maxComputationTimeMs: 0, computeMoves: false });
		const changes = toVsadeAddedChanges(diff.changes);

		assert.deepStrictEqual(changes.map(change => ({ change, type: getChangeType(change) })), [{
			change: { originalStartLineNumber: 0, originalEndLineNumber: 0, modifiedStartLineNumber: 1, modifiedEndLineNumber: 3 },
			type: ChangeType.Add,
		}]);
	});
});
