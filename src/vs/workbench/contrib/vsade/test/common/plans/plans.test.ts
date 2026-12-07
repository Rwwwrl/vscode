/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { DEFAULT_PLANS_FOLDERS, labelPlansRoots, readPlansFolders } from '../../../common/plans/plans.js';

suite('Plans', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	test('names roots by path, and by folder only where paths repeat', () => {
		assert.deepStrictEqual(labelPlansRoots([
			{ path: 'plans', folderName: 'frontend' },
			{ path: 'plans', folderName: 'app' },
			{ path: '.claude/task-contexts', folderName: 'app' },
			{ path: '~/notes', folderName: undefined },
		]), [
			{ label: 'plans', description: 'frontend' },
			{ label: 'plans', description: 'app' },
			{ label: '.claude/task-contexts', description: undefined },
			{ label: '~/notes', description: undefined },
		]);
	});

	test('reads the setting defensively', () => {
		assert.deepStrictEqual([
			readPlansFolders(['plans', ' docs ', '', 3, null]),
			readPlansFolders('plans'),
			readPlansFolders([]),
		], [
			['plans', 'docs'],
			[...DEFAULT_PLANS_FOLDERS],
			[],
		]);
	});
});
