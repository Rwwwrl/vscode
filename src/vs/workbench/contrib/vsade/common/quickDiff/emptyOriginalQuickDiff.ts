/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IChange } from '../../../../../editor/common/diff/legacyLinesDiffComputer.js';
import { LineRangeMapping } from '../../../../../editor/common/diff/rangeMapping.js';

/**
 * The changes of a file whose original is empty, such as an untracked file, as added lines. The diff computer maps the
 * one empty line of an empty document to all lines of the file, which would read as a modification of that line.
 */
export function toVsadeAddedChanges(mappings: readonly LineRangeMapping[]): IChange[] {
	return mappings.map(({ modified }) => ({
		originalStartLineNumber: 0,
		originalEndLineNumber: 0,
		modifiedStartLineNumber: modified.startLineNumber,
		modifiedEndLineNumber: modified.endLineNumberExclusive - 1,
	}));
}
