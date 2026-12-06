/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { RawContextKey } from '../../../../../platform/contextkey/common/contextkey.js';

/** The status bar entry that opens the plans popup; the status bar names the entry's element after it. */
export const PLANS_STATUS_ENTRY_ID = 'vsade.plans.statusEntry';

/** Set while the focus is inside the plans popup, for its keybindings. */
export const PlansPopupFocusedContext = new RawContextKey<boolean>('vsade.plans.popupFocused', false);

export const enum PlansCommandId {
	Toggle = 'vsade.plans.toggle',
	Close = 'vsade.plans.close',
	Delete = 'vsade.plans.delete',
}

export const enum PlansSettingId {
	Folders = 'vsade.plans.folders',
}

/** The folders the plans popup shows by default, relative to each workspace folder. */
export const DEFAULT_PLANS_FOLDERS: readonly string[] = ['plans', '.claude/task-contexts', '.claude/task-plans'];

/**
 * The main checkout of a git worktree, from the content of the worktree's `.git` file
 * (`gitdir: <main checkout>/.git/worktrees/<name>`). Undefined for anything else, a submodule among them.
 * The path is returned as written, so it may be relative to the worktree folder.
 */
export function parseWorktreeMainCheckout(gitFileContent: string): string | undefined {
	const match = /^gitdir:\s*(?<gitDir>.+?)\s*$/m.exec(gitFileContent);
	const gitDir = match?.groups?.gitDir;
	if (!gitDir) {
		return undefined;
	}
	const worktree = /^(?<checkout>.*?)[\\/]\.git[\\/]worktrees[\\/][^\\/]+[\\/]?$/.exec(gitDir);
	const checkout = worktree?.groups?.checkout;
	return checkout || undefined;
}

export interface IPlansRootCandidate {
	/** The path as configured, such as `plans`. */
	readonly path: string;
	/** The name of the folder the path was resolved against, such as the workspace folder or the main checkout. */
	readonly folderName: string | undefined;
}

export interface IPlansRootLabel {
	readonly label: string;
	readonly description: string | undefined;
}

/**
 * Labels the roots of the plans popup with their configured path, and adds the name of the folder they were resolved
 * against only where two roots would otherwise read the same.
 */
export function labelPlansRoots(roots: readonly IPlansRootCandidate[]): IPlansRootLabel[] {
	const counts = new Map<string, number>();
	for (const root of roots) {
		counts.set(root.path, (counts.get(root.path) ?? 0) + 1);
	}
	return roots.map(root => ({
		label: root.path,
		description: (counts.get(root.path) ?? 0) > 1 ? root.folderName : undefined,
	}));
}

/** The configured folders of the plans popup, ignoring anything that is not a non-empty string. */
export function readPlansFolders(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [...DEFAULT_PLANS_FOLDERS];
	}
	return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map(item => item.trim());
}
