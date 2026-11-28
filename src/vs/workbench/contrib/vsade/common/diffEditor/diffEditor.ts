/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export const enum DiffEditorSettingId {
	InlineWhenOriginalEmpty = 'vsade.diffEditor.inlineWhenOriginalEmpty',
}

/**
 * What the diff editor of a file pane does with its layout when its model or the
 * original side's content changes.
 */
export const enum InlineWhenOriginalEmptyAction {
	/** Leave the layout as it is. */
	None = 'none',
	/** Show the diff in one column, without the original side's line numbers. */
	Inline = 'inline',
	/** Undo an earlier {@link Inline}: go back to the configured layout. */
	Restore = 'restore',
}

/**
 * Decides the layout of a diff whose original side may be empty, such as an untracked file.
 * Only a diff with an empty original and a non-empty modified side is shown in one column;
 * once the original gets content (the first lines are staged) the configured layout returns.
 */
export function getInlineWhenOriginalEmptyAction(enabled: boolean, originalLength: number, modifiedLength: number, isInline: boolean): InlineWhenOriginalEmptyAction {
	if (enabled && originalLength === 0 && modifiedLength > 0) {
		return isInline ? InlineWhenOriginalEmptyAction.None : InlineWhenOriginalEmptyAction.Inline;
	}
	return isInline ? InlineWhenOriginalEmptyAction.Restore : InlineWhenOriginalEmptyAction.None;
}
