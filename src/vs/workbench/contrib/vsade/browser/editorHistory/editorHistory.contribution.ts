/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize2 } from '../../../../../nls.js';
import { Categories } from '../../../../../platform/action/common/actionCommonCategories.js';
import { Action2, registerAction2 } from '../../../../../platform/actions/common/actions.js';
import { InstantiationType, registerSingleton } from '../../../../../platform/instantiation/common/extensions.js';
import { IInstantiationService, ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../../common/contributions.js';
import { EditorHistoryCommandId, IEditorRecencyService } from '../../common/editorHistory/editorHistory.js';
import { EditorHistoryPicker } from './editorHistoryPicker.js';
import { EditorRecencyService } from './editorRecencyService.js';

registerSingleton(IEditorRecencyService, EditorRecencyService, InstantiationType.Delayed);

/** Starts tracking when each editor is active once the editors are restored, for the picker to order its entries. */
class EditorRecencyTrackingContribution implements IWorkbenchContribution {

	static readonly ID = 'vsade.editorHistory.recencyTracking';

	constructor(@IEditorRecencyService _editorRecencyService: IEditorRecencyService) { }
}

registerWorkbenchContribution2(EditorRecencyTrackingContribution.ID, EditorRecencyTrackingContribution, WorkbenchPhase.AfterRestored);

class OpenEditorFromHistoryAction extends Action2 {
	constructor() {
		super({
			id: EditorHistoryCommandId.Open,
			title: localize2('editorHistory.open', "Open Editor from History"),
			category: Categories.View,
			f1: true,
		});
	}

	run(accessor: ServicesAccessor): void {
		accessor.get(IInstantiationService).createInstance(EditorHistoryPicker).show();
	}
}

registerAction2(OpenEditorFromHistoryAction);
