/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable } from '../../../../../base/common/lifecycle.js';
import { derived, IObservable, IReader, ValueWithChangeEventFromObservable } from '../../../../../base/common/observable.js';
import { isEqual } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IWorkbenchContribution } from '../../../../common/contributions.js';
import { IMultiDiffSourceResolver, IMultiDiffSourceResolverService, IResolvedMultiDiffSource, MultiDiffEditorItem } from '../../../multiDiffEditor/browser/multiDiffSourceResolverService.js';
import { getBranchChangeResources, parseBranchChangesMultiDiffSource, withoutRepositoryRoots } from '../../common/branchChanges/branchChanges.js';
import { BranchChangesModel } from './branchChangesModel.js';
import { getBranchChangesEditorLabel } from './branchChangesOpen.js';
import { IBranchChangesSection, IBranchChangesService } from './branchChangesService.js';

/**
 * Resolves the multi-file diff editors of the Branch Changes view: the changes the view shows, of
 * every shown repository, or the changes of one repository; the whole branch or the selected
 * commits. Their files follow the view while they are open.
 */
export class BranchChangesMultiDiffSourceResolver extends Disposable implements IWorkbenchContribution, IMultiDiffSourceResolver {

	static readonly ID = 'vsade.branchChanges.multiDiffSourceResolver';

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
		const source = parseBranchChangesMultiDiffSource(uri)!;
		if (source.kind === 'view') {
			return this.resolve(
				reader => this.branchChangesService.visibleModels.read(reader),
				reader => this.branchChangesService.sections.read(reader),
				reader => this.branchChangesService.selectionModel.read(reader),
			);
		}

		const model = await this.branchChangesService.waitForModel(source.root);
		const otherRoots = (reader: IReader) => this.branchChangesService.repositories.read(reader).map(repository => repository.provider.rootUri!).filter(root => !isEqual(root, model.root));
		return this.resolve(() => [model], reader => [{ model, changes: withoutRepositoryRoots(model.changes.read(reader), otherRoots(reader)) }], () => model);
	}

	private resolve(
		getModels: (reader: IReader) => readonly BranchChangesModel[],
		getSections: (reader: IReader) => readonly IBranchChangesSection[],
		getScopeModel: (reader: IReader) => BranchChangesModel | undefined,
	): IResolvedMultiDiffSource {
		// An open editor keeps its changes up to date, as the views do while visible; the models are released with the editor
		const acquired: IObservable<void> = derived(this, reader => {
			for (const model of getModels(reader)) {
				reader.store.add(model.acquire());
			}
		});

		const items = derived(this, reader => {
			acquired.read(reader);
			return getSections(reader).flatMap(({ model, changes }) => {
				const scope = model.changesScope.read(reader);
				if (!scope) {
					return [];
				}
				return changes.map(change => {
					const { original, modified } = getBranchChangeResources(change, scope, model.root);
					return new MultiDiffEditorItem(original, modified, modified ? change.uri : undefined);
				});
			});
		});

		return {
			resources: new ValueWithChangeEventFromObservable(items),
			label: new ValueWithChangeEventFromObservable(derived(this, reader => getBranchChangesEditorLabel(getScopeModel(reader)?.changesScope.read(reader)))),
		};
	}
}
