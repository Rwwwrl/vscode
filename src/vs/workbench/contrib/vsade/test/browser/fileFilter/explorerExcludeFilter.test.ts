/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { TreeVisibility } from '../../../../../../base/browser/ui/tree/tree.js';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { IVsadeExplorerFilterItem, VsadeExplorerExcludeFilter } from '../../../browser/fileFilter/explorerExcludeFilter.js';
import { parseFileFilter } from '../../../common/fileFilter/fileFilter.js';
import { compileFileFilterTemplates } from '../../../common/fileFilter/fileFilterTemplates.js';

suite('File Filter: Explorer exclusions', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	test('hides excluded files and folders, and keeps what the inner filter hides hidden', () => {
		// The name of the root contains an excluded term and must not count
		const root = { resource: URI.file('/work/engine') };
		const item = (path: string): IVsadeExplorerFilterItem => ({ resource: URI.joinPath(root.resource, path), isDirectory: path.endsWith('/') || !path, root });
		const paths = ['', 'cvat/', 'cvat/engine/', 'cvat/engine/models/', 'cvat/engine/models.py', 'cvat/engine/views.py', 'docs/', 'docs/a.md', 'ignored.py'];

		const seen: string[] = [];
		const filter = new VsadeExplorerExcludeFilter<IVsadeExplorerFilterItem>({
			filter: element => {
				seen.push(element.resource.path);
				return !element.resource.path.endsWith('ignored.py');
			}
		});
		const templates = compileFileFilterTemplates({ py: ['*.py'], docs: ['docs/'], docsButMd: ['docs/', '!*.md'] });
		const hidden = (text: string) => {
			const changed = filter.setQuery(parseFileFilter(text, false, templates));
			return [changed, hiddenPaths()];
		};
		const hiddenPaths = () => paths.filter(path => {
			const result = filter.filter(item(path), TreeVisibility.Visible);
			return result === false || result === TreeVisibility.Hidden;
		});
		const hiddenWithEmptied = (text: string, emptied: string[]) => {
			filter.setQuery(parseFileFilter(text, false, templates));
			filter.setEmptiedFolders(new Map([[root.resource.toString(), new Set(emptied)]]));
			return hiddenPaths();
		};

		assert.deepStrictEqual({
			none: hidden(''),
			path: hidden('!engine/models'),
			samePath: hidden(' !engine/models '),
			folder: hidden('!engine/'),
			files: hidden('!?py'),
			folderTemplate: hidden('!?docs'),
			folderTemplateWithExceptions: hidden('!?docsButMd'),
			emptiedFolders: hiddenWithEmptied('!?py', ['cvat', 'cvat/engine']),
			combined: hidden('!?docs !views'),
			cleared: hidden(''),
			seen: seen.length,
		}, {
			none: [false, ['ignored.py']],
			path: [true, ['cvat/engine/models/', 'cvat/engine/models.py', 'ignored.py']],
			samePath: [false, ['cvat/engine/models/', 'cvat/engine/models.py', 'ignored.py']],
			folder: [true, ['cvat/engine/', 'cvat/engine/models/', 'cvat/engine/models.py', 'cvat/engine/views.py', 'ignored.py']],
			files: [true, ['cvat/engine/models.py', 'cvat/engine/views.py', 'ignored.py']],
			folderTemplate: [true, ['docs/', 'docs/a.md', 'ignored.py']],
			folderTemplateWithExceptions: [true, ['ignored.py']],
			emptiedFolders: ['cvat/', 'cvat/engine/', 'cvat/engine/models.py', 'cvat/engine/views.py', 'ignored.py'],
			combined: [true, ['cvat/engine/views.py', 'docs/', 'docs/a.md', 'ignored.py']],
			cleared: [true, ['ignored.py']],
			seen: paths.length * 10,
		});
	});
});
