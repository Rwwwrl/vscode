/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { getVsadeProjectLabel } from '../../../common/windowTitle/windowTitle.js';

suite('WindowTitle', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('names the worktree or the branch after the project', () => {
		assert.deepStrictEqual({
			worktree: getVsadeProjectLabel('ui-ux', 'acme-app', 'as/ui-ux'),
			mainCheckout: getVsadeProjectLabel('acme-app', undefined, 'main'),
			noRepository: getVsadeProjectLabel('notes', undefined, undefined),
		}, { worktree: 'acme-app/ui-ux', mainCheckout: 'acme-app/main', noRepository: 'notes' });
	});
});
