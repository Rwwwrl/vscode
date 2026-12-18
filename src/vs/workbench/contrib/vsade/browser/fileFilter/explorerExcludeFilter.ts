/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ITreeFilter, TreeFilterResult, TreeVisibility } from '../../../../../base/browser/ui/tree/tree.js';
import { FuzzyScore } from '../../../../../base/common/filters.js';
import { relativePath } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { equalsFileFilter, IFileFilterQuery, isFileFilterExcluded } from '../../common/fileFilter/fileFilter.js';

/** What the exclude filter needs of an item of the Explorer. */
export interface IVsadeExplorerFilterItem {
	readonly resource: URI;
	readonly isDirectory: boolean;
	readonly root: { readonly resource: URI };
}

/** How the file filter drives the exclusions of an Explorer tree. */
export interface IVsadeExplorerExcludeFilter {
	/** Sets the query whose exclusions hide items. Returns whether the tree has to filter again. */
	setQuery(query: IFileFilterQuery | undefined): boolean;
	/** Sets the folders to hide because the query leaves no file in them: relative paths by the URI of their root. */
	setEmptiedFolders(folders: ReadonlyMap<string, ReadonlySet<string>>): void;
}

/**
 * The filter of the Explorer tree with the exclusions of the file filter on top of it. A query that only excludes
 * hides items of the tree as it is, so folders still load when they open and no search lists the files to keep.
 */
export class VsadeExplorerExcludeFilter<T extends IVsadeExplorerFilterItem> implements ITreeFilter<T, FuzzyScore>, IVsadeExplorerExcludeFilter {

	private query: IFileFilterQuery | undefined;
	private emptiedFolders: ReadonlyMap<string, ReadonlySet<string>> | undefined;

	constructor(private readonly inner: ITreeFilter<T, FuzzyScore>) { }

	setQuery(query: IFileFilterQuery | undefined): boolean {
		if (equalsFileFilter(query, this.query)) {
			return false;
		}
		this.query = query;
		this.emptiedFolders = undefined;
		return true;
	}

	setEmptiedFolders(folders: ReadonlyMap<string, ReadonlySet<string>>): void {
		this.emptiedFolders = folders;
	}

	filter(element: T, parentVisibility: TreeVisibility): TreeFilterResult<FuzzyScore> {
		// The inner filter also reads the ignore files it comes across, so it sees every item
		const result = this.inner.filter(element, parentVisibility);
		if (this.query) {
			const path = relativePath(element.root.resource, element.resource);
			if (path && (isFileFilterExcluded(this.query, path, element.isDirectory) || element.isDirectory && this.emptiedFolders?.get(element.root.resource.toString())?.has(path))) {
				return TreeVisibility.Hidden;
			}
		}
		return result;
	}
}

/** The exclude filters of the Explorer views, by view. */
const excludeFilters = new WeakMap<object, IVsadeExplorerExcludeFilter>();

/** Wraps the filter of the Explorer tree of `view`, which `getVsadeExplorerExcludeFilter(view)` then drives. */
export function wrapVsadeExplorerTreeFilter<T extends IVsadeExplorerFilterItem>(inner: ITreeFilter<T, FuzzyScore>, view: object): ITreeFilter<T, FuzzyScore> {
	const filter = new VsadeExplorerExcludeFilter(inner);
	excludeFilters.set(view, filter);
	return filter;
}

/** The exclude filter `wrapVsadeExplorerTreeFilter` made for the tree of `view`. */
export function getVsadeExplorerExcludeFilter(view: object): IVsadeExplorerExcludeFilter | undefined {
	return excludeFilters.get(view);
}
