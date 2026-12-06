/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Event } from '../../../../../base/common/event.js';
import { Disposable } from '../../../../../base/common/lifecycle.js';
import { Schemas } from '../../../../../base/common/network.js';
import { URI } from '../../../../../base/common/uri.js';
import { localize } from '../../../../../nls.js';
import { IWorkbenchContribution } from '../../../../common/contributions.js';
import { IDecorationData, IDecorationsService } from '../../../../services/decorations/common/decorations.js';
import { BranchChangeStatus, IBranchChange } from '../../common/branchChanges/branchChanges.js';

const statusQueryKey = 'vsade-branch-change';

/**
 * The resource the Changes view labels `change` with: the file with its status in the query, so
 * that it gets the status letter of the branch rather than that of the working tree.
 */
export function toBranchChangeLabelResource(change: IBranchChange): URI {
	return change.uri.with({ query: `${statusQueryKey}=${encodeURIComponent(change.status)}` });
}

function parseStatus(uri: URI): BranchChangeStatus | undefined {
	if (uri.scheme !== Schemas.file || !uri.query.startsWith(`${statusQueryKey}=`)) {
		return undefined;
	}
	const status = decodeURIComponent(uri.query.substring(statusQueryKey.length + 1));
	switch (status) {
		case BranchChangeStatus.Added:
		case BranchChangeStatus.Modified:
		case BranchChangeStatus.Deleted:
		case BranchChangeStatus.Renamed:
		case BranchChangeStatus.Untracked:
		case BranchChangeStatus.Conflicted:
			return status;
		default:
			return undefined;
	}
}

// The colors of the git extension, which contributes them
function getDecoration(status: BranchChangeStatus): IDecorationData {
	switch (status) {
		case BranchChangeStatus.Added:
			return { letter: 'A', color: 'gitDecoration.addedResourceForeground', tooltip: localize('branchChanges.added', "Added") };
		case BranchChangeStatus.Modified:
			return { letter: 'M', color: 'gitDecoration.modifiedResourceForeground', tooltip: localize('branchChanges.modified', "Modified") };
		case BranchChangeStatus.Deleted:
			return { letter: 'D', color: 'gitDecoration.deletedResourceForeground', tooltip: localize('branchChanges.deleted', "Deleted"), strikethrough: true };
		case BranchChangeStatus.Renamed:
			return { letter: 'R', color: 'gitDecoration.renamedResourceForeground', tooltip: localize('branchChanges.renamed', "Renamed") };
		case BranchChangeStatus.Untracked:
			return { letter: 'U', color: 'gitDecoration.untrackedResourceForeground', tooltip: localize('branchChanges.untracked', "Untracked") };
		case BranchChangeStatus.Conflicted:
			return { letter: '!', color: 'gitDecoration.conflictingResourceForeground', tooltip: localize('branchChanges.conflicted', "Conflicts") };
	}
}

/** Gives the rows of the Changes view the letter and color of their status. */
export class BranchChangesDecorations extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'vsade.branchChanges.decorations';

	constructor(@IDecorationsService decorationsService: IDecorationsService) {
		super();
		this._register(decorationsService.registerDecorationsProvider({
			label: localize('branchChanges.decorations', "Branch Changes"),
			// A resource always carries the same status, so its decoration never changes
			onDidChange: Event.None,
			provideDecorations: uri => {
				const status = parseStatus(uri);
				return status ? getDecoration(status) : undefined;
			},
		}));
	}
}
