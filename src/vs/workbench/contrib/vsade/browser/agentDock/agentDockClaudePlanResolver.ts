/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { extname, joinPath } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IFileService, IFileStatWithMetadata } from '../../../../../platform/files/common/files.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { IPathService } from '../../../../services/path/common/pathService.js';
import { AgentDockSettingId } from '../../common/agentDock/agentDock.js';
import { getClaudeCodePlansDirectory, matchesClaudeCodePlanTitle, resolveClaudeCodePlansFolder } from '../../common/agentDock/agentDockClaudePlan.js';

const PLAN_HEADING_READ_LENGTH = 4096;

const MAX_PLANS_SCANNED_PER_FOLDER = 200;

/**
 * Finds the file of a plan that the Claude Code extension shows in a tab. The extension gives the tab only the plan's
 * title, so the file is the most recently changed plan whose heading matches the title, in the `plansDirectory` of the
 * Claude Code settings, then in the folders of `vsade.agentDock.claudeCodePlansFolders`.
 */
export class AgentDockClaudePlanResolver {

	constructor(
		@IFileService private readonly fileService: IFileService,
		@IPathService private readonly pathService: IPathService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
	) { }

	/** The file of the plan shown in a tab titled `title`, unless none of the folders has it. */
	async resolve(title: string): Promise<URI | undefined> {
		for (const folder of await this.getFolders()) {
			const file = await this.findIn(folder, title);
			if (file) {
				return file;
			}
		}

		return undefined;
	}

	private async getFolders(): Promise<URI[]> {
		const userHome = await this.pathService.userHome();
		const workspaceFolder = this.workspaceContextService.getWorkspace().folders.at(0)?.uri;

		const configured = this.configurationService.getValue<unknown>(AgentDockSettingId.ClaudeCodePlansFolders);
		const plansDirectory = await this.readPlansDirectory(userHome, workspaceFolder);
		const folders = [
			...(plansDirectory ? [plansDirectory] : []),
			...(Array.isArray(configured) ? configured.filter(folder => typeof folder === 'string') : []),
		];

		const resources = new Map<string, URI>();
		for (const folder of folders) {
			const resource = resolveClaudeCodePlansFolder(folder, userHome, workspaceFolder);
			if (resource) {
				resources.set(resource.toString(), resource);
			}
		}
		return [...resources.values()];
	}

	/**
	 * The `plansDirectory` of the Claude Code settings, from the one that sets it first in Claude Code's order: the local
	 * settings of the project, its shared settings, then the user's.
	 */
	private async readPlansDirectory(userHome: URI, workspaceFolder: URI | undefined): Promise<string | undefined> {
		const settingsFiles = [
			...(workspaceFolder ? [joinPath(workspaceFolder, '.claude', 'settings.local.json'), joinPath(workspaceFolder, '.claude', 'settings.json')] : []),
			joinPath(userHome, '.claude', 'settings.json'),
		];

		const contents = await Promise.all(settingsFiles.map(async file => {
			try {
				return (await this.fileService.readFile(file)).value.toString();
			} catch {
				return undefined;
			}
		}));
		return getClaudeCodePlansDirectory(contents);
	}

	private async findIn(folder: URI, title: string): Promise<URI | undefined> {
		let stat: IFileStatWithMetadata;
		try {
			stat = await this.fileService.resolve(folder, { resolveMetadata: true });
		} catch {
			return undefined;
		}

		const plans = (stat.children ?? [])
			.filter(child => child.isFile && extname(child.resource) === '.md')
			.sort((a, b) => b.mtime - a.mtime)
			.slice(0, MAX_PLANS_SCANNED_PER_FOLDER);

		for (const plan of plans) {
			try {
				const content = await this.fileService.readFile(plan.resource, { length: PLAN_HEADING_READ_LENGTH });
				if (matchesClaudeCodePlanTitle(title, content.value.toString())) {
					return plan.resource;
				}
			} catch {
			}
		}

		return undefined;
	}
}
