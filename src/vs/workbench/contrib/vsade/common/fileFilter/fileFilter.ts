/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { equals } from '../../../../../base/common/arrays.js';
import { isEqualOrParent, relativePath } from '../../../../../base/common/resources.js';
import { fuzzyContains } from '../../../../../base/common/strings.js';
import { URI } from '../../../../../base/common/uri.js';
import { RawContextKey } from '../../../../../platform/contextkey/common/contextkey.js';
import { IFileFilterTemplate } from './fileFilterTemplates.js';

export const enum FileFilterSettingId {
	Enabled = 'vsade.fileFilter.enabled',
	Templates = 'vsade.fileFilter.templates',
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

/** What a file filter input asks for: paths that match every included term and template and none of the excluded ones. */
export interface IFileFilterQuery {
	/** Lowercase terms that must all match the path. */
	readonly include: readonly string[];
	/** Lowercase terms, written with a leading `!`, that must not occur in the path. */
	readonly exclude: readonly string[];
	/** Templates, written `?name`, that must all match the path. */
	readonly includeTemplates: readonly IFileFilterTemplate[];
	/** Templates, written `!?name`, that must not match the path. */
	readonly excludeTemplates: readonly IFileFilterTemplate[];
	/** Whether an included term matches its characters in order with gaps (fzf), instead of as a substring. */
	readonly fuzzy: boolean;
}

/** The state a file filter input persists. */
export interface IFileFilterState {
	readonly text: string;
	readonly fuzzy: boolean;
}

/** The state of a file filter input that filters nothing. */
export const EMPTY_FILE_FILTER_STATE: IFileFilterState = { text: '', fuzzy: false };

function normalizeTerm(term: string): string {
	return term.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
}

/** The name in a `?name` term, lowercase as templates are keyed, or `undefined` for other terms. */
function getTemplateName(term: string): string | undefined {
	return term.startsWith('?') ? term.substring(1).toLowerCase() : undefined;
}

/**
 * Parses the text of a file filter input: terms are separated by whitespace, `?name` stands for a template, and a
 * leading `!` excludes the paths that the term or template matches. Names without a template are ignored. Returns
 * `undefined` when the text filters nothing.
 */
export function parseFileFilter(text: string, fuzzy: boolean, templates?: ReadonlyMap<string, IFileFilterTemplate>): IFileFilterQuery | undefined {
	const include: string[] = [];
	const exclude: string[] = [];
	const includeTemplates: IFileFilterTemplate[] = [];
	const excludeTemplates: IFileFilterTemplate[] = [];
	for (const raw of text.split(/\s+/)) {
		const isExcluded = raw.startsWith('!');
		const value = isExcluded ? raw.substring(1) : raw;
		const templateName = getTemplateName(value);
		if (templateName !== undefined) {
			const template = templates?.get(templateName);
			if (template) {
				(isExcluded ? excludeTemplates : includeTemplates).push(template);
			}
			continue;
		}
		const term = normalizeTerm(value);
		if (term) {
			(isExcluded ? exclude : include).push(term);
		}
	}
	return include.length || exclude.length || includeTemplates.length || excludeTemplates.length
		? { include, exclude, includeTemplates, excludeTemplates, fuzzy }
		: undefined;
}

/** The names the text of a file filter input uses as `?name` or `!?name` without a template of that name. */
export function getUnknownFileFilterTemplates(text: string, templates: ReadonlyMap<string, IFileFilterTemplate>): string[] {
	const unknown = new Set<string>();
	for (const raw of text.split(/\s+/)) {
		const name = getTemplateName(raw.startsWith('!') ? raw.substring(1) : raw);
		if (name && !templates.has(name)) {
			unknown.add(name);
		}
	}
	return [...unknown];
}

/** Whether the relative `path` (with `/` separators) passes the query. */
export function matchesFileFilter(query: IFileFilterQuery, path: string): boolean {
	if (isFileFilterExcluded(query, path, false)) {
		return false;
	}
	const lowerPath = path.toLowerCase();
	return query.include.every(term => containsTerm(query, lowerPath, term)) && query.includeTemplates.every(template => template.matches(path));
}

/** Whether the query only excludes: it keeps every path that its exclusions do not match. */
export function isFileFilterExcludeOnly(query: IFileFilterQuery): boolean {
	return !query.include.length && !query.includeTemplates.length;
}

/** Whether the exclusions of the query match the file at the relative `path`, or every file below the folder there. */
export function isFileFilterExcluded(query: IFileFilterQuery, path: string, isFolder: boolean): boolean {
	const lowerPath = isFolder ? `${path.toLowerCase()}/` : path.toLowerCase();
	return query.exclude.some(term => lowerPath.includes(term))
		|| query.excludeTemplates.some(template => isFolder ? template.matchesFolder(path) : template.matches(path));
}

function containsTerm(query: IFileFilterQuery, path: string, term: string): boolean {
	return query.fuzzy ? fuzzyContains(path, term) : path.includes(term);
}

/**
 * The folders that hold files of `paths`, at any depth, but only ones the query excludes. Folders without any file in
 * `paths` are not among them.
 */
export function getFileFilterEmptiedFolders(query: IFileFilterQuery, paths: Iterable<string>): Set<string> {
	const emptied = new Set<string>();
	const kept = new Set<string>();
	for (const path of paths) {
		const folders = isFileFilterExcluded(query, path, false) ? emptied : kept;
		// The folders above one already seen were added with it
		for (let slash = path.lastIndexOf('/'); slash > 0 && !folders.has(path.substring(0, slash)); slash = path.lastIndexOf('/', slash - 1)) {
			folders.add(path.substring(0, slash));
		}
	}
	for (const folder of kept) {
		emptied.delete(folder);
	}
	return emptied;
}

/**
 * Whether the filter names the folder at the relative `folderPath`, so the views open it: an included term, or the
 * folder part of one (`engine` of `engine/models`), is first contained in the path at this folder, or a pattern of an
 * included template spells the folder out (`docs/site/`). The folders on the way to a named folder open too; all other
 * folders stay collapsed, so a term or pattern that only matches file names opens nothing.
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
	return query.includeTemplates.some(template => template.namesFolder(folderPath));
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
 * one narrows the most. `undefined` when the query has no included term, which needs every file.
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

/**
 * Globs that a text search can exclude ahead of `matchesFileFilter`, so that it skips files the query excludes anyway:
 * they match only excluded paths, though not all of them. The included terms have no globs, as the globs a search
 * includes bring back the files that `.gitignore` leaves out.
 */
export function getFileFilterExcludeGlobs(query: IFileFilterQuery): string[] {
	return query.exclude
		// Left to `matchesFileFilter`: terms tied to the start of a name, and characters that mean something in a glob
		.filter(term => !term.startsWith('/') && !/[*?{}[\]!]/.test(term))
		.flatMap(term => term.endsWith('/') ? [`**/*${term}**`] : [`**/*${term}*`, `**/*${term}*/**`]);
}

function equalsTemplate(a: IFileFilterTemplate, b: IFileFilterTemplate): boolean {
	return a.id === b.id;
}

/** Two queries filter the same paths. */
export function equalsFileFilter(a: IFileFilterQuery | undefined, b: IFileFilterQuery | undefined): boolean {
	if (!a || !b) {
		return a === b;
	}
	return a.fuzzy === b.fuzzy
		&& equals(a.include, b.include)
		&& equals(a.exclude, b.exclude)
		&& equals(a.includeTemplates, b.includeTemplates, equalsTemplate)
		&& equals(a.excludeTemplates, b.excludeTemplates, equalsTemplate);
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
			return toFileFilterState(JSON.parse(raw));
		} catch {
			// a broken value is an empty filter
		}
	}
	return EMPTY_FILE_FILTER_STATE;
}

/** The filter state that `value`, such as one parsed from storage, holds. */
export function toFileFilterState(value: unknown): IFileFilterState {
	if (value && typeof value === 'object') {
		const { text, fuzzy } = value as Partial<Record<keyof IFileFilterState, unknown>>;
		return { text: typeof text === 'string' ? text : '', fuzzy: fuzzy === true };
	}
	return EMPTY_FILE_FILTER_STATE;
}
