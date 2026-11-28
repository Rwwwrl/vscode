/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { rankRepositories } from '../../../common/scmRepositories/scmRepositories.js';

suite('SCM repositories order', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('ranks repositories by the configured list', () => {
		const names = ['cvat', 'app.cvat.ai', 'cvat-models', 'cvat_enterprise', 'other'];

		assert.deepStrictEqual({
			listed: rankRepositories(names, ['app.cvat.ai', 'cvat_enterprise', 'cvat', 'cvat-models']),
			partial: rankRepositories(names, ['cvat_enterprise', 'missing', 'app.cvat.ai']),
			duplicateEntry: rankRepositories(['a', 'b'], ['b', 'a', 'b']),
			duplicateName: rankRepositories(['a', 'a', 'b'], ['a']),
			emptyList: rankRepositories(names, []),
			noMatch: rankRepositories(names, ['unrelated']),
			noRepositories: rankRepositories([], ['a']),
		}, {
			listed: [2, 0, 3, 1, undefined],
			partial: [undefined, 2, undefined, 0, undefined],
			duplicateEntry: [1, 0],
			duplicateName: [0, 0, undefined],
			emptyList: undefined,
			noMatch: undefined,
			noRepositories: undefined,
		});
	});
});
