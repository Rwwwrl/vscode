/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { TreeVisibility } from '../../../../../../base/browser/ui/tree/tree.js';
import { IResourceNode, ResourceTree } from '../../../../../../base/common/resourceTree.js';
import { URI } from '../../../../../../base/common/uri.js';
import { mock } from '../../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { testWorkspace } from '../../../../../../platform/workspace/test/common/testWorkspace.js';
import { TestContextService } from '../../../../../test/common/workbenchTestServices.js';
import { ISCMProvider, ISCMRepository, ISCMResource, ISCMResourceGroup } from '../../../../scm/common/scm.js';
import { parseFileFilter } from '../../../common/fileFilter/fileFilter.js';
import { IVsadeScmFilterableTree, VsadeScmFileFilter } from '../../../browser/fileFilter/scmFileFilter.js';

type Element = ISCMRepository | ISCMResourceGroup | ISCMResource | IResourceNode<ISCMResource, ISCMResourceGroup>;

suite('File Filter: Source Control', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	test('hides resources, folders and groups without a matching file, and opens only the folders it names', async () => {
		const provider = new class extends mock<ISCMProvider>() {
			override readonly id = 'git';
			override readonly rootUri = URI.file('/work/project');
		};
		const resources: ISCMResource[] = [];
		const changes = new class extends mock<ISCMResourceGroup>() {
			override readonly id = 'workingTree';
			override readonly provider = provider;
			override readonly resources = resources;
			override readonly hideWhenEmpty = false;
			override readonly resourceTree: ResourceTree<ISCMResource, ISCMResourceGroup> = new ResourceTree(this, provider.rootUri);
		};
		const staged = new class extends mock<ISCMResourceGroup>() {
			override readonly id = 'index';
			override readonly provider = provider;
			override readonly resources: ISCMResource[] = [];
			override readonly hideWhenEmpty = true;
		};
		for (const path of ['cvat/engine/models.py', 'cvat/engine/tests/test_models.py', 'billing/settings/base.py']) {
			const resource = new class extends mock<ISCMResource>() {
				override readonly sourceUri = URI.joinPath(provider.rootUri!, path);
				override readonly resourceGroup = changes;
			};
			resources.push(resource);
			changes.resourceTree.add(resource.sourceUri, resource);
		}
		const repository = new class extends mock<ISCMRepository>() {
			override readonly provider = provider;
		};

		let refilters = 0;
		const folds: string[] = [];
		const tree = new class implements IVsadeScmFilterableTree {
			refilter() { refilters++; }
			domFocus() { }
			focusFirst() { }
			getFocus() { return []; }
			hasNode() { return true; }
			async expand(element: unknown) { folds.push(`expand ${(element as IResourceNode<ISCMResource, ISCMResourceGroup>).relativePath}`); return true; }
			collapse(element: unknown) { folds.push(`collapse ${(element as IResourceNode<ISCMResource, ISCMResourceGroup>).relativePath}`); return true; }
		};
		// The view's own filter hides empty groups that ask for it
		const inner = { filter: (element: Element) => element !== staged || staged.resources.length > 0 || !staged.hideWhenEmpty };
		const workspace = new TestContextService(testWorkspace(URI.file('/work/project')));
		const filter = new VsadeScmFileFilter<Element>(inner, () => tree, workspace);

		const root = changes.resourceTree.root;
		const cvat = root.get('cvat')!;
		const engine = cvat.get('engine')!;
		const tests = engine.get('tests')!;
		const billing = root.get('billing')!;
		const elements: Record<string, Element> = { repository, changes, staged, cvat, 'cvat/engine': engine, 'cvat/engine/tests': tests, billing, ...Object.fromEntries(resources.map(resource => [resource.sourceUri.path, resource])) };
		const visible = () => Object.entries(elements)
			.filter(([, element]) => {
				const result = filter.filter(element, TreeVisibility.Visible);
				return result !== false && result !== TreeVisibility.Hidden;
			})
			.map(([name]) => name);

		const unfiltered = visible();
		await Promise.resolve();
		const foldsWithoutQuery = folds.splice(0);
		filter.setQuery(parseFileFilter('cvat/engine', false));
		visible();
		await Promise.resolve();
		const foldsOfQuery = folds.splice(0);
		visible();
		await Promise.resolve();
		const foldsAgain = folds.splice(0);
		filter.setQuery(parseFileFilter('cvat/engine !tests', false));
		const filtered = visible();
		filter.setQuery(parseFileFilter('cvat/engine  !tests', false));
		const sameQuery = refilters;
		filter.setQuery(parseFileFilter('nothing', false));
		const nothing = visible();
		filter.setQuery(undefined);
		const cleared = visible();
		await Promise.resolve();

		assert.deepStrictEqual({ foldsWithoutQuery, foldsOfQuery, foldsAgain, foldsCleared: folds.filter(fold => fold.startsWith('expand')).length, unfiltered, filtered, sameQuery, nothing, refilters, cleared }, {
			foldsWithoutQuery: [],
			foldsOfQuery: ['expand /cvat', 'expand /cvat/engine', 'collapse /cvat/engine/tests', 'collapse /billing'],
			foldsAgain: [],
			foldsCleared: 6,
			unfiltered: ['repository', 'changes', 'cvat', 'cvat/engine', 'cvat/engine/tests', 'billing', '/work/project/cvat/engine/models.py', '/work/project/cvat/engine/tests/test_models.py', '/work/project/billing/settings/base.py'],
			filtered: ['repository', 'changes', 'cvat', 'cvat/engine', '/work/project/cvat/engine/models.py'],
			sameQuery: 2,
			nothing: ['repository'],
			refilters: 4,
			cleared: unfiltered,
		});
	});
});
