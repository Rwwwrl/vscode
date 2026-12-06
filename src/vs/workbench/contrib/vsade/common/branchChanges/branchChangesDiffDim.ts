/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { LineRange } from '../../../../../editor/common/core/ranges/lineRange.js';
import { LineRangeMapping } from '../../../../../editor/common/diff/rangeMapping.js';

/** The lines of a diff of all the changes of a branch that keep the normal diff colors. */
export interface IBranchDiffBrightRanges {
	/** Lines of the working tree file. */
	readonly modifiedBright: readonly LineRange[];
	/** Lines of the file at the merge base. */
	readonly originalBright: readonly LineRange[];
}

/**
 * Tells which changes of the diff from the merge base to the working tree are not committed yet.
 *
 * `total` is the diff from the merge base to the working tree file, `uncommitted` the diff from
 * `HEAD` to the same working tree file. Both are sorted and share the line numbers of the
 * working tree file, which is what links them:
 *
 * - Modified side: a line is bright when it is changed in `total` and in `uncommitted`, so the
 *   part of a change that a commit already made stays dim, even when it sits in one hunk with
 *   an uncommitted edit.
 * - Original side: the removed lines cannot be told apart per line, because `uncommitted` is
 *   measured from `HEAD`, not from the merge base. A hunk of `total` is therefore bright as a whole
 *   when its modified range touches an uncommitted change. Ranges that are both non-empty touch
 *   when they share a line; when one is empty (a pure deletion or insertion) they touch when
 *   they overlap or are adjacent, because the diff merges adjacent changes into one hunk.
 *   Hunks without original lines contribute nothing.
 */
export function classifyBranchDiff(total: readonly LineRangeMapping[], uncommitted: readonly LineRangeMapping[]): IBranchDiffBrightRanges {
	const modifiedBright: LineRange[] = [];
	const originalBright: LineRange[] = [];

	// Both lists are sorted by their modified range, so the first candidate only moves forward
	let firstCandidate = 0;
	for (const change of total) {
		while (firstCandidate < uncommitted.length && uncommitted[firstCandidate].modified.endLineNumberExclusive < change.modified.startLineNumber) {
			firstCandidate++;
		}

		let touched = false;
		for (let i = firstCandidate; i < uncommitted.length && uncommitted[i].modified.startLineNumber <= change.modified.endLineNumberExclusive; i++) {
			const other = uncommitted[i].modified;
			const shared = change.modified.intersect(other);
			if (shared && !shared.isEmpty) {
				modifiedBright.push(shared);
			}
			if (modifiedRangesTouch(change.modified, other)) {
				touched = true;
			}
		}

		if (touched && !change.original.isEmpty) {
			originalBright.push(change.original);
		}
	}

	return { modifiedBright, originalBright };
}

function modifiedRangesTouch(a: LineRange, b: LineRange): boolean {
	return a.isEmpty || b.isEmpty ? a.intersectsOrTouches(b) : a.intersectsStrict(b);
}
