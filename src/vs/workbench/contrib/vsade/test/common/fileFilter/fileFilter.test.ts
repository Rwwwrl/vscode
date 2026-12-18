/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { match } from '../../../../../../base/common/glob.js';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { equalsFileFilter, getFileFilterEmptiedFolders, getFileFilterExcludeGlobs, getFileFilterExpandedFolders, getFileFilterPath, getFileFilterSearchPattern, getUnknownFileFilterTemplates, isFileFilterExcludeOnly, isFileFilterNamedFolder, matchesFileFilter, parseFileFilter, readFileFilterState } from '../../../common/fileFilter/fileFilter.js';
import { compileFileFilterTemplates } from '../../../common/fileFilter/fileFilterTemplates.js';

suite('File Filter', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	const paths = [
		'cvat/engine/models.py',
		'cvat/engine/tests/test_models.py',
		'cvat/apps/billing/settings.py',
		'billing/settings/base.py',
		'README.md',
	];

	function filter(text: string, fuzzy = false): string[] {
		const query = parseFileFilter(text, fuzzy);
		return query ? paths.filter(path => matchesFileFilter(query, path)) : paths;
	}

	test('gives a search globs that exclude only files the filter excludes', () => {
		const query = parseFileFilter('!engine/models !tests/ !set !/base !a*b engine', false)!;
		const globs = getFileFilterExcludeGlobs(query);
		const excluded = [...paths, 'atests.md'].filter(path => globs.some(glob => match(glob, path)));
		assert.deepStrictEqual({ globs, excluded }, {
			globs: ['**/*engine/models*', '**/*engine/models*/**', '**/*tests/**', '**/*set*', '**/*set*/**'],
			excluded: ['cvat/engine/models.py', 'cvat/engine/tests/test_models.py', 'cvat/apps/billing/settings.py', 'billing/settings/base.py'],
		});
	});

	test('parses terms, exclusions and separators', () => {
		assert.deepStrictEqual([
			parseFileFilter('', false),
			parseFileFilter('   ', false),
			parseFileFilter('!', false),
			parseFileFilter(' CVAT/Engine  !Tests ./billing src\\vs ', true),
		], [
			undefined,
			undefined,
			undefined,
			{ include: ['cvat/engine', 'billing', 'src/vs'], exclude: ['tests'], includeTemplates: [], excludeTemplates: [], fuzzy: true },
		]);
	});

	test('matches every term as a substring, or fuzzily', () => {
		assert.deepStrictEqual({
			path: filter('cvat/engine'),
			terms: filter('settings billing'),
			exclude: filter('cvat/engine !test'),
			onlyExclude: filter('!cvat'),
			caseInsensitive: filter('readme'),
			substringNoGaps: filter('cvengmod'),
			fuzzyGaps: filter('cvengmod', true),
			fuzzyExcludeIsSubstring: filter('cvengmod !tst', true),
		}, {
			path: ['cvat/engine/models.py', 'cvat/engine/tests/test_models.py'],
			terms: ['cvat/apps/billing/settings.py', 'billing/settings/base.py'],
			exclude: ['cvat/engine/models.py'],
			onlyExclude: ['billing/settings/base.py', 'README.md'],
			caseInsensitive: ['README.md'],
			substringNoGaps: [],
			fuzzyGaps: ['cvat/engine/models.py', 'cvat/engine/tests/test_models.py'],
			fuzzyExcludeIsSubstring: ['cvat/engine/models.py', 'cvat/engine/tests/test_models.py'],
		});
	});

	test('opens the folders the filter names and the folders on the way to them', () => {
		const folders = ['cvat', 'cvat/engine', 'cvat/engine/tests', 'cvat/engine/migrations', 'cvat/apps', 'cvat/apps/billing', 'billing', 'billing/settings'];
		const children = (folder: string) => folders.filter(path => path.startsWith(folder ? `${folder}/` : '') && !path.substring(folder ? folder.length + 1 : 0).includes('/'));
		const expanded = (text: string, fuzzy = false) => [...getFileFilterExpandedFolders(parseFileFilter(text, fuzzy)!, [''], { getChildFolders: children, getPath: folder => folder })].sort();

		assert.deepStrictEqual({
			path: expanded('cvat/engine'),
			partialSegment: expanded('cvat/eng'),
			fileName: expanded('models.py'),
			folderOfFile: expanded('engine/models'),
			anyDepth: expanded('billing'),
			caseInsensitive: expanded('CVAT/Engine'),
			fuzzy: expanded('cvteng', true),
			named: [isFileFilterNamedFolder(parseFileFilter('cvat/engine', false)!, 'src/cvat'), isFileFilterNamedFolder(parseFileFilter('cvat/engine', false)!, 'src/cvat/engine/tests')],
		}, {
			path: ['cvat', 'cvat/engine'],
			partialSegment: ['cvat', 'cvat/engine'],
			fileName: [],
			folderOfFile: ['cvat', 'cvat/engine'],
			anyDepth: ['billing', 'cvat', 'cvat/apps', 'cvat/apps/billing'],
			caseInsensitive: ['cvat', 'cvat/engine'],
			fuzzy: ['cvat', 'cvat/engine'],
			named: [true, false],
		});
	});

	test('templates combine with terms', () => {
		const templates = compileFileFilterTemplates({ py: ['*.py'], billing: ['billing/settings/'] });
		const parse = (text: string) => parseFileFilter(text, false, templates);
		const names = (text: string) => {
			const query = parse(text);
			return query && { include: query.include, exclude: query.exclude, includeTemplates: query.includeTemplates.map(({ name }) => name), excludeTemplates: query.excludeTemplates.map(({ name }) => name) };
		};
		const filter = (text: string) => {
			const query = parse(text);
			return query ? paths.filter(path => matchesFileFilter(query, path)) : paths;
		};
		const changed = compileFileFilterTemplates({ py: ['*.py', '*.pyi'] });

		assert.deepStrictEqual({
			parsed: names('?PY !?billing engine !tests ?nope'),
			nothing: [names('?'), names('!?'), names('?nope')],
			unknown: getUnknownFileFilterTemplates('?py ?nope !?Other ?nope ? a?b', templates),
			template: filter('?py'),
			excludeTemplate: filter('!?py'),
			withTerms: filter('?py engine !tests'),
			templatesAreAnded: filter('?py ?billing'),
			excludeOnly: ['!a', '!?py', '!a !?py', '?py', '?py !a', 'a !?py'].map(text => isFileFilterExcludeOnly(parse(text)!)),
			named: ['billing', 'billing/settings', 'cvat/apps/billing'].map(folder => isFileFilterNamedFolder(parse('?billing')!, folder)),
			emptied: ['!?py', '!tests', '!cvat'].map(text => [...getFileFilterEmptiedFolders(parse(text)!, [...paths, 'cvat/apps/data.json'])].sort()),
			equal: equalsFileFilter(parse('?py'), parse(' ?PY')),
			excludeIsNotInclude: equalsFileFilter(parse('?py'), parse('!?py')),
			changedSetting: equalsFileFilter(parse('?py'), parseFileFilter('?py', false, changed)),
		}, {
			parsed: { include: ['engine'], exclude: ['tests'], includeTemplates: ['py'], excludeTemplates: ['billing'] },
			nothing: [undefined, undefined, undefined],
			unknown: ['nope', 'other'],
			template: ['cvat/engine/models.py', 'cvat/engine/tests/test_models.py', 'cvat/apps/billing/settings.py', 'billing/settings/base.py'],
			excludeTemplate: ['README.md'],
			withTerms: ['cvat/engine/models.py'],
			templatesAreAnded: ['billing/settings/base.py'],
			excludeOnly: [true, true, true, false, false, false],
			named: [true, true, false],
			emptied: [['billing', 'billing/settings', 'cvat/apps/billing', 'cvat/engine', 'cvat/engine/tests'], ['cvat/engine/tests'], ['cvat', 'cvat/apps', 'cvat/apps/billing', 'cvat/engine', 'cvat/engine/tests']],
			equal: true,
			excludeIsNotInclude: false,
			changedSetting: false,
		});
	});

	test('search pattern, equality, paths and persisted state', () => {
		const root = URI.file('/work/project');
		assert.deepStrictEqual({
			pattern: getFileFilterSearchPattern(parseFileFilter('vs cvat/engine !x', false)!),
			patternOnlyExclude: getFileFilterSearchPattern(parseFileFilter('!x', false)!),
			equal: equalsFileFilter(parseFileFilter('a  b', false), parseFileFilter('a b', false)),
			notEqual: equalsFileFilter(parseFileFilter('a b', false), parseFileFilter('a b', true)),
			bothEmpty: equalsFileFilter(undefined, undefined),
			inFolder: getFileFilterPath(URI.file('/work/project/cvat/engine/a.py'), root),
			inFallback: getFileFilterPath(URI.file('/other/repo/a.py'), root, URI.file('/other')),
			outside: getFileFilterPath(URI.file('/other/repo/a.py'), root),
			state: readFileFilterState('{"text":"cvat","fuzzy":true}'),
			brokenState: readFileFilterState('{'),
			wrongState: readFileFilterState('{"text":3}'),
		}, {
			pattern: 'cvat/engine',
			patternOnlyExclude: undefined,
			equal: true,
			notEqual: false,
			bothEmpty: true,
			inFolder: 'cvat/engine/a.py',
			inFallback: 'repo/a.py',
			outside: '/other/repo/a.py',
			state: { text: 'cvat', fuzzy: true },
			brokenState: { text: '', fuzzy: false },
			wrongState: { text: '', fuzzy: false },
		});
	});
});
