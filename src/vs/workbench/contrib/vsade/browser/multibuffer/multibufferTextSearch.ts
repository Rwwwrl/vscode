/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken, CancellationTokenSource } from '../../../../../base/common/cancellation.js';
import { isCancellationError } from '../../../../../base/common/errors.js';
import { Disposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { IObservable, observableValue, transaction } from '../../../../../base/common/observable.js';
import { isEqual } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { localize } from '../../../../../nls.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { QueryBuilder } from '../../../../services/search/common/queryBuilder.js';
import { IFileMatch, ISearchService, ITextQuery, isFileMatch, resultIsMatch } from '../../../../services/search/common/search.js';
import { hasModifiedSide, withoutRepositoryRoots } from '../../common/branchChanges/branchChanges.js';
import { getFileFilterExcludeGlobs, IFileFilterState } from '../../common/fileFilter/fileFilter.js';
import { IMultibufferTextQuery, isSameMultibufferTextQuery, MultibufferSearchScope, MultibufferSettingId } from '../../common/multibuffer/multibuffer.js';
import { mapTextSearchResults } from '../../common/multibuffer/multibufferSearchResults.js';
import { BranchChangesState } from '../branchChanges/branchChangesModel.js';
import { IBranchChangesService } from '../branchChanges/branchChangesService.js';
import { createMultibufferFileFilter, IMultibufferFileFilter } from './multibufferFileFilter.js';
import { MultibufferModel } from './multibufferModel.js';

/**
 * The most matches a search with a file filter goes through, those in files the filter hides among them, so that a common
 * word with a filter that hides nearly every file ends in good time. A higher `vsade.multibuffer.maxResults` raises it.
 */
const MAX_UNFILTERED_RESULTS = 100_000;

/** The title of a text search multibuffer, which tells its query and what it searches. */
export function getTextSearchTitle(query: IMultibufferTextQuery, scope: MultibufferSearchScope | undefined): string {
	if (scope === MultibufferSearchScope.BranchChanges) {
		return query.pattern
			? localize('multibuffer.searchBranchChangesTitle', "Search Branch Changes: {0}", query.pattern)
			: localize('multibuffer.searchBranchChangesTitleEmpty', "Search Branch Changes");
	}
	return query.pattern
		? localize('multibuffer.searchTitle', "Search: {0}", query.pattern)
		: localize('multibuffer.searchTitleEmpty', "Search");
}

/** The files a search of `scope` searches, or why there are none to search. */
type ScopeFiles = { readonly kind: 'files'; readonly files: URI[] } | { readonly kind: 'message'; readonly message: string };

/**
 * Searches the workspace, or only the files of a scope, for a text search multibuffer and puts the results into its
 * model, all at once when the search completes. A new search cancels the one that runs. The files of a scope are read
 * again for each search, so that they follow the changes of the branch.
 */
export class MultibufferTextSearch extends Disposable {

	private readonly _query = observableValue<IMultibufferTextQuery>(this, { pattern: '', isRegExp: false, isCaseSensitive: false, isWordMatch: false });
	readonly query: IObservable<IMultibufferTextQuery> = this._query;

	private running: CancellationTokenSource | undefined;
	private readonly queryBuilder: QueryBuilder;

	/**
	 * @param scope The files it searches; the whole workspace when undefined.
	 * @param _fileFilter The file filter input, which leaves out files of those.
	 */
	constructor(
		private readonly model: MultibufferModel,
		readonly scope: MultibufferSearchScope | undefined,
		private _fileFilter: IFileFilterState,
		@ISearchService private readonly searchService: ISearchService,
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IBranchChangesService private readonly branchChangesService: IBranchChangesService,
		@IInstantiationService instantiationService: IInstantiationService,
	) {
		super();
		this.queryBuilder = instantiationService.createInstance(QueryBuilder);
		this._register(toDisposable(() => this.running?.dispose(true)));
	}

	get fileFilter(): IFileFilterState {
		return this._fileFilter;
	}

	/** Searches again for the same query in the files that pass `fileFilter`. */
	setFileFilter(fileFilter: IFileFilterState): Promise<void> {
		this._fileFilter = fileFilter;
		return this.run(this._query.get());
	}

	async run(query: IMultibufferTextQuery): Promise<void> {
		const isSameQuery = isSameMultibufferTextQuery(query, this._query.get());
		this.running?.dispose(true);
		const cts = this.running = new CancellationTokenSource();
		const contextLines = this.configurationService.getValue<number>(MultibufferSettingId.ContextLines) ?? 6;
		transaction(tx => {
			this._query.set(query, tx);
			this.model.title.set(getTextSearchTitle(query, this.scope), tx);
			this.model.message.set(undefined, tx);
			this.model.limitHit.set(false, tx);
			this.model.isLoading.set(!!query.pattern, tx);
			if (!query.pattern) {
				this.model.setFiles([], contextLines, tx);
			}
		});
		if (!query.pattern) {
			return;
		}

		const folders = this.workspaceContextService.getWorkspace().folders.map(folder => folder.uri);
		try {
			const filter = createMultibufferFileFilter(this._fileFilter, this.configurationService, this.workspaceContextService);
			const scopeFiles = this.scope ? await this.getScopeFiles(this.scope, filter) : undefined;
			if (cts.token.isCancellationRequested) {
				return;
			}
			if (scopeFiles?.kind === 'message') {
				transaction(tx => {
					this.model.setFiles([], contextLines, tx);
					this.model.message.set(scopeFiles.message, tx);
					this.model.isLoading.set(false, tx);
				});
				return;
			}
			const maxResults = this.configurationService.getValue<number>(MultibufferSettingId.MaxResults) ?? 5000;
			const resultFilter = scopeFiles ? undefined : filter;
			const excludeGlobs = resultFilter ? getFileFilterExcludeGlobs(resultFilter.query) : [];
			const textQuery = this.queryBuilder.text({
				pattern: query.pattern,
				isRegExp: query.isRegExp,
				isCaseSensitive: query.isCaseSensitive,
				isWordMatch: query.isWordMatch,
			}, folders, {
				_reason: 'vsade.multibuffer',
				maxResults: resultFilter ? Math.max(maxResults, MAX_UNFILTERED_RESULTS) : maxResults,
				changedFileUris: scopeFiles?.files,
				...(excludeGlobs.length ? { excludePattern: [{ pattern: excludeGlobs }], ignoreGlobCase: true } : undefined),
			});
			const complete = resultFilter
				? await this.searchFiltered(textQuery, resultFilter, maxResults, cts.token)
				: await this.searchService.textSearch(textQuery, cts.token);
			if (cts.token.isCancellationRequested) {
				return;
			}
			const files = mapTextSearchResults(complete.results);
			transaction(tx => {
				this.model.setFiles(files, contextLines, tx, isSameQuery);
				this.model.limitHit.set(!!complete.limitHit, tx);
				this.model.message.set(files.length === 0
					? (folders.length === 0 && !scopeFiles ? localize('multibuffer.noFolder', "Open a folder to search in.") : filter ? localize('multibuffer.noFilteredResults', "No results found in the files that match the filter.") : localize('multibuffer.noResults', "No results found."))
					: undefined, tx);
				this.model.isLoading.set(false, tx);
			});
		} catch (error) {
			if (cts.token.isCancellationRequested || isCancellationError(error)) {
				return;
			}
			transaction(tx => {
				this.model.setFiles([], contextLines, tx);
				this.model.message.set(error instanceof Error ? error.message : String(error), tx);
				this.model.isLoading.set(false, tx);
			});
		} finally {
			if (this.running === cts) {
				this.running = undefined;
				cts.dispose();
			}
		}
	}

	/**
	 * Searches for the matches in the files that `filter` shows, up to `maxResults` of them. The filter applies to the
	 * results rather than to the search, whose own include patterns would bring back files that `.gitignore` leaves out.
	 */
	private async searchFiltered(textQuery: ITextQuery, filter: IMultibufferFileFilter, maxResults: number, token: CancellationToken): Promise<{ results: IFileMatch[]; limitHit: boolean }> {
		const results: IFileMatch[] = [];
		let count = 0;
		const enough = new CancellationTokenSource(token);
		try {
			const complete = await this.searchService.textSearch(textQuery, enough.token, item => {
				if (count >= maxResults || !isFileMatch(item) || !filter.matches(item.resource)) {
					return;
				}
				results.push(item);
				for (const result of item.results ?? []) {
					count += resultIsMatch(result) ? result.rangeLocations.length : 0;
				}
				if (count >= maxResults) {
					enough.cancel();
				}
			});
			return { results, limitHit: !!complete.limitHit || count >= maxResults };
		} catch (error) {
			// The search it ended itself has all the results it needs
			if (count >= maxResults && !token.isCancellationRequested) {
				return { results, limitHit: true };
			}
			throw error;
		} finally {
			enough.dispose();
		}
	}

	private async getScopeFiles(scope: MultibufferSearchScope, filter: IMultibufferFileFilter | undefined): Promise<ScopeFiles> {
		switch (scope) {
			case MultibufferSearchScope.BranchChanges: {
				const models = this.branchChangesService.shownModels.get();
				if (!models.length) {
					return { kind: 'message', message: localize('multibuffer.branchChanges.noRepository', "There is no git repository to search the branch changes of.") };
				}
				// The changes of the whole branch of every shown repository, whatever commits are selected
				const roots = this.branchChangesService.repositories.get().map(repository => repository.provider.rootUri!);
				const changes = await Promise.all(models.map(async model => {
					const modelChanges = await model.readAllChanges();
					return modelChanges && withoutRepositoryRoots(modelChanges, roots.filter(root => !isEqual(root, model.root)));
				}));
				if (changes.every(modelChanges => !modelChanges)) {
					return {
						kind: 'message',
						message: models.some(model => model.state.get() === BranchChangesState.NoBase)
							? localize('multibuffer.branchChanges.noBase', "The branch has no base to compare with: run Branch Changes: Choose Base...")
							: localize('multibuffer.branchChanges.noHistory', "The branch changes of this repository cannot be read.")
					};
				}
				// A deleted file has no text to search
				const files = changes.map(modelChanges => (modelChanges ?? []).filter(hasModifiedSide).map(change => change.uri));
				if (files.every(modelFiles => !modelFiles.length)) {
					return { kind: 'message', message: localize('multibuffer.branchChanges.noChanges', "The branch has no changed files.") };
				}
				const shownFiles = filter ? files.flatMap((modelFiles, index) => modelFiles.filter(file => filter.matches(file, models[index].root))) : files.flat();
				return shownFiles.length > 0 ? { kind: 'files', files: shownFiles } : { kind: 'message', message: localize('multibuffer.branchChanges.noFilteredChanges', "The branch has no changed files that match the filter.") };
			}
		}
	}
}
