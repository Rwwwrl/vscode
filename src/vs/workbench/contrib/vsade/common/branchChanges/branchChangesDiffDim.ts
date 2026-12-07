/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { LineRange, LineRangeSet } from '../../../../../editor/common/core/ranges/lineRange.js';
import { LineRangeMapping } from '../../../../../editor/common/diff/rangeMapping.js';

/** The lines of a diff of all the changes of a branch that are not committed yet, and those of them that are staged. */
export interface IBranchDiffBrightRanges {
	/** Lines of the working tree file that keep the normal diff colors. */
	readonly modifiedBright: readonly LineRange[];
	/** Lines of the file at the merge base that keep the normal diff colors. */
	readonly originalBright: readonly LineRange[];
	/** The lines of {@link modifiedBright} whose change is staged. */
	readonly modifiedStaged: readonly LineRange[];
	/** The hunks of {@link originalBright} whose change is staged. */
	readonly originalStaged: readonly LineRange[];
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
 *
 * `unstaged` is the diff from the index to the same working tree file, or undefined when it is not
 * known, in which case nothing is staged. An uncommitted change is staged where `unstaged` does not
 * change it: per line on the modified side, and per hunk on the original side, where a bright hunk
 * is staged when its modified range touches no unstaged change (the same rule as above).
 */
export function classifyBranchDiff(total: readonly LineRangeMapping[], uncommitted: readonly LineRangeMapping[], unstaged: readonly LineRangeMapping[] | undefined): IBranchDiffBrightRanges {
	const modifiedBright: LineRange[] = [];
	const originalBright: LineRange[] = [];
	const modifiedStaged: LineRange[] = [];
	const originalStaged: LineRange[] = [];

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
			if (unstaged && !unstaged.some(other => modifiedRangesTouch(change.modified, other.modified))) {
				originalStaged.push(change.original);
			}
		}
	}

	if (unstaged) {
		const unstagedLines = new LineRangeSet();
		for (const other of unstaged) {
			unstagedLines.addRange(other.modified);
		}
		for (const range of modifiedBright) {
			modifiedStaged.push(...unstagedLines.subtractFrom(range).ranges);
		}
	}

	return { modifiedBright, originalBright, modifiedStaged, originalStaged };
}

function modifiedRangesTouch(a: LineRange, b: LineRange): boolean {
	return a.isEmpty || b.isEmpty ? a.intersectsOrTouches(b) : a.intersectsStrict(b);
}

/** Above this many line pairs a change is only trimmed at its ends, not matched line by line. */
const MAX_REFINED_LINE_PAIRS = 250_000;

/**
 * `changes` without the lines they replace by the same lines. The advanced diff algorithm joins changes
 * separated by a short unchanged stretch, so a line like `}` that is the same on both sides can end up in
 * a change: the whole-branch diff colors tell per line whether it is staged or committed, and would take
 * it for changed. Each change that replaces lines is split around the lines it keeps (longest common
 * subsequence; only trimmed at its start and end when it is too large for that).
 */
export function refineLineChanges(changes: readonly LineRangeMapping[], getOriginalLine: (lineNumber: number) => string, getModifiedLine: (lineNumber: number) => string): LineRangeMapping[] {
	const result: LineRangeMapping[] = [];
	for (const change of changes) {
		if (change.original.isEmpty || change.modified.isEmpty) {
			result.push(change);
			continue;
		}

		let originalStart = change.original.startLineNumber;
		let originalEnd = change.original.endLineNumberExclusive;
		let modifiedStart = change.modified.startLineNumber;
		let modifiedEnd = change.modified.endLineNumberExclusive;
		while (originalStart < originalEnd && modifiedStart < modifiedEnd && getOriginalLine(originalStart) === getModifiedLine(modifiedStart)) {
			originalStart++;
			modifiedStart++;
		}
		while (originalStart < originalEnd && modifiedStart < modifiedEnd && getOriginalLine(originalEnd - 1) === getModifiedLine(modifiedEnd - 1)) {
			originalEnd--;
			modifiedEnd--;
		}

		const original = new LineRange(originalStart, originalEnd);
		const modified = new LineRange(modifiedStart, modifiedEnd);
		if (original.isEmpty && modified.isEmpty) {
			continue;
		}
		if (original.isEmpty || modified.isEmpty || original.length * modified.length > MAX_REFINED_LINE_PAIRS) {
			result.push(new LineRangeMapping(original, modified));
			continue;
		}
		result.push(...splitAroundCommonLines(original, modified, getOriginalLine, getModifiedLine));
	}
	return result;
}

/** The changes between the lines of `original` and `modified`, around their longest common subsequence. */
function splitAroundCommonLines(original: LineRange, modified: LineRange, getOriginalLine: (lineNumber: number) => string, getModifiedLine: (lineNumber: number) => string): LineRangeMapping[] {
	const originalLines = original.mapToLineArray(getOriginalLine);
	const modifiedLines = modified.mapToLineArray(getModifiedLine);
	const n = originalLines.length;
	const m = modifiedLines.length;

	// lengths[i * (m + 1) + j]: length of the longest common subsequence of originalLines[i..] and modifiedLines[j..]
	const lengths = new Uint32Array((n + 1) * (m + 1));
	for (let i = n - 1; i >= 0; i--) {
		for (let j = m - 1; j >= 0; j--) {
			lengths[i * (m + 1) + j] = originalLines[i] === modifiedLines[j]
				? lengths[(i + 1) * (m + 1) + j + 1] + 1
				: Math.max(lengths[(i + 1) * (m + 1) + j], lengths[i * (m + 1) + j + 1]);
		}
	}

	const result: LineRangeMapping[] = [];
	let i = 0;
	let j = 0;
	let changeStart: [number, number] | undefined;
	const close = () => {
		if (changeStart) {
			result.push(new LineRangeMapping(
				new LineRange(original.startLineNumber + changeStart[0], original.startLineNumber + i),
				new LineRange(modified.startLineNumber + changeStart[1], modified.startLineNumber + j),
			));
			changeStart = undefined;
		}
	};
	while (i < n || j < m) {
		if (i < n && j < m && originalLines[i] === modifiedLines[j] && lengths[i * (m + 1) + j] === lengths[(i + 1) * (m + 1) + j + 1] + 1) {
			close();
			i++;
			j++;
			continue;
		}
		changeStart ??= [i, j];
		if (j < m && (i === n || lengths[i * (m + 1) + j + 1] >= lengths[(i + 1) * (m + 1) + j])) {
			j++;
		} else {
			i++;
		}
	}
	close();
	return result;
}
