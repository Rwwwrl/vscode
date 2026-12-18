/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IAsyncDataTreeViewState } from '../../../../../base/browser/ui/tree/asyncDataTree.js';
import { TreeFindMatchType, TreeFindMode } from '../../../../../base/browser/ui/tree/abstractTree.js';
import { raceCancellation, RunOnceScheduler, Throttler } from '../../../../../base/common/async.js';
import { CancellationToken, CancellationTokenSource } from '../../../../../base/common/cancellation.js';
import { isCancellationError } from '../../../../../base/common/errors.js';
import { Event } from '../../../../../base/common/event.js';
import { Iterable } from '../../../../../base/common/iterator.js';
import { Disposable, MutableDisposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { autorun } from '../../../../../base/common/observable.js';
import { Schemas } from '../../../../../base/common/network.js';
import { relativePath } from '../../../../../base/common/resources.js';
import { generateUuid } from '../../../../../base/common/uuid.js';
import { URI } from '../../../../../base/common/uri.js';
import { localize } from '../../../../../nls.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IFileService } from '../../../../../platform/files/common/files.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../../platform/storage/common/storage.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { getExcludes, IFileQuery, ISearchComplete, ISearchConfiguration, ISearchService, QueryType } from '../../../../services/search/common/search.js';
import { ExplorerView } from '../../../files/browser/views/explorerView.js';
import { ExplorerFindProvider } from '../../../files/browser/views/explorerViewer.js';
import { ExplorerItem } from '../../../files/common/explorerModel.js';
import { getFileFilterEmptiedFolders, getFileFilterExpandedFolders, getFileFilterSearchPattern, IFileFilterQuery, isFileFilterExcludeOnly, matchesFileFilter } from '../../common/fileFilter/fileFilter.js';
import { IFileFilterTemplate } from '../../common/fileFilter/fileFilterTemplates.js';
import { getVsadeExplorerExcludeFilter, IVsadeExplorerExcludeFilter } from './explorerExcludeFilter.js';
import { IVsadeExplorerFilesFilter, registerVsadeExplorerFilterSearch } from './explorerFileFilterSearch.js';
import { FileFilterWidget } from './fileFilterWidget.js';

/** How many files the search service returns at most; the file filter then keeps those that match. */
const SEARCH_LIMIT = 20000;
/** How many matching files of a root the Explorer shows at most. */
const SHOW_LIMIT = 5000;
/** How often the filter waits half a second for the file search of the workspace to be registered. */
const MAX_PROVIDER_RETRIES = 60;

/** How the file filter reaches into the Explorer view. */
interface IExplorerFileFilterHost {
	readonly findProvider: ExplorerFindProvider;
	/** Hides what the query excludes from the tree while no filter session runs. */
	readonly excludeFilter: IVsadeExplorerExcludeFilter | undefined;
	readonly tree: {
		getInput(): ExplorerItem | ExplorerItem[] | undefined;
		hasNode(element: ExplorerItem): boolean;
		collapse(element: ExplorerItem, recursive?: boolean): boolean;
		getViewState(): IAsyncDataTreeViewState;
		scrollTop: number;
		readonly onDidChangeFindOpenState: Event<boolean>;
	};
	isBodyVisible(): boolean;
	/** Filters the items again. A `refilter` of the tree is not enough: it drops hidden items when it refreshes. */
	refresh(): Promise<void>;
	/** Builds the rows of the tree anew with the given folders open. */
	render(viewState: IAsyncDataTreeViewState): Promise<void>;
}

/**
 * Shows only the files of the workspace that match the file filter input in the Explorer. It runs the filter
 * session of the Explorer's own find (`ExplorerFindProvider`), which brings in files of folders not loaded yet, keeps
 * their folders and restores the tree when the filter is cleared, with its own search of relative paths. A query that
 * only excludes runs no session: the tree stays as it is, without the excluded files and the folders they leave empty.
 */
class ExplorerFileFilter extends Disposable {

	private readonly throttler = this._register(new Throttler());
	private readonly runTokenSource = this._register(new MutableDisposable<CancellationTokenSource>());
	private readonly refreshScheduler = this._register(new RunOnceScheduler(() => this.apply(true), 500));

	/** Whether the Explorer shows the results of the file filter. */
	private active = false;
	/** The query the Explorer shows the results of. */
	private appliedQuery: IFileFilterQuery | undefined;
	/** The view state of the tree before the filter, stored in its place when the window closes. */
	private unfilteredViewState: IAsyncDataTreeViewState | undefined;
	/** The folders that were open before or while a query excludes, as the tree forgets those it hides. */
	private readonly expandedFolders = new Set<string>();
	/** How often the filter waited for the file search to be registered. */
	private providerRetries = 0;
	/** Starts the keys of the search caches of the current results, which are dropped when files change. */
	private cacheId: string | undefined;
	private readonly cacheKeys = new Set<string>();
	/** The relative paths of all files by root, while a query only excludes, until files are added or deleted. */
	private allFiles: Promise<ReadonlyMap<string, readonly string[]>> | undefined;

	constructor(
		private readonly host: IExplorerFileFilterHost,
		private readonly widget: FileFilterWidget,
		@ISearchService private readonly searchService: ISearchService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IFileService fileService: IFileService,
		@IStorageService storageService: IStorageService,
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
	) {
		super();

		this._register(autorun(reader => {
			widget.query.read(reader);
			this.apply(false);
		}));

		// Matching files added or deleted while filtering show or go after a short pause
		this._register(fileService.onDidFilesChange(e => {
			if (this.allFiles && (e.rawAdded.length || e.rawDeleted.length)) {
				this.allFiles = undefined;
				this.refreshScheduler.schedule();
			}
			const query = this.appliedQuery;
			if (this.active && query && [...e.rawAdded, ...e.rawDeleted].some(resource => this.matches(query, resource))) {
				this.dropCache();
				this.refreshScheduler.schedule();
			}
		}));

		// The tree's own find ends the filter session when it closes; filter again
		this._register(host.tree.onDidChangeFindOpenState(open => {
			if (!open && this.active) {
				this.refreshScheduler.schedule();
			}
		}));

		// The view state the Explorer stores is the unfiltered one, so a reload does not lose the expanded folders
		this._register(storageService.onWillSaveState(() => {
			if (this.active && this.unfilteredViewState) {
				storageService.store(ExplorerView.TREE_VIEW_STATE_STORAGE_KEY, JSON.stringify(this.unfilteredViewState), StorageScope.WORKSPACE, StorageTarget.MACHINE);
			}
		}));

		this._register(toDisposable(() => this.dropCache()));
	}

	/** Filters again once the tree has its input, which it gets each time the view shows. */
	onDidSetTreeInput(): void {
		if (this.widget.query.get()) {
			this.apply(true);
		}
	}

	/** Shows the files of the current query; `refresh` keeps the scroll position for the same query. */
	private apply(refresh: boolean): void {
		this.runTokenSource.value?.cancel();
		const tokenSource = this.runTokenSource.value = new CancellationTokenSource();
		const query = this.widget.query.get();
		this.throttler.queue(() => this.run(query, refresh, tokenSource.token)).catch(error => {
			if (!isCancellationError(error)) {
				throw error;
			}
		});
	}

	private async run(query: IFileFilterQuery | undefined, refresh: boolean, token: CancellationToken): Promise<void> {
		if (token.isCancellationRequested) {
			return;
		}

		const findProvider = this.host.findProvider;
		if (!query || isFileFilterExcludeOnly(query)) {
			const changed = this.host.excludeFilter?.setQuery(query);
			// The end of a filter session renders the tree without its items first and so loses the open folders
			const viewState = this.unfilteredViewState ?? (changed ? this.host.tree.getViewState() : undefined);
			if (!query) {
				this.allFiles = undefined;
			}
			if (this.active) {
				this.active = false;
				this.appliedQuery = undefined;
				this.unfilteredViewState = undefined;
				this.dropCache();
				if (findProvider.isShowingFilterResults()) {
					await findProvider.endSession();
				}
			}
			if (viewState) {
				await this.render(viewState);
			}
			if (!query) {
				this.expandedFolders.clear();
			}
			this.widget.setWarning(undefined);
			if (query) {
				await this.hideEmptiedFolders(query, refresh, token);
			}
			return;
		}

		const tree = this.host.tree;
		if (!tree.getInput() || !this.host.isBodyVisible()) {
			return;
		}

		// The find provider leaves out roots whose file search is not registered yet (while the window starts),
		// and would show them unfiltered: wait for it
		if (this.isFileSearchPending()) {
			this.retryWhenSearchIsReady();
			return;
		}
		this.providerRetries = 0;

		if (!findProvider.isShowingFilterResults()) {
			this.unfilteredViewState = this.withHiddenFolders(tree.getViewState());
		}
		const scrollTop = refresh && this.appliedQuery === query ? tree.scrollTop : 0;
		this.active = true;
		// The search leaves out what the query excludes; the session renders the whole tree again
		this.host.excludeFilter?.setQuery(undefined);
		this.allFiles = undefined;

		let hitMaxResults = false;
		let leftOutIgnored = false;
		const registration = registerVsadeExplorerFilterSearch(token, async (root, filesFilter, searchToken) => {
			const useIgnoreFiles = !!this.configurationService.getValue<boolean>('explorer.excludeGitIgnore');
			let result = await this.search(query, root, filesFilter, useIgnoreFiles, searchToken);
			if (result.hitMaxResults && !useIgnoreFiles) {
				// Ignored files, such as a virtual environment, would take the place of the files of the project
				leftOutIgnored = true;
				result = await this.search(query, root, filesFilter, true, searchToken);
			}
			hitMaxResults ||= result.hitMaxResults;
			return result;
		});
		try {
			const result = await findProvider.find(query.include.join(' '), { findMode: TreeFindMode.Filter, matchType: TreeFindMatchType.Contiguous }, token);
			if (!result || token.isCancellationRequested) {
				return;
			}
		} finally {
			registration.dispose();
		}

		this.appliedQuery = query;
		this.fold(query);
		tree.scrollTop = scrollTop;
		if (hitMaxResults) {
			this.widget.setWarning(localize('fileFilter.limitHit', "Only some of the matching files are shown. Add terms to narrow down the filter."));
		} else {
			this.widget.setWarning(leftOutIgnored ? localize('fileFilter.ignoredLeftOut', "Too many files match, so the files that .gitignore excludes are left out.") : undefined);
		}
	}

	/** Hides the folders that hold nothing but excluded files, which only a list of all files can tell. */
	private async hideEmptiedFolders(query: IFileFilterQuery, refresh: boolean, token: CancellationToken): Promise<void> {
		if (!this.host.isBodyVisible()) {
			return;
		}
		if (this.isFileSearchPending()) {
			this.retryWhenSearchIsReady();
			return;
		}
		this.providerRetries = 0;

		// Not cancelled with the query: the next one, as the user types on, needs the same files
		const allFiles = await raceCancellation(this.allFiles ??= this.listAllFiles(), token);
		if (!allFiles || token.isCancellationRequested) {
			return;
		}
		const emptiedFolders = new Map<string, ReadonlySet<string>>();
		for (const [root, paths] of allFiles) {
			emptiedFolders.set(root, getFileFilterEmptiedFolders(query, paths));
		}
		this.host.excludeFilter?.setEmptiedFolders(emptiedFolders);
		if (refresh) {
			// Files changed, maybe while the user names a new one in the tree: keep the rows
			await this.host.refresh();
		} else {
			await this.render(this.host.tree.getViewState());
		}
	}

	/** Filters the tree again and opens the folders of `viewState` and those hidden since the query began. */
	private render(viewState: IAsyncDataTreeViewState): Promise<void> {
		return this.host.render(this.withHiddenFolders(viewState));
	}

	private withHiddenFolders(viewState: IAsyncDataTreeViewState): IAsyncDataTreeViewState {
		viewState.expanded?.forEach(folder => this.expandedFolders.add(folder));
		return { ...viewState, expanded: [...this.expandedFolders] };
	}

	private async listAllFiles(): Promise<ReadonlyMap<string, readonly string[]>> {
		const folders = this.workspaceContextService.getWorkspace().folders.filter(folder => this.searchService.schemeHasFileSearchProvider(folder.uri.scheme));
		return new Map(await Promise.all(folders.map(async ({ uri }): Promise<[string, string[]]> => {
			const { results } = await this.searchService.fileSearch({
				type: QueryType.File,
				folderQueries: [{ folder: uri, disregardIgnoreFiles: !this.configurationService.getValue<boolean>('explorer.excludeGitIgnore') }],
				excludePattern: getExcludes(this.configurationService.getValue<ISearchConfiguration>({ resource: uri })) ?? {},
			}, CancellationToken.None);
			return [uri.toString(), results.map(({ resource }) => relativePath(uri, resource) ?? '').filter(path => path)];
		})));
	}

	private retryWhenSearchIsReady(): void {
		if (this.providerRetries++ < MAX_PROVIDER_RETRIES) {
			this.refreshScheduler.schedule();
		}
	}

	private async search(query: IFileFilterQuery, root: URI, filesFilter: IVsadeExplorerFilesFilter, useIgnoreFiles: boolean, token: CancellationToken): Promise<{ files: URI[]; hitMaxResults: boolean }> {
		const filePattern = getFileFilterSearchPattern(query);
		// Include globs bring back files that ignore files leave out, so they only narrow a search without ignore files
		const template = useIgnoreFiles ? undefined : query.includeTemplates.at(0);
		const fileQuery: IFileQuery = {
			type: QueryType.File,
			folderQueries: [{ folder: root, disregardIgnoreFiles: !useIgnoreFiles }],
			excludePattern: getExcludes(this.configurationService.getValue<ISearchConfiguration>({ resource: root })) ?? {},
			...(template ? { includePattern: template.searchIncludes, ignoreGlobCase: true } : undefined),
			// The service matches the pattern fuzzily, a superset of what the filter keeps; sorting by score caches
			// the files of the root, so typing more filters the cache instead of walking the disk again. The cache
			// finds nothing for an empty pattern, so a query of templates only goes without
			...(filePattern ? { filePattern, sortByScore: true, cacheKey: this.getCacheKey(root, template, useIgnoreFiles) } : undefined),
			// Without a pattern or globs the files come in no useful order, so a limit could cut off every match
			maxResults: filePattern || template ? SEARCH_LIMIT : undefined,
		};

		let complete: ISearchComplete | undefined;
		try {
			complete = await this.searchService.fileSearch(fileQuery, token);
		} catch (error) {
			if (!isCancellationError(error)) {
				throw error;
			}
		}
		if (!complete || token.isCancellationRequested) {
			return { files: [], hitMaxResults: false };
		}

		const files: URI[] = [];
		for (const { resource } of complete.results) {
			const path = relativePath(root, resource);
			if (path && matchesFileFilter(query, path) && !filesFilter.isIgnored(resource, root, false)) {
				if (files.length === SHOW_LIMIT) {
					return { files, hitMaxResults: true };
				}
				files.push(resource);
			}
		}
		return { files, hitMaxResults: !!complete.limitHit };
	}

	/**
	 * The filter session opens every folder of its results; collapse those the query does not name, and everything
	 * below them, so only the way to the named folders is open.
	 */
	private fold(query: IFileFilterQuery): void {
		const tree = this.host.tree;
		const input = tree.getInput();
		if (!input) {
			return;
		}

		const roots = Array.isArray(input) ? input : [input];
		const getChildFolders = (folder: ExplorerItem) => Iterable.filter(folder.children.values(), child => child.isDirectory && child.isMarkedAsFiltered());
		const expanded = getFileFilterExpandedFolders(query, roots, {
			getChildFolders,
			getPath: folder => relativePath(folder.root.resource, folder.resource) ?? folder.name,
		});
		const collapse = (folder: ExplorerItem) => {
			for (const child of getChildFolders(folder)) {
				if (!expanded.has(child) && tree.hasNode(child)) {
					tree.collapse(child, true);
				} else {
					collapse(child);
				}
			}
		};
		roots.forEach(collapse);
	}

	private isFileSearchPending(): boolean {
		return this.workspaceContextService.getWorkspace().folders.some(folder => {
			const scheme = folder.uri.scheme;
			return (scheme === Schemas.file || scheme === Schemas.vscodeRemote) && !this.searchService.schemeHasFileSearchProvider(scheme);
		});
	}

	private matches(query: IFileFilterQuery, resource: URI): boolean {
		const folder = this.workspaceContextService.getWorkspaceFolder(resource);
		const path = folder && relativePath(folder.uri, resource);
		return !!path && matchesFileFilter(query, path);
	}

	/** A cache holds the files of one search by pattern only, so each root, set of globs and use of ignore files has its own. */
	private getCacheKey(root: URI, template: IFileFilterTemplate | undefined, useIgnoreFiles: boolean): string {
		this.cacheId ??= generateUuid();
		const key = `vsade.fileFilter:${this.cacheId}:${root.toString()}:${useIgnoreFiles}:${template?.id ?? ''}`;
		this.cacheKeys.add(key);
		return key;
	}

	private dropCache(): void {
		for (const key of this.cacheKeys) {
			this.searchService.clearCache(key);
		}
		this.cacheKeys.clear();
		this.cacheId = undefined;
	}
}

/** The Explorer view with the file filter input on top of its tree. */
export class VsadeExplorerView extends ExplorerView {

	private filterWidget: FileFilterWidget | undefined;
	private fileFilter: ExplorerFileFilter | undefined;
	private filterTreeContainer: HTMLElement | undefined;
	private bodySize: { height: number; width: number } | undefined;

	protected override renderBody(container: HTMLElement): void {
		super.renderBody(container);

		// The tree is rendered into `.explorer-folders-view`, which fills the body by default
		this.filterTreeContainer = this.tree.getHTMLElement().parentElement ?? undefined;

		const widget = this.filterWidget = this._register(this.instantiationService.createInstance(FileFilterWidget, this.id, this.element));
		container.prepend(widget.element);
		this._register(widget.onDidChangeHeight(() => this.bodySize && this.layoutBody(this.bodySize.height, this.bodySize.width)));
		this._register(widget.onDidRequestFocusView(() => {
			if (!this.tree.getFocus().length) {
				this.tree.focusFirst();
			}
			this.tree.domFocus();
		}));

		const host: IExplorerFileFilterHost = {
			findProvider: this.findProvider,
			excludeFilter: getVsadeExplorerExcludeFilter(this),
			tree: this.tree,
			isBodyVisible: () => this.isBodyVisible(),
			refresh: () => this.refresh(true, undefined, false),
			render: async viewState => {
				const input = this.tree.getInput();
				if (input && this.isBodyVisible()) {
					await this.tree.setInput(input, viewState);
				}
			},
		};
		this.fileFilter = this._register(this.instantiationService.createInstance(ExplorerFileFilter, host, widget));
	}

	protected override layoutBody(height: number, width: number): void {
		this.bodySize = { height, width };
		const filterHeight = this.filterWidget?.height ?? 0;
		this.filterWidget?.layout(width);
		if (this.filterTreeContainer) {
			this.filterTreeContainer.style.height = filterHeight ? `${Math.max(0, height - filterHeight)}px` : '';
		}
		super.layoutBody(Math.max(0, height - filterHeight), width);
	}

	override async setTreeInput(): Promise<void> {
		await super.setTreeInput();
		this.fileFilter?.onDidSetTreeInput();
	}
}
