/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IResourceEditorInput } from '../../../../../platform/editor/common/editor.js';
import { createDecorator } from '../../../../../platform/instantiation/common/instantiation.js';
import { EditorInput } from '../../../../common/editor/editorInput.js';

export const enum EditorHistoryCommandId {
	Open = 'vsade.editorHistory.open',
}

export const IEditorRecencyService = createDecorator<IEditorRecencyService>('vsadeEditorRecencyService');

/** Remembers when each editor was last the active editor in this window, to order other entries among them. */
export interface IEditorRecencyService {
	readonly _serviceBrand: undefined;

	/** When the window started, which counts as the time of the editors not active since. */
	readonly sessionStart: number;

	/** When `editor` was last the active editor, or `sessionStart` when it was not since the window started. */
	getLastActive(editor: EditorInput | IResourceEditorInput): number;
}

/**
 * `history`, most recently active first, with the entries of `others` inserted by recency: each before the first entry
 * of `history` that was active longer ago than it.
 */
export function mergeByRecency<T>(history: readonly T[], others: readonly T[], getLastActive: (entry: T) => number): T[] {
	const pending = [...others].sort((a, b) => getLastActive(b) - getLastActive(a));
	const result: T[] = [];
	let next = 0;
	for (const entry of history) {
		const lastActive = getLastActive(entry);
		while (next < pending.length && getLastActive(pending[next]) > lastActive) {
			result.push(pending[next++]);
		}
		result.push(entry);
	}
	result.push(...pending.slice(next));
	return result;
}
