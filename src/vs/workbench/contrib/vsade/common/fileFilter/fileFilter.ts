/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { isEqualOrParent, relativePath } from '../../../../../base/common/resources.js';
import { fuzzyContains } from '../../../../../base/common/strings.js';
import { URI } from '../../../../../base/common/uri.js';
import { RawContextKey } from '../../../../../platform/contextkey/common/contextkey.js';

export const enum FileFilterSettingId {
	Enabled = 'vsade.fileFilter.enabled',
}

export const enum FileFilterCommandId {
	Focus = 'vsade.fileFilter.focus',
	Clear = 'vsade.fileFilter.clear',
}

/** Set while the focus is in the file filter input of a view. */
export const FileFilterInputFocusContext = new RawContextKey<boolean>('vsade.fileFilter.inputFocus', false);

/** Set in the scoped context of a view that has a file filter input. */
export const FileFilterViewContext = new RawContextKey<boolean>('vsade.fileFilter.view', false);

/** Set in the scoped context of a view whose file filter input has text. */
export const FileFilterActiveContext = new RawContextKey<boolean>('vsade.fileFilter.active', false);

/** The workspace storage key that remembers the filter of a view. */
export function getFileFilterStorageKey(viewId: string): string {
	return `vsade.fileFilter.${viewId}`;
}

/** What a file filter input asks for: paths that contain every included term and none of the excluded ones. */
export interface IFileFilterQuery {
	/** Lowercase terms that must all match the path. */
	readonly include: readonly string[];
	/** Lowercase terms, written with a leading `!`, that must not occur in the path. */
	readonly exclude: readonly string[];
	/** Whether an included term matches its characters in order with gaps (fzf), instead of as a substring. */
	readonly fuzzy: boolean;
}

/** The state a file filter input persists. */
export interface IFileFilterState {
	readonly text: string;
	readonly fuzzy: boolean;
}

function normalizeTerm(term: string): string {
	return term.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
}

/**
 * Parses the text of a file filter input: terms are separated by whitespace, a term starting with `!` excludes the
 * paths that contain it. Returns `undefined` when the text filters nothing.
 */
export function parseFileFilter(text: string, fuzzy: boolean): IFileFilterQuery | undefined {
	const include: string[] = [];
	const exclude: string[] = [];
	for (const raw of text.split(/\s+/)) {
		if (raw.startsWith('!')) {
			const term = normalizeTerm(raw.substring(1));
			if (term) {
				exclude.push(term);
			}
		} else {
			const term = normalizeTerm(raw);
			if (term) {
				include.push(term);
			}
		}
	}
	return include.length || exclude.length ? { include, exclude, fuzzy } : undefined;
}

/** Whether the relative `path` (with `/` separators) passes the query. */
export function matchesFileFilter(query: IFileFilterQuery, path: string): boolean {
	const lowerPath = path.toLowerCase();
	for (const term of query.exclude) {
		if (lowerPath.includes(term)) {
			return false;
		}
	}
	for (const term of query.include) {
		if (!containsTerm(query, lowerPath, term)) {
			return false;
		}
	}
	return true;
}

function containsTerm(query: IFileFilterQuery, path: string, term: string): boolean {
	return query.fuzzy ? fuzzyContains(path, term) : path.includes(term);
}

/**
 * Whether the filter names the folder at the relative `folderPath`, so the views open it: an included term, or the
 * folder part of one (`engine` of `engine/models`), is first contained in the path at this folder. The folders on the
 * way to a named folder open too; all other folders stay collapsed, so a term that only matches file names opens
 * nothing.
 */
export function isFileFilterNamedFolder(query: IFileFilterQuery, folderPath: string): boolean {
	const path = `${folderPath.toLowerCase()}/`;
	const slash = folderPath.lastIndexOf('/');
	const parentPath = slash === -1 ? '' : `${folderPath.substring(0, slash).toLowerCase()}/`;
	for (const term of query.include) {
		const lastSlash = term.lastIndexOf('/');
		const targets = lastSlash > 0 ? [term, term.substring(0, lastSlash)] : [term];
		for (const target of targets) {
			if (containsTerm(query, path, target) && !(parentPath && containsTerm(query, parentPath, target))) {
				return true;
			}
		}
	}
	return false;
}

/** How a view's tree of folders is walked to decide which folders the filter opens. */
export interface IFileFilterFolderTree<T> {
	/** The child folders of `folder` that the filter shows. */
	getChildFolders(folder: T): Iterable<T>;
	/** The relative path of `folder`. */
	getPath(folder: T): string;
}

/** The folders below `roots` (the roots themselves left out) that the filter opens: named ones and their ancestors. */
export function getFileFilterExpandedFolders<T>(query: IFileFilterQuery, roots: Iterable<T>, tree: IFileFilterFolderTree<T>): Set<T> {
	const expanded = new Set<T>();
	const visit = (folder: T): boolean => {
		let open = isFileFilterNamedFolder(query, tree.getPath(folder));
		for (const child of tree.getChildFolders(folder)) {
			// Visit every child, so the named folders deeper down are found too
			open = visit(child) || open;
		}
		if (open) {
			expanded.add(folder);
		}
		return open;
	};
	for (const root of roots) {
		for (const child of tree.getChildFolders(root)) {
			visit(child);
		}
	}
	return expanded;
}

/**
 * The pattern to hand the file search, whose results are then matched with `matchesFileFilter`. The search matches
 * its pattern fuzzily against the relative path, so any included term gives a superset of the matches; the longest
 * one narrows the most. `undefined` when the query only excludes, which needs every file.
 */
export function getFileFilterSearchPattern(query: IFileFilterQuery): string | undefined {
	let longest: string | undefined;
	for (const term of query.include) {
		if (!longest || term.length > longest.length) {
			longest = term;
		}
	}
	return longest;
}

/** Two queries filter the same paths. */
export function equalsFileFilter(a: IFileFilterQuery | undefined, b: IFileFilterQuery | undefined): boolean {
	if (!a || !b) {
		return a === b;
	}
	return a.fuzzy === b.fuzzy && a.include.join('\n') === b.include.join('\n') && a.exclude.join('\n') === b.exclude.join('\n');
}

/**
 * The path a file filter matches for `resource`: relative to the workspace folder that holds it, else to
 * `fallbackRoot` (such as the repository), else the path of the resource.
 */
export function getFileFilterPath(resource: URI, workspaceFolder: URI | undefined, fallbackRoot?: URI): string {
	for (const root of [workspaceFolder, fallbackRoot]) {
		if (root && isEqualOrParent(resource, root)) {
			const path = relativePath(root, resource);
			if (path !== undefined) {
				return path;
			}
		}
	}
	return resource.path;
}

/** Reads a persisted filter state defensively. */
export function readFileFilterState(raw: string | undefined): IFileFilterState {
	if (raw) {
		try {
			const value: unknown = JSON.parse(raw);
			if (value && typeof value === 'object') {
				const { text, fuzzy } = value as Partial<Record<keyof IFileFilterState, unknown>>;
				return { text: typeof text === 'string' ? text : '', fuzzy: fuzzy === true };
			}
		} catch {
			// a broken value is an empty filter
		}
	}
	return { text: '', fuzzy: false };
}
