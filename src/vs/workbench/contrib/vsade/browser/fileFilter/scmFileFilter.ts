/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ITreeFilter, TreeFilterResult, TreeVisibility } from '../../../../../base/browser/ui/tree/tree.js';
import { onUnexpectedError } from '../../../../../base/common/errors.js';
import { IResourceNode } from '../../../../../base/common/resourceTree.js';
import { URI } from '../../../../../base/common/uri.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { isSCMResource, isSCMResourceGroup, isSCMResourceNode } from '../../../scm/browser/util.js';
import { ISCMResource, ISCMResourceGroup } from '../../../scm/common/scm.js';
import { equalsFileFilter, getFileFilterPath, IFileFilterQuery, isFileFilterNamedFolder, matchesFileFilter } from '../../common/fileFilter/fileFilter.js';

/** What the file filter needs of the Source Control tree. */
export interface IVsadeScmFilterableTree {
	refilter(): void;
	domFocus(): void;
	focusFirst(): void;
	getFocus(): readonly unknown[];
	hasNode(element: unknown): boolean;
	expand(element: unknown, recursive?: boolean): Promise<boolean>;
	collapse(element: unknown, recursive?: boolean): boolean;
}

type ResourceNode = IResourceNode<ISCMResource, ISCMResourceGroup>;

/**
 * The filter of the Source Control tree with the file filter on top of it: it keeps what the view's own filter hides
 * hidden, and hides resources whose path does not match, folders without a matching resource below them and resource
 * groups without a matching resource. Repositories, the commit input and action buttons always stay.
 */
export class VsadeScmFileFilter<T> implements ITreeFilter<T> {

	private query: IFileFilterQuery | undefined;
	/** Whether a resource matches the current query; resources are new objects when they change. */
	private matches = new WeakMap<ISCMResource, boolean>();
	/** Whether the current query opens a folder. */
	private expanded = new WeakMap<ResourceNode, boolean>();
	/** The folders already opened or collapsed for the current query; later the user's state stays. */
	private folded = new WeakSet<ResourceNode>();
	/** Whether folders are set to the state of the query, once there was one. */
	private folding = false;
	private readonly pendingFolds: { node: ResourceNode; expand: boolean }[] = [];

	constructor(
		private readonly inner: ITreeFilter<T>,
		private readonly getTree: () => IVsadeScmFilterableTree,
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
	) { }

	setQuery(query: IFileFilterQuery | undefined): void {
		if (equalsFileFilter(query, this.query)) {
			return;
		}
		this.query = query;
		this.matches = new WeakMap();
		this.expanded = new WeakMap();
		this.folded = new WeakSet();
		this.folding ||= !!query;
		this.getTree().refilter();
	}

	/** Moves the focus to the tree, on its first row when no row has the focus. */
	focusTree(): void {
		const tree = this.getTree();
		if (!tree.getFocus().length) {
			tree.focusFirst();
		}
		tree.domFocus();
	}

	filter(element: T, parentVisibility: TreeVisibility): TreeFilterResult<void> {
		const result = this.inner.filter(element, parentVisibility);
		if (result === false || result === TreeVisibility.Hidden) {
			return result;
		}
		if (this.folding && isSCMResourceNode(element) && !element.element) {
			this.fold(element);
		}
		if (!this.query) {
			return result;
		}

		if (isSCMResource(element)) {
			return this.matchesResource(element) ? result : TreeVisibility.Hidden;
		}
		if (isSCMResourceNode(element)) {
			return this.hasMatchingResource(element) ? result : TreeVisibility.Hidden;
		}
		if (isSCMResourceGroup(element)) {
			return element.resources.some(resource => this.matchesResource(resource)) ? result : TreeVisibility.Hidden;
		}
		return result;
	}

	/**
	 * Opens a folder the first time the tree shows it for the current query when the query names it or a folder below
	 * it, and collapses it otherwise; without a query every folder opens again, as the view opens them by default.
	 */
	private fold(node: ResourceNode): void {
		if (this.folded.has(node)) {
			return;
		}
		this.folded.add(node);
		const query = this.query;
		this.pendingFolds.push({ node, expand: !query || this.opens(query, node) });
		if (this.pendingFolds.length === 1) {
			// The tree is in the middle of adding or filtering its nodes
			queueMicrotask(() => this.applyFolds());
		}
	}

	private applyFolds(): void {
		const tree = this.getTree();
		for (const { node, expand } of this.pendingFolds.splice(0)) {
			if (!tree.hasNode(node)) {
				continue;
			}
			if (expand) {
				tree.expand(node).catch(onUnexpectedError);
			} else {
				tree.collapse(node);
			}
		}
	}

	private opens(query: IFileFilterQuery, node: ResourceNode): boolean {
		let opens = this.expanded.get(node);
		if (opens === undefined) {
			opens = isFileFilterNamedFolder(query, this.getPath(node.uri, node.context.provider.rootUri));
			for (const child of node.children) {
				if (!child.element && this.opens(query, child)) {
					opens = true;
				}
			}
			this.expanded.set(node, opens);
		}
		return opens;
	}

	private getPath(uri: URI, rootUri: URI | undefined): string {
		return getFileFilterPath(uri, this.workspaceContextService.getWorkspaceFolder(uri)?.uri, rootUri);
	}

	private hasMatchingResource(node: ResourceNode): boolean {
		if (node.element && this.matchesResource(node.element)) {
			return true;
		}
		for (const child of node.children) {
			if (this.hasMatchingResource(child)) {
				return true;
			}
		}
		return false;
	}

	private matchesResource(resource: ISCMResource): boolean {
		let matches = this.matches.get(resource);
		if (matches === undefined) {
			const path = this.getPath(resource.sourceUri, resource.resourceGroup.provider.rootUri);
			matches = !!this.query && matchesFileFilter(this.query, path);
			this.matches.set(resource, matches);
		}
		return matches;
	}
}

/** The file filters of the Source Control views, by view. */
const scmFileFilters = new WeakMap<object, VsadeScmFileFilter<unknown>>();

/**
 * Wraps the filter of the Source Control tree of `view` with the file filter, which `getVsadeScmFileFilter(view)`
 * then drives. `getTree` returns the tree, created after its filter.
 */
export function wrapVsadeScmTreeFilter<T>(inner: ITreeFilter<T>, view: object, getTree: () => IVsadeScmFilterableTree, instantiationService: IInstantiationService): ITreeFilter<T> {
	const filter = instantiationService.createInstance(VsadeScmFileFilter<T>, inner, getTree);
	scmFileFilters.set(view, filter as VsadeScmFileFilter<unknown>);
	return filter;
}

/** The file filter `wrapVsadeScmTreeFilter` made for the tree of `view`. */
export function getVsadeScmFileFilter(view: object): VsadeScmFileFilter<unknown> | undefined {
	return scmFileFilters.get(view);
}
