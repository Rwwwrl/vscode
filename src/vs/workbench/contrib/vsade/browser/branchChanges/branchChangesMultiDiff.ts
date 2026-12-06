/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable, DisposableMap, IDisposable } from '../../../../../base/common/lifecycle.js';
import { derived, ValueWithChangeEventFromObservable } from '../../../../../base/common/observable.js';
import { URI } from '../../../../../base/common/uri.js';
import { IWorkbenchContribution } from '../../../../common/contributions.js';
import { IMultiDiffSourceResolver, IMultiDiffSourceResolverService, IResolvedMultiDiffSource, MultiDiffEditorItem } from '../../../multiDiffEditor/browser/multiDiffSourceResolverService.js';
import { getBranchChangeResources, parseBranchChangesMultiDiffSource } from '../../common/branchChanges/branchChanges.js';
import { getBranchChangesEditorLabel } from './branchChangesOpen.js';
import { IBranchChangesService } from './branchChangesService.js';

/**
 * Resolves the multi-file diff editor of the Branch Changes view: the changes of the whole branch,
 * or of the selected commits, of one repository. Its files follow the view while it is open.
 */
export class BranchChangesMultiDiffSourceResolver extends Disposable implements IWorkbenchContribution, IMultiDiffSourceResolver {

	static readonly ID = 'vsade.branchChanges.multiDiffSourceResolver';

	private readonly _acquired = this._register(new DisposableMap<string, IDisposable>());

	constructor(
		@IMultiDiffSourceResolverService multiDiffSourceResolverService: IMultiDiffSourceResolverService,
		@IBranchChangesService private readonly branchChangesService: IBranchChangesService,
	) {
		super();
		this._register(multiDiffSourceResolverService.registerResolver(this));
	}

	canHandleUri(uri: URI): boolean {
		return parseBranchChangesMultiDiffSource(uri) !== undefined;
	}

	async resolveDiffSource(uri: URI): Promise<IResolvedMultiDiffSource> {
		const model = await this.branchChangesService.waitForModel(parseBranchChangesMultiDiffSource(uri)!);
		// An open editor keeps the changes up to date, as the views do while visible
		if (!this._acquired.has(model.root.toString())) {
			this._acquired.set(model.root.toString(), model.acquire());
		}

		const items = derived(this, reader => {
			const scope = model.changesScope.read(reader);
			if (!scope) {
				return [];
			}
			return model.changes.read(reader).map(change => {
				const { original, modified } = getBranchChangeResources(change, scope, model.root);
				return new MultiDiffEditorItem(original, modified, modified ? change.uri : undefined);
			});
		});

		return {
			resources: new ValueWithChangeEventFromObservable(items),
			label: new ValueWithChangeEventFromObservable(derived(this, reader => getBranchChangesEditorLabel(model.changesScope.read(reader)))),
		};
	}
}
