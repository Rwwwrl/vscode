/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ResourceTree } from '../../../../../../base/common/resourceTree.js';
import { URI } from '../../../../../../base/common/uri.js';
import { mock } from '../../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { ISCMProvider, ISCMResource, ISCMResourceGroup } from '../../../../scm/common/scm.js';
import { getVsadeScmDragResources } from '../../../browser/scmRepositories/scmFolderDragAndDrop.js';

suite('Source Control folder drag and drop', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('drags changed files and folders, once each, and leaves groups out', () => {
		const group = new class extends mock<ISCMResourceGroup>() {
			override readonly provider = new class extends mock<ISCMProvider>() { }();
			override readonly resources: ISCMResource[] = [];
		}();
		const resource = (path: string) => new class extends mock<ISCMResource>() {
			override readonly sourceUri = URI.file(path);
			override readonly resourceGroup = group;
		}();

		const file = resource('/repo/a/file.ts');
		const tree = new ResourceTree<ISCMResource, ISCMResourceGroup>(group, URI.file('/repo'));
		tree.add(file.sourceUri, file);
		const folder = tree.root.get('a')!;

		const result = getVsadeScmDragResources([group, folder, file, folder, resource('/repo/b.ts')]);

		assert.deepStrictEqual(result.map(({ resource, isDirectory }) => ({ path: resource.path, isDirectory })), [
			{ path: '/repo/a', isDirectory: true },
			{ path: '/repo/a/file.ts', isDirectory: undefined },
			{ path: '/repo/b.ts', isDirectory: undefined },
		]);
	});
});
