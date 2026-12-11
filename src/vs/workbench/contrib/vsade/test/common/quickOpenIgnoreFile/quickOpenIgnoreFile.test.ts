/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { IFileQuery, QueryType } from '../../../../../services/search/common/search.js';
import { applyQuickOpenIgnoreFile } from '../../../common/quickOpenIgnoreFile/quickOpenIgnoreFile.js';

suite('Quick Open Ignore File', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	const first = URI.file('/workspace/first');
	const second = URI.file('/workspace/second');

	const query: IFileQuery = {
		type: QueryType.File,
		filePattern: 'main',
		sortByScore: true,
		excludePattern: { '**/out': true },
		folderQueries: [
			{ folder: first, excludePattern: [{ folder: first, pattern: { '**/node_modules': true } }], disregardIgnoreFiles: false, disregardParentIgnoreFiles: false, disregardGlobalIgnoreFiles: false, ignoreSymlinks: true },
			{ folder: second, disregardIgnoreFiles: false },
		],
	};

	test('keeps the query when no ignore file is set', () => {
		assert.strictEqual(applyQuickOpenIgnoreFile(query, ''), query);
	});

	test('replaces ignore files and exclude settings with the ignore file of each folder', () => {
		assert.deepStrictEqual(applyQuickOpenIgnoreFile(query, '.fzfignore'), {
			type: QueryType.File,
			filePattern: 'main',
			sortByScore: true,
			excludePattern: undefined,
			folderQueries: [
				{ folder: first, excludePattern: [{ folder: first, pattern: { '**/.git': true } }], disregardIgnoreFiles: true, disregardParentIgnoreFiles: true, disregardGlobalIgnoreFiles: true, ignoreSymlinks: true, vsadeIgnoreFile: '.fzfignore' },
				{ folder: second, excludePattern: [{ folder: second, pattern: { '**/.git': true } }], disregardIgnoreFiles: true, disregardParentIgnoreFiles: true, disregardGlobalIgnoreFiles: true, vsadeIgnoreFile: '.fzfignore' },
			],
		});
	});
});
