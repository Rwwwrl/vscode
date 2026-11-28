/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { getInlineWhenOriginalEmptyAction } from '../../../common/diffEditor/diffEditor.js';

suite('Diff editor inline when original empty', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('shows one column only while the original side is empty', () => {
		assert.deepStrictEqual({
			newFile: getInlineWhenOriginalEmptyAction(true, 0, 10, false),
			nextNewFile: getInlineWhenOriginalEmptyAction(true, 0, 10, true),
			firstLinesStaged: getInlineWhenOriginalEmptyAction(true, 4, 10, true),
			modifiedFile: getInlineWhenOriginalEmptyAction(true, 4, 10, false),
			bothEmpty: getInlineWhenOriginalEmptyAction(true, 0, 0, false),
			bothEmptyAfterNewFile: getInlineWhenOriginalEmptyAction(true, 0, 0, true),
			disabled: getInlineWhenOriginalEmptyAction(false, 0, 10, false),
			disabledWhileInline: getInlineWhenOriginalEmptyAction(false, 0, 10, true),
		}, {
			newFile: 'inline',
			nextNewFile: 'none',
			firstLinesStaged: 'restore',
			modifiedFile: 'none',
			bothEmpty: 'none',
			bothEmptyAfterNewFile: 'restore',
			disabled: 'none',
			disabledWhileInline: 'restore',
		});
	});
});
