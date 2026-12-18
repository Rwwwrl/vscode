/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { isSameMultibufferSource, MultibufferSearchScope, MultibufferSource } from '../../../common/multibuffer/multibuffer.js';
import { addClosedMultibuffer, deserializeClosedMultibuffers, IClosedMultibuffer, MAX_CLOSED_MULTIBUFFERS, serializeClosedMultibuffers } from '../../../common/multibuffer/multibufferService.js';

function search(pattern: string, lastActive: number, isCaseSensitive = false): IClosedMultibuffer {
	return { source: { kind: 'textSearch', query: { pattern, isRegExp: false, isCaseSensitive, isWordMatch: false } }, title: `Search: ${pattern}`, lastActive };
}

function searchBranchChanges(pattern: string, lastActive: number): IClosedMultibuffer {
	return { source: { kind: 'textSearch', query: { pattern, isRegExp: false, isCaseSensitive: false, isWordMatch: false }, scope: MultibufferSearchScope.BranchChanges }, title: `Search Branch Changes: ${pattern}`, lastActive };
}

function references(lineNumber: number, lastActive: number): IClosedMultibuffer {
	const title = `References ${lineNumber}`;
	return { source: { kind: 'references', origin: { resource: URI.file('/workspace/a.ts'), position: { lineNumber, column: 3 }, title } }, title, lastActive };
}

function titles(closed: readonly IClosedMultibuffer[]): string[] {
	return closed.map(entry => entry.title);
}

suite('Multibuffer Closed Multibuffers', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('keeps the most recently active first, one per source, and at most the maximum', () => {
		let closed: IClosedMultibuffer[] = [];
		closed = addClosedMultibuffer(closed, search('money', 1));
		closed = addClosedMultibuffer(closed, references(4, 3));
		closed = addClosedMultibuffer(closed, search('money', 2, true));
		closed = addClosedMultibuffer(closed, search('money', 5));
		closed = addClosedMultibuffer(closed, searchBranchChanges('money', 6));
		const replaced = titles(closed);

		for (let index = 0; index < MAX_CLOSED_MULTIBUFFERS + 5; index++) {
			closed = addClosedMultibuffer(closed, search(`pattern ${index}`, 10 + index));
		}
		assert.deepStrictEqual({ replaced, capped: closed.length, last: closed[closed.length - 1].title }, {
			replaced: ['Search Branch Changes: money', 'Search: money', 'References 4', 'Search: money'],
			capped: MAX_CLOSED_MULTIBUFFERS,
			last: 'Search: pattern 5',
		});
	});

	test('stores and reads back the closed multibuffers, without the entries it cannot read', () => {
		const symbol = references(4, 1);
		const filtered = (entry: IClosedMultibuffer): IClosedMultibuffer => ({ ...entry, source: { ...entry.source, fileFilter: { text: 'engine !tests', fuzzy: true } } });
		const closed = [searchBranchChanges('money', 3), search('money', 2, true), filtered(search('money', 2)), symbol, filtered(symbol)];
		const stored = JSON.parse(serializeClosedMultibuffers(closed));
		const raw = JSON.stringify([
			...stored,
			{ kind: 'textSearch', title: 'Search', lastActive: 0, query: { pattern: '' } },
			{ kind: 'textSearch', title: 'Search Elsewhere: money', lastActive: 0, query: { pattern: 'money' }, scope: 'elsewhere' },
			{ kind: 'unknown' },
			null,
		]);
		assert.deepStrictEqual(deserializeClosedMultibuffers(raw), closed);
		assert.deepStrictEqual([deserializeClosedMultibuffers(undefined), deserializeClosedMultibuffers('not json')], [[], []]);
	});

	test('tells multibuffers apart by their file filter', () => {
		const withFilter = (text: string, fuzzy = false): MultibufferSource => ({ ...search('money', 1).source, fileFilter: { text, fuzzy } });
		assert.deepStrictEqual([
			isSameMultibufferSource(withFilter('engine'), withFilter('engine')),
			isSameMultibufferSource(withFilter('engine'), withFilter('tests')),
			isSameMultibufferSource(withFilter('engine'), withFilter('engine', true)),
			isSameMultibufferSource(withFilter('engine'), search('money', 1).source),
		], [true, false, false, false]);
	});
});
