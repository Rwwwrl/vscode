/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { KeyChord, KeyCode, KeyMod } from '../../../../../base/common/keyCodes.js';
import { Disposable, DisposableStore, toDisposable } from '../../../../../base/common/lifecycle.js';
import { Schemas } from '../../../../../base/common/network.js';
import { isEqual } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { ICodeEditor, IDiffEditor } from '../../../../../editor/browser/editorBrowser.js';
import { EditorAction2, registerDiffEditorContribution } from '../../../../../editor/browser/editorExtensions.js';
import { LineRange } from '../../../../../editor/common/core/ranges/lineRange.js';
import { LineRangeMapping } from '../../../../../editor/common/diff/rangeMapping.js';
import { IDiffEditorContribution } from '../../../../../editor/common/editorCommon.js';
import { EditorContextKeys } from '../../../../../editor/common/editorContextKeys.js';
import { ITextModel } from '../../../../../editor/common/model.js';
import { IEditorWorkerService } from '../../../../../editor/common/services/editorWorker.js';
import { ITextModelService } from '../../../../../editor/common/services/resolverService.js';
import { localize, localize2 } from '../../../../../nls.js';
import { MenuId, registerAction2 } from '../../../../../platform/actions/common/actions.js';
import { ICommandService } from '../../../../../platform/commands/common/commands.js';
import { ContextKeyExpr, IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { KeybindingWeight } from '../../../../../platform/keybinding/common/keybindingsRegistry.js';
import { INotificationService } from '../../../../../platform/notification/common/notification.js';
import { ITextFileService } from '../../../../services/textfile/common/textfiles.js';
import { ISCMResource, ISCMService } from '../../../scm/common/scm.js';
import { BranchChangesCommandId, BranchChangesContextKeys } from '../../common/branchChanges/branchChanges.js';
import { getIndexContentWithout, selectStagedChanges } from '../../common/branchChanges/branchChangesStaging.js';
import { isBranchChangesBaseResource, toGitResource } from '../../common/gitResource.js';
import { computeRefinedLineChanges } from './branchChangesDiffDim.js';

/** Sets {@link BranchChangesContextKeys.IsWholeBranchDiff} on the diff editors of all the changes of a branch. */
class BranchChangesDiffStagingContribution extends Disposable implements IDiffEditorContribution {

	static readonly ID = 'vsade.branchChanges.diffStaging';

	constructor(
		diffEditor: IDiffEditor,
		@IContextKeyService contextKeyService: IContextKeyService,
	) {
		super();

		// A diff editor contribution gets the scoped context key service of its diff editor
		const isWholeBranchDiff = BranchChangesContextKeys.IsWholeBranchDiff.bindTo(contextKeyService);
		const update = () => {
			const model = diffEditor.getModel();
			isWholeBranchDiff.set(!!model && isBranchChangesBaseResource(model.original.uri) && model.modified.uri.scheme === Schemas.file);
		};
		this._register(diffEditor.onDidChangeModel(update));
		this._register(toDisposable(() => isWholeBranchDiff.reset()));
		update();
	}
}

registerDiffEditorContribution(BranchChangesDiffStagingContribution.ID, BranchChangesDiffStagingContribution);

/** The diff editor of a file tab of all the changes of a branch, not the multi-file diff editor. */
const wholeBranchDiff = ContextKeyExpr.and(BranchChangesContextKeys.IsWholeBranchDiff, EditorContextKeys.isEmbeddedDiffEditor.negate());
/** Its right side, the working tree file, as upstream's Stage Selected Ranges asks for. */
const wholeBranchDiffRightEditor = ContextKeyExpr.and(wholeBranchDiff, ContextKeyExpr.has('isInDiffRightEditor'));

/**
 * Unstage Selected Ranges in a diff of all the changes of a branch, whose right side is the working
 * tree file (upstream's command only works in the diff of the staged changes). It reverts in the
 * index the staged changes the selected lines cover (see {@link selectStagedChanges}) and hands the
 * new index content to the git extension's `git.diff.stageHunk`, which writes the content it gets
 * to the index of the file, as for the Stage buttons of the diff gutter. A new file whose staged
 * lines are all unstaged is unstaged as a whole (`git.unstage`), so it is untracked again rather
 * than an empty file in the index.
 */
registerAction2(class UnstageSelectedRangesAction extends EditorAction2 {

	constructor() {
		super({
			id: BranchChangesCommandId.UnstageSelectedRanges,
			title: localize2('branchChanges.unstageSelectedRanges', "Unstage Selected Ranges"),
			category: localize2('branchChanges.category', "Branch Changes"),
			f1: true,
			precondition: wholeBranchDiff,
			keybinding: {
				weight: KeybindingWeight.WorkbenchContrib,
				primary: KeyChord(KeyMod.CtrlCmd | KeyCode.KeyK, KeyMod.CtrlCmd | KeyCode.KeyN),
				when: ContextKeyExpr.and(EditorContextKeys.editorTextFocus, wholeBranchDiffRightEditor),
			},
			menu: [{
				id: MenuId.EditorContext,
				group: '2_git',
				order: 2,
				when: wholeBranchDiffRightEditor,
			}, {
				id: MenuId.EditorTitle,
				group: '2_git',
				order: 4,
				when: wholeBranchDiffRightEditor,
			}],
		});
	}

	override async runEditorCommand(accessor: ServicesAccessor, editor: ICodeEditor): Promise<void> {
		const textModelService = accessor.get(ITextModelService);
		const textFileService = accessor.get(ITextFileService);
		const editorWorkerService = accessor.get(IEditorWorkerService);
		const commandService = accessor.get(ICommandService);
		const notificationService = accessor.get(INotificationService);
		const scmService = accessor.get(ISCMService);

		const file = editor.getModel();
		const selections = editor.getSelections();
		if (!file || file.uri.scheme !== Schemas.file || !selections) {
			return;
		}
		const selection = selections.map(range => LineRange.fromRangeInclusive(range));

		const store = new DisposableStore();
		try {
			const resolve = async (uri: URI): Promise<ITextModel | undefined> => {
				let model: ITextModel;
				try {
					const reference = await textModelService.createModelReference(uri);
					store.add(reference);
					model = reference.object.textEditorModel;
				} catch {
					return undefined; // git has no such version of the file
				}
				try {
					// The git extension reports changes of its documents late: read it again, or stale content would be written back
					await textFileService.files.resolve(uri, { reload: { async: false }, forceReadFromFile: true });
				} catch {
					return undefined; // an open document of a version that is gone, for example of a new file that was unstaged
				}
				return model;
			};

			const [index, head] = await Promise.all([resolve(toGitResource(file.uri, '')), resolve(toGitResource(file.uri, 'HEAD'))]);
			if (!index) {
				notifyNoStagedChanges(notificationService);
				return;
			}

			// A file that HEAD does not have is all added in the index
			const [staged, unstaged] = await Promise.all([
				head ? computeRefinedLineChanges(editorWorkerService, head, index) : [new LineRangeMapping(new LineRange(1, 1), new LineRange(1, index.getLineCount() + 1))],
				computeRefinedLineChanges(editorWorkerService, index, file),
			]);
			if (!staged || !unstaged) {
				notificationService.warn(localize('branchChanges.unstageFailed', "Could not compare the file with its staged version. Try again."));
				return;
			}

			const changes = selectStagedChanges(staged, unstaged, selection);
			if (changes.length === 0) {
				notifyNoStagedChanges(notificationService);
				return;
			}

			const content = getIndexContentWithout(index.getLinesContent(), head?.getLinesContent() ?? [], changes, index.getEOL());
			const indexResource = !head && content === '' ? findIndexResource(scmService, file.uri) : undefined;
			if (indexResource) {
				await commandService.executeCommand('git.unstage', indexResource);
				return;
			}

			await commandService.executeCommand('git.diff.stageHunk', {
				mapping: undefined,
				originalWithModifiedChanges: content,
				originalUri: index.uri,
				modifiedUri: file.uri,
			});
		} finally {
			store.dispose();
		}
	}
});

function notifyNoStagedChanges(notificationService: INotificationService): void {
	notificationService.info(localize('branchChanges.noStagedChanges', "The selection range does not contain any staged changes."));
}

/** The resource of `file` in the staged changes (`index` group) of its git repository in Source Control. */
function findIndexResource(scmService: ISCMService, file: URI): ISCMResource | undefined {
	const group = scmService.getRepository(file)?.provider.groups.find(group => group.id === 'index');
	return group?.resources.find(resource => isEqual(resource.sourceUri, file));
}
