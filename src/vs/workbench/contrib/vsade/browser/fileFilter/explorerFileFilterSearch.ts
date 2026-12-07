/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { IDisposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { URI } from '../../../../../base/common/uri.js';

/** A root of the Explorer, as the find provider of the Explorer has it. */
export interface IVsadeExplorerFilterRoot {
	readonly resource: URI;
}

/** The files filter of the Explorer: `files.exclude` and `.gitignore`. */
export interface IVsadeExplorerFilesFilter {
	isIgnored(resource: URI, rootResource: URI, isDirectory: boolean): boolean;
}

/** The files to show under one root, in the shape the find provider of the Explorer builds its filter results from. */
export interface IVsadeExplorerFilterResult<R extends IVsadeExplorerFilterRoot> {
	readonly explorerRoot: R;
	readonly files: URI[];
	readonly directories: URI[];
	readonly hitMaxResults: boolean;
}

/** Searches the files of `root` that pass the file filter. */
export type VsadeExplorerFilterSearch = (root: URI, filesFilter: IVsadeExplorerFilesFilter, token: CancellationToken) => Promise<{ files: URI[]; hitMaxResults: boolean }>;

/** The searches of the file filter runs, by the cancellation token of the find they are for. */
const searches = new WeakMap<CancellationToken, VsadeExplorerFilterSearch>();

/**
 * Makes the find of the Explorer that runs with `token` search with `search` instead of matching file names, so the
 * filter session it builds shows the files of the file filter input.
 */
export function registerVsadeExplorerFilterSearch(token: CancellationToken, search: VsadeExplorerFilterSearch): IDisposable {
	searches.set(token, search);
	return toDisposable(() => searches.delete(token));
}

/**
 * The results of the find of the Explorer that runs with `token`, when the file filter started it, else `undefined`
 * and the find searches as usual.
 */
export function getVsadeExplorerFilterResults<R extends IVsadeExplorerFilterRoot>(token: CancellationToken, roots: readonly R[], filesFilter: IVsadeExplorerFilesFilter): Promise<IVsadeExplorerFilterResult<R>[]> | undefined {
	const search = searches.get(token);
	if (!search) {
		return undefined;
	}
	return Promise.all(roots.map(async root => {
		const { files, hitMaxResults } = await search(root.resource, filesFilter, token);
		return { explorerRoot: root, files, directories: [], hitMaxResults };
	}));
}
