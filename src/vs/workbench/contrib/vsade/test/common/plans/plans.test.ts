/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { DEFAULT_PLANS_FOLDERS, labelPlansRoots, parseWorktreeMainCheckout, readPlansFolders } from '../../../common/plans/plans.js';

suite('Plans', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	test('finds the main checkout of a worktree only', () => {
		assert.deepStrictEqual([
			'gitdir: /repo/app/.git/worktrees/feature-x\n',
			'gitdir: ../../.git/worktrees/feature-x',
			'gitdir: C:\\repo\\app\\.git\\worktrees\\feature-x\r\n',
			'gitdir: /repo/app/.git/modules/sub',
			'gitdir: /repo/app/.git/modules/sub/worktrees/x',
			'not a git file',
			'',
		].map(parseWorktreeMainCheckout), [
			'/repo/app',
			'../..',
			'C:\\repo\\app',
			undefined,
			undefined,
			undefined,
			undefined,
		]);
	});

	test('names roots by path, and by folder only where paths repeat', () => {
		assert.deepStrictEqual(labelPlansRoots([
			{ path: 'plans', folderName: 'feature-x' },
			{ path: 'plans', folderName: 'app' },
			{ path: '.claude/task-contexts', folderName: 'app' },
			{ path: '~/notes', folderName: undefined },
		]), [
			{ label: 'plans', description: 'feature-x' },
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
