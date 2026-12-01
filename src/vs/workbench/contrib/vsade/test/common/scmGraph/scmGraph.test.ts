/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { ISCMHistoryItem } from '../../../../scm/common/history.js';
import { computeVsadeBranchHistoryItemIds } from '../../../common/scmGraph/scmGraph.js';

function item(id: string, ...parentIds: string[]): ISCMHistoryItem {
	return { id, parentIds, subject: id, message: id };
}

suite('SCM graph branch commits', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('finds the commits of the current branch', () => {
		// b2 - b1 (branch, merged develop at m) over d2 - d1 - d0 (develop)
		const history = [
			item('b2', 'm'),
			item('m', 'b1', 'd2'),
			item('d2', 'd1'),
			item('b1', 'd1'),
			item('d1', 'd0'),
			item('d0'),
		];
		const sorted = (ids: Set<string>) => [...ids].sort();

		assert.deepStrictEqual({
			branch: sorted(computeVsadeBranchHistoryItemIds(history, ['b2', undefined], 'd2')),
			unpushedAndRemote: sorted(computeVsadeBranchHistoryItemIds(history, ['b2', 'b1'], 'd2')),
			onBase: sorted(computeVsadeBranchHistoryItemIds(history, ['d2'], 'd2')),
			noBase: sorted(computeVsadeBranchHistoryItemIds(history, ['b2'], undefined)),
			baseNotLoaded: sorted(computeVsadeBranchHistoryItemIds(history, ['b2'], 'unknown')),
			headNotLoaded: sorted(computeVsadeBranchHistoryItemIds(history, ['unknown'], 'd2')),
		}, {
			branch: ['b1', 'b2', 'm'],
			unpushedAndRemote: ['b1', 'b2', 'm'],
			onBase: [],
			noBase: [],
			baseNotLoaded: [],
			headNotLoaded: [],
		});
	});
});
