/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { URI } from '../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { parseGitResource, toGitResource } from '../../common/gitResource.js';

suite('Git resource', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	const file = URI.file('/repo/src/app.py');

	function gitUri(query: string, path = file.path): URI {
		return file.with({ scheme: 'git', path, query });
	}

	function parse(resource: URI) {
		const result = parseGitResource(resource);
		return result && { ...result, file: result.file.toString() };
	}

	test('parses the documents of the git extension', () => {
		assert.deepStrictEqual({
			index: parse(gitUri(JSON.stringify({ path: file.fsPath, ref: '' }))),
			head: parse(gitUri(JSON.stringify({ path: file.fsPath, ref: 'HEAD' }))),
			suffixedPath: parse(gitUri(JSON.stringify({ path: file.fsPath, ref: '~' }), `${file.path}.git`)),
			submodule: parse(gitUri(JSON.stringify({ path: '/repo/lib', ref: 'index', submoduleOf: '/repo' }), '/repo/lib.diff')),
			noRef: parse(gitUri(JSON.stringify({ path: file.fsPath }))),
			file: parse(file),
			malformedQuery: parse(gitUri('not json')),
			noPath: parse(gitUri(JSON.stringify({ ref: 'HEAD' }))),
		}, {
			index: { file: file.toString(), ref: '' },
			head: { file: file.toString(), ref: 'HEAD' },
			suffixedPath: { file: file.toString(), ref: '~' },
			submodule: { file: URI.file('/repo/lib').toString(), ref: 'index', submoduleOf: '/repo' },
			noRef: { file: file.toString(), ref: '' },
			file: undefined,
			malformedQuery: undefined,
			noPath: undefined,
		});
	});

	test('round-trips the context of the Branch Changes view', () => {
		const resource = toGitResource(file, 'a'.repeat(40), { kind: 'commit', root: '/repo', oldest: 'b'.repeat(40) });
		assert.deepStrictEqual({
			uri: { scheme: resource.scheme, path: resource.path },
			commit: parse(resource),
			base: parse(toGitResource(file, 'c'.repeat(40), { kind: 'base', root: '/repo' })),
			noContext: parse(toGitResource(file, 'HEAD')),
			unknownKind: parse(gitUri(JSON.stringify({ path: file.fsPath, ref: 'HEAD', vsade: { kind: 'other', root: '/repo' } }))),
			noRoot: parse(gitUri(JSON.stringify({ path: file.fsPath, ref: 'HEAD', vsade: { kind: 'commit' } }))),
		}, {
			uri: { scheme: 'git', path: file.path },
			commit: { file: file.toString(), ref: 'a'.repeat(40), context: { kind: 'commit', root: '/repo', oldest: 'b'.repeat(40) } },
			base: { file: file.toString(), ref: 'c'.repeat(40), context: { kind: 'base', root: '/repo' } },
			noContext: { file: file.toString(), ref: 'HEAD' },
			unknownKind: { file: file.toString(), ref: 'HEAD' },
			noRoot: { file: file.toString(), ref: 'HEAD' },
		});
	});
});
