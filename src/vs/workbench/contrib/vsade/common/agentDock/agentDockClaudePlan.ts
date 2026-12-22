/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { parse } from '../../../../../base/common/json.js';
import { isAbsolute } from '../../../../../base/common/path.js';
import { joinPath } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IAgentDockEditorDescriptor, isAgentDockWebview } from './agentDock.js';

export const CLAUDE_CODE_PLAN_PREVIEW_VIEW_TYPE = 'claudePlanPreview';

/** The title the Claude Code extension gives the tab of a plan that does not start with a heading. */
// allow-any-unicode-next-line
export const CLAUDE_CODE_DEFAULT_PLAN_TITLE = 'Claude’s Plan';

/** What the Claude Code extension ends the title of a plan with when it cuts the heading short. */
// allow-any-unicode-next-line
const TITLE_ELLIPSIS = '…';

/** The longest heading the Claude Code extension takes as the title of a plan. */
const MAX_HEADING_LENGTH = 200;

/** Whether `editor` is the tab in which the Claude Code extension shows a plan. */
export function isClaudeCodePlanPreview(editor: IAgentDockEditorDescriptor): boolean {
	return isAgentDockWebview(editor, [CLAUDE_CODE_PLAN_PREVIEW_VIEW_TYPE]);
}

/**
 * The heading that the Claude Code extension takes as the title of a plan: its first line that is not blank, when that is
 * a heading of the first level.
 */
export function getClaudeCodePlanHeading(content: string): string | undefined {
	for (const line of content.split('\n')) {
		const trimmed = line.trim();
		if (!trimmed) {
			continue;
		}

		const heading = /^#(?!#)\s+(?<text>.+?)(?:\s+#+)?\s*$/.exec(trimmed)?.groups?.text.trim();
		if (!heading || /^#+$/.test(heading) || heading.length > MAX_HEADING_LENGTH) {
			return undefined;
		}

		return heading;
	}

	return undefined;
}

/**
 * Whether the plan of `content` is the one that the Claude Code extension shows in a tab titled `title`: the title is the
 * plan's heading, cut short and ended with an ellipsis when it is long, or {@link CLAUDE_CODE_DEFAULT_PLAN_TITLE} for a plan
 * without one.
 */
export function matchesClaudeCodePlanTitle(title: string, content: string): boolean {
	const heading = getClaudeCodePlanHeading(content);
	if (!heading) {
		return title === CLAUDE_CODE_DEFAULT_PLAN_TITLE;
	}

	if (heading === title) {
		return true;
	}

	const start = title.endsWith(TITLE_ELLIPSIS) ? title.slice(0, -TITLE_ELLIPSIS.length) : undefined;
	return !!start && heading.startsWith(start);
}

/**
 * The folder of plans that `folder`, as the setting has it, stands for: `~` is the home folder of the user, where the
 * Claude Code extension runs, and a relative path is relative to the workspace folder. Nothing for a relative path without
 * a workspace folder.
 */
export function resolveClaudeCodePlansFolder(folder: string, userHome: URI, workspaceFolder: URI | undefined): URI | undefined {
	const tilde = /^~(?:$|[\/\\](?<rest>.*))/.exec(folder);
	if (tilde) {
		const rest = tilde.groups?.rest;
		return rest ? joinPath(userHome, rest) : userHome;
	}

	if (isAbsolute(folder)) {
		return userHome.with({ path: URI.file(folder).path });
	}

	return workspaceFolder && folder ? joinPath(workspaceFolder, folder) : undefined;
}

/**
 * The `plansDirectory` of the first of the Claude Code settings files of `contents`, in order, that sets it; a file that
 * is missing or does not parse is passed over.
 */
export function getClaudeCodePlansDirectory(contents: readonly (string | undefined)[]): string | undefined {
	for (const content of contents) {
		const settings: { plansDirectory?: unknown } | undefined = content ? parse(content) : undefined;
		const plansDirectory = settings && typeof settings === 'object' ? settings.plansDirectory : undefined;
		if (typeof plansDirectory === 'string' && plansDirectory) {
			return plansDirectory;
		}
	}

	return undefined;
}
