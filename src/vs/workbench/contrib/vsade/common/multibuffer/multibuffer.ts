/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { isEqual } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IPosition } from '../../../../../editor/common/core/position.js';
import { IRange } from '../../../../../editor/common/core/range.js';
import { MenuId } from '../../../../../platform/actions/common/actions.js';
import { RawContextKey } from '../../../../../platform/contextkey/common/contextkey.js';
import { IFileFilterState } from '../fileFilter/fileFilter.js';

/** The editor pane of a multibuffer: excerpts of many files in one scroll. */
export const MULTIBUFFER_EDITOR_ID = 'vsade.multibuffer.editor';

/** The type of the input of a multibuffer, which is not restored after a reload. */
export const MULTIBUFFER_INPUT_TYPE_ID = 'vsade.multibuffer.input';

/** The scheme of the resource of a multibuffer input, which tells one multibuffer from another. */
export const MULTIBUFFER_SCHEME = 'vsade-multibuffer';

/** Whether `resource` is that of a multibuffer input rather than of a file. */
export function isMultibufferResource(resource: URI | undefined): boolean {
	return resource?.scheme === MULTIBUFFER_SCHEME;
}

/**
 * Set in the scoped context of a multibuffer, and so in the context of the editors of its excerpts, such as for the menus
 * and keybindings of the commands that act on the excerpt with the cursor.
 */
export const MultibufferContext = new RawContextKey<boolean>('vsade.multibuffer', false);

/** Set in the scoped context of a multibuffer while its find widget is shown. */
export const MultibufferFindVisibleContext = new RawContextKey<boolean>('vsade.multibuffer.findVisible', false);

/** Set in the scoped context of a multibuffer while the focus is in its find widget. */
export const MultibufferFindFocusedContext = new RawContextKey<boolean>('vsade.multibuffer.findFocused', false);

/** Set in the scoped context of a multibuffer while it shows only the lines with matches, without the lines around them. */
export const MultibufferMatchLinesOnlyContext = new RawContextKey<boolean>('vsade.multibuffer.matchLinesOnly', false);

export const enum MultibufferCommandId {
	FindReferences = 'vsade.multibuffer.findReferences',
	Search = 'vsade.multibuffer.search',
	SearchBranchChanges = 'vsade.multibuffer.searchBranchChanges',
	Find = 'vsade.multibuffer.find',
	FindNext = 'vsade.multibuffer.findNext',
	FindPrevious = 'vsade.multibuffer.findPrevious',
	CloseFind = 'vsade.multibuffer.closeFind',
	OpenFile = 'vsade.multibuffer.openFile',
	OpenFileToSide = 'vsade.multibuffer.openFileToSide',
	ExpandExcerptUp = 'vsade.multibuffer.expandExcerptUp',
	ExpandExcerptDown = 'vsade.multibuffer.expandExcerptDown',
	ShowMatchLinesOnly = 'vsade.multibuffer.showMatchLinesOnly',
	ShowExcerpts = 'vsade.multibuffer.showExcerpts',
	Refresh = 'vsade.multibuffer.refresh',
}

export const enum MultibufferSettingId {
	ContextLines = 'vsade.multibuffer.contextLines',
	ExpandLines = 'vsade.multibuffer.expandLines',
	MaxResults = 'vsade.multibuffer.maxResults',
	DoubleClickBehaviour = 'vsade.multibuffer.doubleClickBehaviour',
	SearchIconOpensMultibuffer = 'vsade.multibuffer.searchIconOpensMultibuffer',
}

/** What double-clicking a line of an excerpt does. */
export const enum MultibufferDoubleClickBehaviour {
	SelectWord = 'selectWord',
	OpenFile = 'openFile',
	OpenFileToSide = 'openFileToSide',
}

/** The menu of the header of each file of a multibuffer. Its commands get an {@link IMultibufferOpenFileContext}. */
export const MultibufferFileToolbarMenu = MenuId.for('vsade.multibuffer.fileToolbar');

/** The menu at the start of the header of a multibuffer, with the commands that act on all of its files. */
export const MultibufferHeaderToolbarMenu = MenuId.for('vsade.multibuffer.headerToolbar');

/** The matches of one file, such as the references to a symbol in it, that a multibuffer shows excerpts around. */
export interface IMultibufferFileMatches {
	readonly resource: URI;
	readonly matches: readonly IRange[];
}

/** What a command that opens the file of an excerpt gets from the header of the file. */
export interface IMultibufferOpenFileContext {
	readonly resource: URI;
	readonly selection: IRange | undefined;
}

export function isMultibufferOpenFileContext(thing: unknown): thing is IMultibufferOpenFileContext {
	return !!thing && typeof thing === 'object' && URI.isUri((thing as IMultibufferOpenFileContext).resource);
}

/** What a text search multibuffer searches the workspace for. */
export interface IMultibufferTextQuery {
	readonly pattern: string;
	readonly isRegExp: boolean;
	readonly isCaseSensitive: boolean;
	readonly isWordMatch: boolean;
}

export function isSameMultibufferTextQuery(a: IMultibufferTextQuery, b: IMultibufferTextQuery): boolean {
	return a.pattern === b.pattern
		&& a.isRegExp === b.isRegExp
		&& a.isCaseSensitive === b.isCaseSensitive
		&& a.isWordMatch === b.isWordMatch;
}

/** The files a text search multibuffer searches, when not the whole workspace. */
export const enum MultibufferSearchScope {
	/** The files changed on the current branch, as the Branch Changes view shows them for the whole branch. */
	BranchChanges = 'branchChanges',
}

/** Whether `value` is a {@link MultibufferSearchScope}, such as one read back from storage. */
export function isMultibufferSearchScope(value: unknown): value is MultibufferSearchScope {
	return value === MultibufferSearchScope.BranchChanges;
}

/** Where a references multibuffer came from: the symbol whose references it shows. */
export interface IMultibufferReferencesOrigin {
	readonly resource: URI;
	readonly position: IPosition;
	/** The title of the multibuffer, which names the symbol. */
	readonly title: string;
	/** The symbol itself, by which it is found again once edits moved it away from `position`. */
	readonly word?: string;
}

/** What a multibuffer shows, by which it can be opened again once it was closed: by searching or looking it up again. */
export type MultibufferSource =
	| { readonly kind: 'textSearch'; readonly query: IMultibufferTextQuery; readonly scope?: MultibufferSearchScope; readonly fileFilter?: IFileFilterState }
	| { readonly kind: 'references'; readonly origin: IMultibufferReferencesOrigin; readonly fileFilter?: IFileFilterState };

/** Whether `a` and `b` open the same multibuffer. */
export function isSameMultibufferSource(a: MultibufferSource, b: MultibufferSource): boolean {
	if (a.fileFilter?.text !== b.fileFilter?.text || a.fileFilter?.fuzzy !== b.fileFilter?.fuzzy) {
		return false;
	}
	if (a.kind === 'textSearch' && b.kind === 'textSearch') {
		return a.scope === b.scope && isSameMultibufferTextQuery(a.query, b.query);
	}
	if (a.kind === 'references' && b.kind === 'references') {
		return isEqual(a.origin.resource, b.origin.resource)
			&& a.origin.position.lineNumber === b.origin.position.lineNumber
			&& a.origin.position.column === b.origin.position.column;
	}
	return false;
}
