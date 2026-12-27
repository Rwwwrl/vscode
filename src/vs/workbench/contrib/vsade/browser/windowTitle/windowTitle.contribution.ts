/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Event } from '../../../../../base/common/event.js';
import { Disposable } from '../../../../../base/common/lifecycle.js';
import { autorun, observableFromEvent } from '../../../../../base/common/observable.js';
import { URI } from '../../../../../base/common/uri.js';
import { IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { ILabelService } from '../../../../../platform/label/common/label.js';
import { IUriIdentityService } from '../../../../../platform/uriIdentity/common/uriIdentity.js';
import { IWorkspaceContextService, WorkbenchState } from '../../../../../platform/workspace/common/workspace.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../../common/contributions.js';
import { ITitleService } from '../../../../services/title/browser/titleService.js';
import { ISCMRepository, ISCMService } from '../../../scm/common/scm.js';
import { getVsadeProjectLabel, PROJECT_TITLE_VARIABLE, WindowTitleProjectContext } from '../../common/windowTitle/windowTitle.js';

/**
 * Provides the `${vsadeProject}` variable of `window.title`. It describes the repository of the
 * window's folder, not of the active editor, so the label of a native window tab stays the same
 * while files of nested repositories are open.
 */
class VsadeWindowTitleContribution extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'vsade.windowTitle';

	constructor(
		@IContextKeyService contextKeyService: IContextKeyService,
		@ILabelService labelService: ILabelService,
		@ISCMService scmService: ISCMService,
		@ITitleService titleService: ITitleService,
		@IUriIdentityService private readonly uriIdentityService: IUriIdentityService,
		@IWorkspaceContextService workspaceContextService: IWorkspaceContextService,
	) {
		super();

		const projectContext = WindowTitleProjectContext.bindTo(contextKeyService);

		titleService.registerVariables([{ name: PROJECT_TITLE_VARIABLE, contextKey: WindowTitleProjectContext.key }]);

		const workspaceLabel = observableFromEvent(this,
			Event.any<unknown>(workspaceContextService.onDidChangeWorkspaceName, workspaceContextService.onDidChangeWorkbenchState, workspaceContextService.onDidChangeWorkspaceFolders, labelService.onDidChangeFormatters),
			() => labelService.getWorkspaceLabel(workspaceContextService.getWorkspace()));

		const singleFolder = observableFromEvent(this,
			Event.any<unknown>(workspaceContextService.onDidChangeWorkbenchState, workspaceContextService.onDidChangeWorkspaceFolders),
			() => workspaceContextService.getWorkbenchState() === WorkbenchState.FOLDER ? workspaceContextService.getWorkspace().folders[0] : undefined);

		const repositories = observableFromEvent(this,
			Event.any(scmService.onDidAddRepository, scmService.onDidRemoveRepository),
			() => [...scmService.repositories]);

		this._register(autorun(reader => {
			const folder = singleFolder.read(reader);
			const provider = folder && this.findInnermostRepository(repositories.read(reader), folder.uri)?.provider;

			projectContext.set(folder
				? getVsadeProjectLabel(folder.name, provider?.activeRepositoryName.read(reader), provider?.historyProvider.read(reader)?.historyItemRef.read(reader)?.name)
				: workspaceLabel.read(reader));
		}));
	}

	private findInnermostRepository(repositories: readonly ISCMRepository[], folder: URI): ISCMRepository | undefined {
		let result: ISCMRepository | undefined;
		let resultLength = -1;

		for (const repository of repositories) {
			const root = repository.provider.rootUri;
			if (root && root.path.length > resultLength && this.uriIdentityService.extUri.isEqualOrParent(folder, root)) {
				result = repository;
				resultLength = root.path.length;
			}
		}

		return result;
	}
}

registerWorkbenchContribution2(VsadeWindowTitleContribution.ID, VsadeWindowTitleContribution, WorkbenchPhase.BlockRestore);
