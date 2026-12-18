/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { compileFileFilterTemplates } from '../../../common/fileFilter/fileFilterTemplates.js';

suite('File Filter: Templates', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	const paths = [
		'app.py',
		'cvat/site/index.md',
		'cvat/site/theme/main.JS',
		'cvat/data.json',
		'src/cvat/site/a.py',
		'src/docs',
		'tests/unit/a.js',
	];
	const folders = ['cvat', 'cvat/site', 'cvat/site/theme', 'src', 'src/cvat', 'src/cvat/site', 'tests', 'tests/unit'];

	function evaluate(...patterns: string[]) {
		const template = compileFileFilterTemplates({ t: patterns }).get('t')!;
		return {
			files: paths.filter(path => template.matches(path)),
			folders: folders.filter(path => template.matchesFolder(path)),
			named: folders.filter(path => template.namesFolder(path)),
		};
	}

	test('patterns match like lines of an ignore file', () => {
		assert.deepStrictEqual({
			extension: evaluate('*.js'),
			anyDepthFolder: evaluate('site'),
			anchoredFolder: evaluate('cvat/site/'),
			anchoredByLeadingSlash: evaluate('/cvat'),
			insideFolder: evaluate('./CVAT/site/**'),
			onlyFolders: evaluate('docs/'),
			fileOrFolder: evaluate('docs'),
			wildcardBelowFolder: evaluate('cvat/site/*.md'),
			braces: evaluate('*.{json,md}'),
			exceptions: evaluate('!*.md', 'cvat/', '!/cvat/site/theme/'),
		}, {
			extension: { files: ['cvat/site/theme/main.JS', 'tests/unit/a.js'], folders: [], named: [] },
			anyDepthFolder: { files: ['cvat/site/index.md', 'cvat/site/theme/main.JS', 'src/cvat/site/a.py'], folders: ['cvat/site', 'cvat/site/theme', 'src/cvat/site'], named: [] },
			anchoredFolder: { files: ['cvat/site/index.md', 'cvat/site/theme/main.JS'], folders: ['cvat/site', 'cvat/site/theme'], named: ['cvat', 'cvat/site'] },
			anchoredByLeadingSlash: { files: ['cvat/site/index.md', 'cvat/site/theme/main.JS', 'cvat/data.json'], folders: ['cvat', 'cvat/site', 'cvat/site/theme'], named: ['cvat'] },
			insideFolder: { files: ['cvat/site/index.md', 'cvat/site/theme/main.JS'], folders: ['cvat/site', 'cvat/site/theme'], named: ['cvat', 'cvat/site'] },
			onlyFolders: { files: [], folders: [], named: [] },
			fileOrFolder: { files: ['src/docs'], folders: [], named: [] },
			wildcardBelowFolder: { files: ['cvat/site/index.md'], folders: [], named: ['cvat', 'cvat/site'] },
			braces: { files: ['cvat/site/index.md', 'cvat/data.json'], folders: [], named: [] },
			exceptions: { files: ['cvat/data.json', 'src/cvat/site/a.py'], folders: [], named: [] },
		});
	});

	test('reads the setting defensively', () => {
		const names = (value: unknown) => [...compileFileFilterTemplates(value).keys()];
		assert.deepStrictEqual({
			notAnObject: [names(undefined), names('py'), names(['*.py'])],
			names: names({ 'PY': ['*.py'], '?fe': '*.ts', 'mixed': [1, null, '*.md'], 'empty': [], 'blank': ['', '/', '!'], 'onlyExceptions': ['!*.md'], 'number': 3, ' ': ['*.x'] }),
			searchIncludes: compileFileFilterTemplates({ py: ['*.py', 'docs/', '!*.md'] }).get('py')?.searchIncludes,
			sameId: compileFileFilterTemplates({ py: ['*.py'] }).get('py')?.id === compileFileFilterTemplates({ PY: [' *.py '] }).get('py')?.id,
		}, {
			notAnObject: [[], [], []],
			names: ['py', 'fe', 'mixed'],
			searchIncludes: { '**/*.py': true, '**/*.py/**/*': true, '**/docs/**/*': true },
			sameId: true,
		});
	});
});
