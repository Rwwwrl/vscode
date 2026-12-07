/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize } from '../../../../../nls.js';
import { ColorIdentifier, registerColor } from '../../../../../platform/theme/common/colorUtils.js';
import { registerThemingParticipant } from '../../../../../platform/theme/common/themeService.js';

/** Marks the lines of a diff of all the changes of a branch whose uncommitted change is staged. */
export const BRANCH_CHANGES_STAGED_CLASS_NAME = 'vsade-branch-changes-staged';

/*
 * Staged changes take blue and purple instead of the green and red of the diff, so they stand apart
 * from the unstaged changes (normal colors) and the committed ones (dimmed). Translucent like the
 * stock diff colors, so the code and its selection show through.
 */
const stagedInsertedLineBackground = registerColor('vsade.branchChanges.stagedInsertedLineBackground', { dark: '#3794FF33', light: '#0078D433', hcDark: null, hcLight: null }, localize('branchChangesStagedInsertedLineBackground', "Background color of the staged inserted lines in a diff of all the changes of a branch, opened from the Branch Changes view. The color must not be opaque so as not to hide the code under it."), true);
const stagedInsertedTextBackground = registerColor('vsade.branchChanges.stagedInsertedTextBackground', { dark: '#3794FF4D', light: '#0078D44D', hcDark: null, hcLight: null }, localize('branchChangesStagedInsertedTextBackground', "Background color of the staged inserted text in a diff of all the changes of a branch, opened from the Branch Changes view. The color must not be opaque so as not to hide the code under it."), true);
const stagedRemovedLineBackground = registerColor('vsade.branchChanges.stagedRemovedLineBackground', { dark: '#B180D733', light: '#8250DF33', hcDark: null, hcLight: null }, localize('branchChangesStagedRemovedLineBackground', "Background color of the removed lines of a staged change in a diff of all the changes of a branch, opened from the Branch Changes view. The color must not be opaque so as not to hide the code under it."), true);
const stagedRemovedTextBackground = registerColor('vsade.branchChanges.stagedRemovedTextBackground', { dark: '#B180D74D', light: '#8250DF4D', hcDark: null, hcLight: null }, localize('branchChangesStagedRemovedTextBackground', "Background color of the removed text of a staged change in a diff of all the changes of a branch, opened from the Branch Changes view. The color must not be opaque so as not to hide the code under it."), true);

/*
 * The dots of the Changes pane, in the hues of the diff: blue when every uncommitted change of the
 * file is staged, green when some are not. Opaque, unlike the diff backgrounds.
 */
const stagedForeground = registerColor('vsade.branchChanges.stagedForeground', { dark: '#3794FF', light: '#0078D4', hcDark: '#3794FF', hcLight: '#0F4A85' }, localize('branchChangesStagedForeground', "Color of the dot of a file in the Changes pane of the Branch Changes view when all of its uncommitted changes are staged."));
const unstagedForeground = registerColor('vsade.branchChanges.unstagedForeground', { dark: '#81B88B', light: '#587C0C', hcDark: '#A1E3AD', hcLight: '#374E06' }, localize('branchChangesUnstagedForeground', "Color of the dot of a file in the Changes pane of the Branch Changes view when some of its uncommitted changes are not staged."));

/**
 * The editor rows of staged lines, in a diff editor `branchChangesDiffDim.ts` works on. Only the
 * text is colored: the gutter (line numbers) keeps the diff colors.
 */
const STAGED_ROWS = `.monaco-diff-editor.vsade-branch-changes-dim .view-overlays > div:has(> .cdr.${BRANCH_CHANGES_STAGED_CLASS_NAME})`;

// The rules are written here rather than in CSS: CSS may only use the colors upstream registers
registerThemingParticipant((theme, collector) => {
	const rules: [selector: string, color: ColorIdentifier][] = [
		[`${STAGED_ROWS} > .cdr.line-insert`, stagedInsertedLineBackground],
		[`${STAGED_ROWS} > .cdr.char-insert`, stagedInsertedTextBackground],
		[`${STAGED_ROWS} > .cdr.line-delete`, stagedRemovedLineBackground],
		[`${STAGED_ROWS} > .cdr.char-delete`, stagedRemovedTextBackground],
	];
	rules.push(
		['.branch-changes-view .vsade-branch-changes-state.staged', stagedForeground],
		['.branch-changes-view .vsade-branch-changes-state.unstaged', unstagedForeground],
	);
	for (const [selector, id] of rules) {
		const color = theme.getColor(id);
		if (color) {
			collector.addRule(`${selector} { background-color: ${color}; }`);
		}
	}
});
