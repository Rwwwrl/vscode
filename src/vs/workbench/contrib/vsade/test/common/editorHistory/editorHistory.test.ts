/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { mergeByRecency } from '../../../common/editorHistory/editorHistory.js';

interface IEntry {
	readonly name: string;
	readonly lastActive: number;
}

function entry(name: string, lastActive: number): IEntry {
	return { name, lastActive };
}

suite('Editor History', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('inserts the other entries among the history by when they were last active', () => {
		// The window started at 10: the editors not active since count as active then
		const history = [entry('active', 50), entry('previous', 30), entry('restored a', 10), entry('restored b', 10)];
		const closed = [entry('closed before restart', 5), entry('closed now', 40), entry('closed earlier', 20)];
		assert.deepStrictEqual(mergeByRecency(history, closed, item => item.lastActive).map(item => item.name), [
			'active',
			'closed now',
			'previous',
			'closed earlier',
			'restored a',
			'restored b',
			'closed before restart',
		]);
	});
});
