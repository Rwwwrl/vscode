/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Event } from '../../../../../base/common/event.js';
import { URI, UriComponents } from '../../../../../base/common/uri.js';
import { createDecorator } from '../../../../../platform/instantiation/common/instantiation.js';
import { EditorInput } from '../../../../common/editor/editorInput.js';
import { PreferredGroup } from '../../../../services/editor/common/editorService.js';
import { IFileFilterState, toFileFilterState } from '../fileFilter/fileFilter.js';
import { IMultibufferFileMatches, IMultibufferReferencesOrigin, IMultibufferTextQuery, isMultibufferSearchScope, isSameMultibufferSource, MultibufferSearchScope, MultibufferSource } from './multibuffer.js';

/** The storage key of the closed multibuffers of a workspace. */
export const MULTIBUFFER_CLOSED_STORAGE_KEY = 'vsade.multibuffer.closed';

/** The most closed multibuffers that are remembered. */
export const MAX_CLOSED_MULTIBUFFERS = 20;

/** A multibuffer that was closed, which can be opened again by running its search or reference lookup again. */
export interface IClosedMultibuffer {
	readonly source: MultibufferSource;
	readonly title: string;
	/** When the multibuffer was last the active editor, in milliseconds since the epoch. */
	readonly lastActive: number;
}

export const IMultibufferService = createDecorator<IMultibufferService>('vsadeMultibufferService');

/** Opens multibuffers, and remembers those that were closed so that they can be opened again, also after a reload. */
export interface IMultibufferService {
	readonly _serviceBrand: undefined;

	/** Fires when the closed multibuffers change. */
	readonly onDidChangeClosed: Event<void>;

	/**
	 * Opens a new text search multibuffer, which searches the workspace, or only the files of `scope`, for `query`, or
	 * waits for one without a pattern. It shows only the files that pass `fileFilter`.
	 */
	openTextSearch(query: IMultibufferTextQuery, group?: PreferredGroup, scope?: MultibufferSearchScope, fileFilter?: IFileFilterState): Promise<void>;

	/**
	 * Opens a new multibuffer with the references `files` to the symbol of `origin`, of which it shows only those that pass
	 * `fileFilter`.
	 */
	openReferences(origin: IMultibufferReferencesOrigin, files: readonly IMultibufferFileMatches[], group?: PreferredGroup, fileFilter?: IFileFilterState): Promise<void>;

	/** What `editor` shows, when it is a multibuffer that can be opened again once closed. */
	getSource(editor: EditorInput): MultibufferSource | undefined;

	/** The closed multibuffers, the most recently active first. */
	getClosed(): readonly IClosedMultibuffer[];

	removeClosed(closed: IClosedMultibuffer): void;

	/** Opens a closed multibuffer again: runs its search, or looks up its references again. */
	reopen(closed: IClosedMultibuffer, group?: PreferredGroup): Promise<void>;
}

/**
 * `closed` with `entry` first, without the entries of the same source, and at most {@link MAX_CLOSED_MULTIBUFFERS} long.
 */
export function addClosedMultibuffer(closed: readonly IClosedMultibuffer[], entry: IClosedMultibuffer): IClosedMultibuffer[] {
	const others = closed.filter(other => !isSameMultibufferSource(other.source, entry.source));
	const result = [entry, ...others];
	result.sort((a, b) => b.lastActive - a.lastActive);
	return result.slice(0, MAX_CLOSED_MULTIBUFFERS);
}

interface IStoredClosedMultibuffer {
	readonly kind: 'textSearch' | 'references';
	readonly title: string;
	readonly lastActive: number;
	readonly query?: IMultibufferTextQuery;
	readonly scope?: MultibufferSearchScope;
	readonly resource?: UriComponents;
	readonly lineNumber?: number;
	readonly column?: number;
	readonly word?: string;
	readonly fileFilter?: IFileFilterState;
}

export function serializeClosedMultibuffers(closed: readonly IClosedMultibuffer[]): string {
	return JSON.stringify(closed.map((entry): IStoredClosedMultibuffer => entry.source.kind === 'textSearch'
		? { kind: 'textSearch', title: entry.title, lastActive: entry.lastActive, query: entry.source.query, scope: entry.source.scope, fileFilter: entry.source.fileFilter }
		: {
			kind: 'references',
			title: entry.title,
			lastActive: entry.lastActive,
			resource: entry.source.origin.resource.toJSON(),
			lineNumber: entry.source.origin.position.lineNumber,
			column: entry.source.origin.position.column,
			word: entry.source.origin.word,
			fileFilter: entry.source.fileFilter,
		}));
}

/** The closed multibuffers that `raw` stored, without the entries it cannot read. */
export function deserializeClosedMultibuffers(raw: string | undefined): IClosedMultibuffer[] {
	if (!raw) {
		return [];
	}
	let stored: unknown;
	try {
		stored = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(stored)) {
		return [];
	}
	const closed: IClosedMultibuffer[] = [];
	for (const entry of stored as Partial<IStoredClosedMultibuffer>[]) {
		if (!entry || typeof entry.title !== 'string' || typeof entry.lastActive !== 'number') {
			continue;
		}
		const query = entry.query;
		const fileFilterState = toFileFilterState(entry.fileFilter);
		const fileFilter = fileFilterState.text ? { fileFilter: fileFilterState } : {};
		// A scope this version does not know is skipped rather than widened to the whole workspace
		if (entry.kind === 'textSearch' && query && typeof query.pattern === 'string' && query.pattern && (entry.scope === undefined || isMultibufferSearchScope(entry.scope))) {
			closed.push({
				source: {
					kind: 'textSearch',
					query: { pattern: query.pattern, isRegExp: !!query.isRegExp, isCaseSensitive: !!query.isCaseSensitive, isWordMatch: !!query.isWordMatch },
					...(entry.scope ? { scope: entry.scope } : {}),
					...fileFilter,
				},
				title: entry.title,
				lastActive: entry.lastActive,
			});
		} else if (entry.kind === 'references' && entry.resource && typeof entry.lineNumber === 'number' && typeof entry.column === 'number') {
			closed.push({
				source: {
					kind: 'references',
					origin: {
						resource: URI.revive(entry.resource),
						position: { lineNumber: entry.lineNumber, column: entry.column },
						title: entry.title,
						...(typeof entry.word === 'string' ? { word: entry.word } : {}),
					},
					...fileFilter,
				},
				title: entry.title,
				lastActive: entry.lastActive,
			});
		}
	}
	return closed;
}
