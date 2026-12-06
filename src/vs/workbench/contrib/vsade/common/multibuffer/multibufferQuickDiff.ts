/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ChangeType, getChangeType, QuickDiff, QuickDiffChange } from '../../../scm/common/quickDiff.js';

/** A git diff indicator in the gutter of a file of a multibuffer: lines added, changed, or removed below a line. */
export interface IMultibufferQuickDiffMark {
	readonly type: ChangeType;
	readonly startLineNumber: number;
	readonly endLineNumber: number;
	/** Whether the change is of a secondary quick diff, such as the staged changes, which the gutter shows dimmer. */
	readonly secondary: boolean;
}

/**
 * The gutter indicators of the changes of a file, as the editor of the file shows them: only the changes of the quick
 * diffs that are shown, and of a secondary quick diff only those that do not overlap a change of the primary one.
 */
export function computeQuickDiffGutterMarks(changes: readonly QuickDiffChange[], quickDiffs: readonly QuickDiff[], isProviderVisible: (id: string) => boolean): IMultibufferQuickDiffMark[] {
	const primary = quickDiffs.find(quickDiff => quickDiff.kind === 'primary');
	const primaryChanges = changes.filter(change => change.providerId === primary?.id);

	const marks: IMultibufferQuickDiffMark[] = [];
	for (const change of changes) {
		const quickDiff = quickDiffs.find(quickDiff => quickDiff.id === change.providerId);
		if (!quickDiff || !isProviderVisible(quickDiff.id)) {
			continue;
		}
		if (quickDiff.kind !== 'primary' && primaryChanges.some(primaryChange => primaryChange.change2.modified.intersectsOrTouches(change.change2.modified))) {
			continue;
		}
		const type = getChangeType(change.change);
		const startLineNumber = change.change.modifiedStartLineNumber;
		marks.push({
			type,
			startLineNumber,
			endLineNumber: type === ChangeType.Delete ? startLineNumber : change.change.modifiedEndLineNumber || startLineNumber,
			secondary: quickDiff.kind !== 'primary' && quickDiff.kind !== 'contributed',
		});
	}
	return marks;
}
