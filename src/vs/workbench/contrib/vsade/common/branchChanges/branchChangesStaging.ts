/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter, Event } from '../../../../../base/common/event.js';
import { ResourceMap } from '../../../../../base/common/map.js';
import { URI } from '../../../../../base/common/uri.js';
import { LineRange, LineRangeSet } from '../../../../../editor/common/core/ranges/lineRange.js';
import { LineRangeMapping } from '../../../../../editor/common/diff/rangeMapping.js';
import { isBranchChangesBaseResource, toGitResource } from '../gitResource.js';

/*
 * Line staging in the diffs of all the changes of a branch (merge base ↔ working tree file).
 *
 * The git extension stages selected lines with the diff information of the text editor: it looks
 * for a diff whose original is the file in the index (`git:` ref `~` or `''`) and applies the
 * selected changes of it to the index. A whole-branch diff has no such diff of its own, and git has
 * no index quick diff for an untracked file. The diff colors of these diffs compute the diff from
 * the index to the file anyway (see `branchChangesDiffDim.ts`), so they publish it here, and the
 * diff information of a whole-branch diff carries it as a diff from `~` (`mainThreadEditors.ts`).
 * For an untracked file that diff is all of the file, and `~` an empty document.
 */

interface IWorkingTreeDiff {
	/** What published the diff; only it removes it. */
	readonly owner: object;
	readonly changes: readonly LineRangeMapping[];
}

const workingTreeDiffs = new ResourceMap<IWorkingTreeDiff>();
const onDidChangeWorkingTreeDiffsEmitter = new Emitter<void>();

/** Fires when a diff from the index to a working tree file is published or removed. */
export const onDidChangeBranchChangesWorkingTreeDiffs: Event<void> = onDidChangeWorkingTreeDiffsEmitter.event;

/** Publishes the diff from the index to `file`, or removes the one `owner` published when `changes` is undefined. */
export function setBranchChangesWorkingTreeDiff(owner: object, file: URI, changes: readonly LineRangeMapping[] | undefined): void {
	if (changes) {
		workingTreeDiffs.set(file, { owner, changes });
	} else if (workingTreeDiffs.get(file)?.owner === owner) {
		workingTreeDiffs.delete(file);
	} else {
		return;
	}
	onDidChangeWorkingTreeDiffsEmitter.fire();
}

/**
 * The diff information a diff editor from `original` to `modified` adds for line staging: the
 * published diff from the index (`~`) to the file, when `original` is the merge base side of a
 * whole-branch diff.
 */
export function getBranchChangesStagingDiffInformation(original: URI, modified: URI): { original: URI; modified: URI; changes: LineRangeMapping[] }[] {
	const diff = isBranchChangesBaseResource(original) ? workingTreeDiffs.get(modified) : undefined;
	return diff ? [{ original: toGitResource(modified, '~'), modified, changes: [...diff.changes] }] : [];
}

/*
 * Line unstaging in the same diffs. The git extension unstages selected lines only in the diff of
 * the staged changes, whose right side is the file in the index. In a whole-branch diff the right
 * side is the working tree file, so the selected lines of the file are first taken to the lines of
 * the index (through the diff from the index to the file), and the staged changes (from `HEAD` to
 * the index) they cover are reverted in the index content.
 */

/**
 * The lines of the index that the lines `range` of the working tree file stand for. `unstaged` is
 * the diff from the index to the file. A line outside its changes moves by the lines they add or
 * remove before it; an end of `range` inside a change takes all of the index lines of the change.
 */
export function projectFileLinesToIndex(unstaged: readonly LineRangeMapping[], range: LineRange): LineRange {
	const start = toIndexLine(unstaged, range.startLineNumber, true);
	const end = toIndexLine(unstaged, range.endLineNumberExclusive - 1, false);
	return new LineRange(start, Math.max(start, end));
}

/** The index line of the file line `fileLine`: its start, or the end (exclusive) of it when `isStart` is false. */
function toIndexLine(unstaged: readonly LineRangeMapping[], fileLine: number, isStart: boolean): number {
	let delta = 0;
	for (const change of unstaged) {
		if (change.modified.contains(fileLine)) {
			return isStart ? change.original.startLineNumber : change.original.endLineNumberExclusive;
		}
		if (change.modified.endLineNumberExclusive > fileLine) {
			break; // this change and the next ones come after the line
		}
		delta += change.original.length - change.modified.length;
	}
	return fileLine + delta + (isStart ? 0 : 1);
}

/**
 * The staged changes (`staged`, from `HEAD` to the index) that the selected lines of the working
 * tree file cover, cut to the selection, with the rules of the git extension's Unstage Selected
 * Ranges: a removal is taken when the selection touches it; a change with as many lines on both
 * sides is cut line by line; of any other change the selected lines of the index (from the first
 * to the last) are taken with all of its `HEAD` lines. `unstaged` is the diff from the index to
 * the file. The result is sorted and its index ranges do not overlap.
 */
export function selectStagedChanges(staged: readonly LineRangeMapping[], unstaged: readonly LineRangeMapping[], selection: readonly LineRange[]): LineRangeMapping[] {
	const selectedIndexLines = new LineRangeSet();
	for (const range of selection) {
		const indexLines = range.isEmpty ? undefined : projectFileLinesToIndex(unstaged, range);
		if (indexLines && !indexLines.isEmpty) {
			selectedIndexLines.addRange(indexLines);
		}
	}
	const ranges = selectedIndexLines.ranges;

	const result: LineRangeMapping[] = [];
	for (const change of staged) {
		if (change.modified.isEmpty) {
			if (ranges.some(range => range.intersectsOrTouches(change.modified))) {
				result.push(change);
			}
			continue;
		}

		const parts: LineRange[] = [];
		for (const range of ranges) {
			const part = range.intersect(change.modified);
			if (part && !part.isEmpty) {
				parts.push(part);
			}
		}
		if (parts.length === 0) {
			continue;
		}

		if (change.original.length === change.modified.length) {
			for (const part of parts) {
				const offset = part.startLineNumber - change.modified.startLineNumber;
				result.push(new LineRangeMapping(LineRange.ofLength(change.original.startLineNumber + offset, part.length), part));
			}
		} else {
			result.push(new LineRangeMapping(change.original, parts[0].join(parts[parts.length - 1])));
		}
	}
	return result;
}

/**
 * The content of the index without `changes` (from `HEAD` to the index, as {@link selectStagedChanges}
 * returns them): their index lines replaced by their `HEAD` lines. The lines are those of text models,
 * so a final line break is an empty last line.
 */
export function getIndexContentWithout(indexLines: readonly string[], headLines: readonly string[], changes: readonly LineRangeMapping[], eol: string): string {
	const result: string[] = [];
	let next = 1;
	for (const change of changes) {
		result.push(...indexLines.slice(next - 1, change.modified.startLineNumber - 1));
		result.push(...headLines.slice(change.original.startLineNumber - 1, change.original.endLineNumberExclusive - 1));
		next = change.modified.endLineNumberExclusive;
	}
	result.push(...indexLines.slice(next - 1));
	return result.join(eol);
}
