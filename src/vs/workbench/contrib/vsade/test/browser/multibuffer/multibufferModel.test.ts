/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { toDisposable } from '../../../../../../base/common/lifecycle.js';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { Range } from '../../../../../../editor/common/core/range.js';
import { IMultibufferFileMatches } from '../../../common/multibuffer/multibuffer.js';
import { MultibufferModel } from '../../../browser/multibuffer/multibufferModel.js';

suite('Multibuffer Model', () => {

	const disposables = ensureNoDisposablesAreLeakedInTestSuite();

	function file(name: string, lineNumber: number): IMultibufferFileMatches {
		return { resource: URI.file(`/workspace/${name}`), matches: [new Range(lineNumber, 1, lineNumber, 5)] };
	}

	test('keeps the files whose matches did not change, with their models, and lets go of the others', () => {
		const model = disposables.add(new MultibufferModel('test', [file('a', 1), file('b', 1), file('c', 1)], 2));
		const before = model.items.get();
		const released: string[] = [];
		for (const item of before) {
			item.collapsed.set(true, undefined);
			model.keepLoaded(item, toDisposable(() => released.push(item.resource.path)));
		}
		const describe = () => model.items.get().map(item => ({ path: item.resource.path, kept: before.includes(item), loaded: model.hasLoaded(item), collapsed: item.collapsed.get() }));

		model.setFiles([file('a', 1), file('b', 7), file('d', 1)], 2, undefined, true);
		const refreshed = { items: describe(), released: [...released] };
		model.setFiles([file('a', 1), file('b', 9)], 2, undefined);
		assert.deepStrictEqual({ refreshed, searched: describe() }, {
			refreshed: {
				items: [
					{ path: '/workspace/a', kept: true, loaded: true, collapsed: true },
					{ path: '/workspace/b', kept: false, loaded: false, collapsed: true },
					{ path: '/workspace/d', kept: false, loaded: false, collapsed: false },
				],
				released: ['/workspace/b', '/workspace/c'],
			},
			searched: [
				{ path: '/workspace/a', kept: true, loaded: true, collapsed: false },
				{ path: '/workspace/b', kept: false, loaded: false, collapsed: false },
			],
		});
	});
});
