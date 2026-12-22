/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { TERMINAL_EDITOR_TYPE_ID, WEBVIEW_EDITOR_TYPE_ID } from '../../../common/agentDock/agentDock.js';
import { CLAUDE_CODE_DEFAULT_PLAN_TITLE, getClaudeCodePlanHeading, getClaudeCodePlansDirectory, isClaudeCodePlanPreview, matchesClaudeCodePlanTitle, resolveClaudeCodePlansFolder } from '../../../common/agentDock/agentDockClaudePlan.js';

suite('Agent Dock Claude Code Plan', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('knows the tab of a plan by its view type', () => {
		assert.deepStrictEqual([
			isClaudeCodePlanPreview({ typeId: WEBVIEW_EDITOR_TYPE_ID, viewType: 'mainThreadWebview-claudePlanPreview' }),
			isClaudeCodePlanPreview({ typeId: WEBVIEW_EDITOR_TYPE_ID, viewType: 'mainThreadWebview-claudeVSCodePanel' }),
			isClaudeCodePlanPreview({ typeId: TERMINAL_EDITOR_TYPE_ID }),
		], [true, false, false]);
	});

	test('takes the heading of the first line that is not blank', () => {
		assert.deepStrictEqual([
			getClaudeCodePlanHeading('# Drop plans\n\n## Context'),
			getClaudeCodePlanHeading('\n\n  # Drop plans ##  \nmore'),
			getClaudeCodePlanHeading('## Context\n# Drop plans'),
			getClaudeCodePlanHeading('Some text\n# Drop plans'),
			getClaudeCodePlanHeading('# ##'),
			getClaudeCodePlanHeading(`# ${'a'.repeat(201)}`),
			getClaudeCodePlanHeading(''),
		], ['Drop plans', 'Drop plans', undefined, undefined, undefined, undefined, undefined]);
	});

	test('matches a plan to the title of its tab', () => {
		const plan = '# Drop a Claude Code plan tab into the Agent Dock\n\n## Context';

		assert.deepStrictEqual([
			matchesClaudeCodePlanTitle('Drop a Claude Code plan tab into the Agent Dock', plan),
			// allow-any-unicode-next-line
			matchesClaudeCodePlanTitle('Drop a Claude Code plan tab…', plan),
			// allow-any-unicode-next-line
			matchesClaudeCodePlanTitle('Drop a browser tab…', plan),
			matchesClaudeCodePlanTitle('Drop a Claude Code plan tab', plan),
			matchesClaudeCodePlanTitle(CLAUDE_CODE_DEFAULT_PLAN_TITLE, plan),
			matchesClaudeCodePlanTitle(CLAUDE_CODE_DEFAULT_PLAN_TITLE, 'No heading\n# Later'),
			matchesClaudeCodePlanTitle('No heading', 'No heading\n# Later'),
		], [true, true, false, false, false, true, false]);
	});

	test('takes the plansDirectory of the first settings that set it', () => {
		assert.deepStrictEqual([
			getClaudeCodePlansDirectory([undefined, '{ "plansDirectory": "plans" }', '{ "plansDirectory": "~/plans" }']),
			getClaudeCodePlansDirectory(['{ "model": "opus" }', 'not json', '{ "plansDirectory": "~/plans" }']),
			getClaudeCodePlansDirectory(['{ "plansDirectory": "" }', '{ "plansDirectory": 1 }']),
			getClaudeCodePlansDirectory([]),
		], ['plans', '~/plans', undefined, undefined]);
	});

	test('resolves the folders of plans against the home and the workspace folder', () => {
		const userHome = URI.file('/Users/me');
		const remoteHome = URI.from({ scheme: 'vscode-remote', authority: 'ssh-remote+host', path: '/home/me' });
		const workspaceFolder = URI.file('/repo');

		assert.deepStrictEqual([
			resolveClaudeCodePlansFolder('~/.claude/plans', userHome, workspaceFolder),
			resolveClaudeCodePlansFolder('~', userHome, workspaceFolder),
			resolveClaudeCodePlansFolder('~/.claude/plans', remoteHome, workspaceFolder),
			resolveClaudeCodePlansFolder('/tmp/plans', userHome, workspaceFolder),
			resolveClaudeCodePlansFolder('docs/plans', userHome, workspaceFolder),
			resolveClaudeCodePlansFolder('docs/plans', userHome, undefined),
			resolveClaudeCodePlansFolder('', userHome, workspaceFolder),
		].map(resource => resource?.toString()), [
			'file:///Users/me/.claude/plans',
			'file:///Users/me',
			'vscode-remote://ssh-remote%2Bhost/home/me/.claude/plans',
			'file:///tmp/plans',
			'file:///repo/docs/plans',
			undefined,
			undefined,
		]);
	});
});
