/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IAsyncDataTreeViewState } from '../../../../../base/browser/ui/tree/asyncDataTree.js';
import { TreeFindMatchType, TreeFindMode } from '../../../../../base/browser/ui/tree/abstractTree.js';
import { RunOnceScheduler, Throttler } from '../../../../../base/common/async.js';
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
import { getFileFilterExpandedFolders, getFileFilterSearchPattern, IFileFilterQuery, matchesFileFilter } from '../../common/fileFilter/fileFilter.js';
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
	readonly tree: {
		getInput(): ExplorerItem | ExplorerItem[] | undefined;
		hasNode(element: ExplorerItem): boolean;
		collapse(element: ExplorerItem, recursive?: boolean): boolean;
		getViewState(): IAsyncDataTreeViewState;
		scrollTop: number;
		readonly onDidChangeFindOpenState: Event<boolean>;
	};
	isBodyVisible(): boolean;
}

/**
 * Shows only the files of the workspace that match the file filter input in the Explorer. It runs the filter
 * session of the Explorer's own find (`ExplorerFindProvider`), which brings in files of folders not loaded yet, keeps
 * their folders and restores the tree when the filter is cleared, with its own search of relative paths.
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
	/** How often the filter waited for the file search to be registered. */
	private providerRetries = 0;
	/** The search cache of the current results, dropped when files change. */
	private cacheKey: string | undefined;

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
		if (!query) {
			if (this.active) {
				this.active = false;
				this.appliedQuery = undefined;
				this.unfilteredViewState = undefined;
				this.dropCache();
				if (findProvider.isShowingFilterResults()) {
					await findProvider.endSession();
				}
			}
			this.widget.setWarning(undefined);
			return;
		}

		const tree = this.host.tree;
		if (!tree.getInput() || !this.host.isBodyVisible()) {
			return;
		}

		// The find provider leaves out roots whose file search is not registered yet (while the window starts),
		// and would show them unfiltered: wait for it
		if (this.isFileSearchPending()) {
			if (this.providerRetries++ < MAX_PROVIDER_RETRIES) {
				this.refreshScheduler.schedule();
			}
			return;
		}
		this.providerRetries = 0;

		if (!findProvider.isShowingFilterResults()) {
			this.unfilteredViewState = tree.getViewState();
		}
		const scrollTop = refresh && this.appliedQuery === query ? tree.scrollTop : 0;
		this.active = true;
		this.cacheKey ??= `vsade.fileFilter:${generateUuid()}`;

		let hitMaxResults = false;
		const registration = registerVsadeExplorerFilterSearch(token, async (root, filesFilter, searchToken) => {
			const result = await this.search(query, root, filesFilter, searchToken);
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
		this.widget.setWarning(hitMaxResults ? localize('fileFilter.limitHit', "Only some of the matching files are shown. Add terms to narrow down the filter.") : undefined);
	}

	private async search(query: IFileFilterQuery, root: URI, filesFilter: IVsadeExplorerFilesFilter, token: CancellationToken): Promise<{ files: URI[]; hitMaxResults: boolean }> {
		const fileQuery: IFileQuery = {
			type: QueryType.File,
			folderQueries: [{
				folder: root,
				disregardIgnoreFiles: !this.configurationService.getValue<boolean>('explorer.excludeGitIgnore'),
			}],
			// The service matches the pattern fuzzily, a superset of what the filter keeps; sorting by score caches
			// the files of the root, so typing more filters the cache instead of walking the disk again
			filePattern: getFileFilterSearchPattern(query),
			sortByScore: true,
			cacheKey: this.cacheKey,
			excludePattern: getExcludes(this.configurationService.getValue<ISearchConfiguration>({ resource: root })) ?? {},
			maxResults: SEARCH_LIMIT,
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

	private dropCache(): void {
		if (this.cacheKey) {
			this.searchService.clearCache(this.cacheKey);
			this.cacheKey = undefined;
		}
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
			tree: this.tree,
			isBodyVisible: () => this.isBodyVisible(),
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
