/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { CancellationError } from '../../../../../../base/common/errors.js';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { Range } from '../../../../../../editor/common/core/range.js';
import { IConfigurationService } from '../../../../../../platform/configuration/common/configuration.js';
import { TestConfigurationService } from '../../../../../../platform/configuration/test/common/testConfigurationService.js';
import { IWorkspaceContextService, toWorkspaceFolder } from '../../../../../../platform/workspace/common/workspace.js';
import { Workspace } from '../../../../../../platform/workspace/test/common/testWorkspace.js';
import { IFileMatch, ISearchService, ITextQuery } from '../../../../../services/search/common/search.js';
import { workbenchInstantiationService } from '../../../../../test/browser/workbenchTestServices.js';
import { TestContextService } from '../../../../../test/common/workbenchTestServices.js';
import { IBranchChangesService } from '../../../browser/branchChanges/branchChangesService.js';
import { MultibufferModel } from '../../../browser/multibuffer/multibufferModel.js';
import { MultibufferTextSearch } from '../../../browser/multibuffer/multibufferTextSearch.js';
import { FileFilterSettingId } from '../../../common/fileFilter/fileFilter.js';
import { IMultibufferTextQuery, MultibufferSettingId } from '../../../common/multibuffer/multibuffer.js';

suite('Multibuffer Text Search', () => {

	const disposables = ensureNoDisposablesAreLeakedInTestSuite();

	const root = URI.file('/workspace');
	const query: IMultibufferTextQuery = { pattern: 'money', isRegExp: false, isCaseSensitive: false, isWordMatch: false };

	/** A file with two matches. */
	function fileMatch(path: string): IFileMatch {
		return {
			resource: URI.joinPath(root, path),
			results: [0, 5].map(line => ({ previewText: 'money', rangeLocations: [{ source: new Range(line, 0, line, 5), preview: new Range(0, 0, 0, 5) }] })),
		};
	}

	function createSearch(text: string, maxResults: number): { search: MultibufferTextSearch; model: MultibufferModel; queries: ITextQuery[] } {
		const instantiationService = workbenchInstantiationService(undefined, disposables);
		instantiationService.stub(IConfigurationService, new TestConfigurationService({
			editor: { wordSeparators: '' },
			[MultibufferSettingId.MaxResults]: maxResults,
			[FileFilterSettingId.Templates]: { py: ['*.py'] },
		}));
		instantiationService.stub(IWorkspaceContextService, new TestContextService(new Workspace('test', [toWorkspaceFolder(root)])));
		instantiationService.stub(IBranchChangesService, {});
		const queries: ITextQuery[] = [];
		instantiationService.stub(ISearchService, {
			textSearch: async (textQuery, token, onProgress) => {
				queries.push(textQuery);
				const results = ['engine/a.py', 'engine/b.ts', 'engine/tests/c.py', 'ui/d.py'].map(fileMatch);
				for (const result of results) {
					onProgress?.(result);
					if (token?.isCancellationRequested) {
						throw new CancellationError();
					}
				}
				return { results, messages: [], limitHit: false };
			},
		});
		const model = disposables.add(new MultibufferModel('test', [], 2));
		return { search: disposables.add(instantiationService.createInstance(MultibufferTextSearch, model, undefined, { text, fuzzy: false })), model, queries };
	}

	function describe(model: MultibufferModel) {
		return { files: model.items.get().map(item => item.resource.path), limitHit: model.limitHit.get(), message: model.message.get(), isLoading: model.isLoading.get() };
	}

	test('shows only the files that match the file filter', async () => {
		const { search, model, queries } = createSearch('?py !tests', 100);
		await search.run(query);
		const filtered = describe(model);
		await search.setFileFilter({ text: 'nothing', fuzzy: false });
		const nothing = describe(model);
		await search.setFileFilter({ text: '', fuzzy: false });
		assert.deepStrictEqual({ filtered, excluded: Object.keys(queries[0].excludePattern ?? {}), nothing, all: describe(model).files.length }, {
			filtered: { files: ['/workspace/engine/a.py', '/workspace/ui/d.py'], limitHit: false, message: undefined, isLoading: false },
			excluded: ['**/*tests*', '**/*tests*/**'],
			nothing: { files: [], limitHit: false, message: 'No results found in the files that match the filter.', isLoading: false },
			all: 4,
		});
	});

	test('counts only the matches it shows towards the limit, and stops the search there', async () => {
		const { search, model } = createSearch('?py', 4);
		await search.run(query);
		assert.deepStrictEqual(describe(model), {
			files: ['/workspace/engine/a.py', '/workspace/engine/tests/c.py'],
			limitHit: true,
			message: undefined,
			isLoading: false,
		});
	});
});
