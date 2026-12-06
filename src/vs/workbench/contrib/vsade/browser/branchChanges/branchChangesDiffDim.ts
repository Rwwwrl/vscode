/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/branchChangesDiffDim.css';
import { RunOnceScheduler } from '../../../../../base/common/async.js';
import { onUnexpectedError } from '../../../../../base/common/errors.js';
import { Disposable, DisposableStore, IDisposable, IReference, MutableDisposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { Schemas } from '../../../../../base/common/network.js';
import { URI } from '../../../../../base/common/uri.js';
import { IDiffEditor } from '../../../../../editor/browser/editorBrowser.js';
import { registerDiffEditorContribution } from '../../../../../editor/browser/editorExtensions.js';
import { LineRange } from '../../../../../editor/common/core/ranges/lineRange.js';
import { Range } from '../../../../../editor/common/core/range.js';
import { LineRangeMapping } from '../../../../../editor/common/diff/rangeMapping.js';
import { IDiffEditorContribution, IEditorDecorationsCollection } from '../../../../../editor/common/editorCommon.js';
import { IModelDeltaDecoration, ITextModel } from '../../../../../editor/common/model.js';
import { IEditorWorkerService } from '../../../../../editor/common/services/editorWorker.js';
import { IResolvedTextEditorModel, ITextModelService } from '../../../../../editor/common/services/resolverService.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IFileService } from '../../../../../platform/files/common/files.js';
import { BranchChangesSettingId } from '../../common/branchChanges/branchChanges.js';
import { classifyBranchDiff } from '../../common/branchChanges/branchChangesDiffDim.js';
import { parseGitResource, toGitResource } from '../../common/gitResource.js';

/** Set on the diff editor while the committed changes of the diff are dimmed. */
const DIM_CLASS_NAME = 'vsade-branch-changes-dim';

/**
 * Sets or removes the dim class on the root of `diffEditor`. IDiffEditor has no DOM node of its own,
 * so the root is found from its modified editor's container, which, unlike `getDomNode()`, exists
 * while the editor has no model: the diff editor of a tab swaps models when it shows another diff.
 */
function setDiffEditorDimmed(diffEditor: IDiffEditor, dimmed: boolean): void {
	diffEditor.getModifiedEditor().getContainerDomNode().closest('.monaco-diff-editor')?.classList.toggle(DIM_CLASS_NAME, dimmed);
}

/** Marks the lines that keep the normal diff colors; the stylesheet leaves them out of the dimming. */
const BRIGHT_CLASS_NAME = 'vsade-branch-changes-bright';

const BRIGHT_DECORATION = {
	description: 'vsade-branch-changes-bright',
	isWholeLine: true,
	className: BRIGHT_CLASS_NAME,
	marginClassName: BRIGHT_CLASS_NAME,
} as const;

const UPDATE_DELAY = 200;

/**
 * The state of one diff shown in a diff editor: dims the changes that commits of the branch
 * already made, so the ones that are not committed yet stand out.
 *
 * It compares the working tree file with `HEAD`, a second diff next to the one the diff editor
 * shows, and keeps the bright class on the lines changed by both (see {@link classifyBranchDiff}).
 * The stylesheet dims every diff line of the editor except the ones that carry the bright class.
 */
class BranchChangesDiffDimSession extends Disposable {

	private readonly updateScheduler = this._register(new RunOnceScheduler(() => this.update(), UPDATE_DELAY));
	private readonly headStore = this._register(new DisposableStore());
	private readonly originalDecorations: IEditorDecorationsCollection;
	private readonly modifiedDecorations: IEditorDecorationsCollection;
	private readonly headUri: URI;
	private headModel: ITextModel | undefined;
	private headResolved = false;
	private isUpdating = false;

	constructor(
		private readonly diffEditor: IDiffEditor,
		private readonly modified: ITextModel,
		private readonly textModelService: ITextModelService,
		private readonly editorWorkerService: IEditorWorkerService,
		private readonly fileService: IFileService,
	) {
		super();

		this.headUri = toGitResource(modified.uri, 'HEAD');
		this.originalDecorations = diffEditor.getOriginalEditor().createDecorationsCollection();
		this.modifiedDecorations = diffEditor.getModifiedEditor().createDecorationsCollection();
		this._register(toDisposable(() => {
			this.originalDecorations.clear();
			this.modifiedDecorations.clear();
		}));

		this.setDimmed(true);
		this._register(toDisposable(() => this.setDimmed(false)));

		this._register(diffEditor.onDidUpdateDiff(() => this.updateScheduler.schedule()));
		this._register(modified.onDidChangeContent(() => this.updateScheduler.schedule()));
		this.updateScheduler.schedule(0);
	}

	private setDimmed(dimmed: boolean): void {
		setDiffEditorDimmed(this.diffEditor, dimmed);
	}

	private async update(): Promise<void> {
		if (this.isUpdating) {
			// A newer run follows the one in flight, so the result is never based on stale content
			this.updateScheduler.schedule();
			return;
		}

		this.isUpdating = true;
		try {
			const version = this.modified.getVersionId();
			const uncommitted = await this.computeUncommittedChanges();
			if (this._store.isDisposed || version !== this.modified.getVersionId()) {
				return; // the content changed meanwhile and scheduled another update
			}

			const total = this.diffEditor.getDiffComputationResult()?.changes2;
			if (!total) {
				return; // the diff editor has not computed its diff yet; it notifies when it has
			}

			// Without the uncommitted changes the diff keeps the normal colors rather than showing a wrong guess
			this.setDimmed(!!uncommitted);
			const { modifiedBright, originalBright } = classifyBranchDiff(total, uncommitted ?? []);
			this.modifiedDecorations.set(toDecorations(modifiedBright));
			this.originalDecorations.set(toDecorations(originalBright));
		} catch (error) {
			onUnexpectedError(error);
		} finally {
			this.isUpdating = false;
		}
	}

	/**
	 * The changes of the working tree file over `HEAD`. A file that `HEAD` does not have is
	 * new to the branch's last commit, so all of it is uncommitted. Undefined when the diff cannot
	 * be computed.
	 */
	private async computeUncommittedChanges(): Promise<readonly LineRangeMapping[] | undefined> {
		await this.resolveHead();
		if (this._store.isDisposed) {
			return undefined;
		}

		if (!this.headModel) {
			return [new LineRangeMapping(new LineRange(1, 1), new LineRange(1, this.modified.getLineCount() + 1))];
		}

		const diff = await this.editorWorkerService.computeDiff(this.headModel.uri, this.modified.uri, { ignoreTrimWhitespace: false, maxComputationTimeMs: 1000, computeMoves: false }, 'advanced');
		return diff && !diff.quitEarly ? diff.changes : undefined;
	}

	/** Holds the `HEAD` document open, which the worker needs to diff it, and follows its changes. */
	private async resolveHead(): Promise<void> {
		if (this.headResolved) {
			return;
		}
		this.headResolved = true;

		let reference: IReference<IResolvedTextEditorModel>;
		try {
			reference = await this.textModelService.createModelReference(this.headUri);
		} catch {
			// The file is not in HEAD yet: wait for it to appear, for example when it is committed
			this.headResolved = false;
			if (!this._store.isDisposed) {
				this.headStore.clear();
				this.headStore.add(this.fileService.onDidFilesChange(e => {
					if (e.contains(this.headUri)) {
						this.updateScheduler.schedule();
					}
				}));
			}
			return;
		}

		if (this._store.isDisposed) {
			reference.dispose();
			return;
		}

		this.headStore.clear();
		this.headStore.add(reference);
		this.headModel = reference.object.textEditorModel;
		this.headStore.add(this.headModel.onDidChangeContent(() => this.updateScheduler.schedule()));
	}
}

function toDecorations(ranges: readonly LineRange[]): IModelDeltaDecoration[] {
	return ranges
		.filter(range => !range.isEmpty)
		.map(range => ({ range: new Range(range.startLineNumber, 1, range.endLineNumberExclusive - 1, 1), options: BRIGHT_DECORATION }));
}

/**
 * Dims the committed changes of a diff of all the changes of a branch, which the Branch Changes
 * view opens from the file at the merge base to the file in the working tree. Every other diff
 * editor, and the embedded ones of the multi-file diff editor between their files, is left alone.
 */
class BranchChangesDiffDimContribution extends Disposable implements IDiffEditorContribution {

	static readonly ID = 'vsade.branchChanges.diffDim';

	private readonly session = this._register(new MutableDisposable<IDisposable>());

	constructor(
		private readonly diffEditor: IDiffEditor,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@ITextModelService private readonly textModelService: ITextModelService,
		@IEditorWorkerService private readonly editorWorkerService: IEditorWorkerService,
		@IFileService private readonly fileService: IFileService,
	) {
		super();

		this._register(diffEditor.onDidChangeModel(() => this.refresh()));
		this._register(configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration(BranchChangesSettingId.DimCommittedChanges)) {
				this.refresh();
			}
		}));
		this.refresh();
	}

	private refresh(): void {
		this.session.clear();
		setDiffEditorDimmed(this.diffEditor, false);

		const model = this.diffEditor.getModel();
		if (!model || !this.configurationService.getValue<boolean>(BranchChangesSettingId.DimCommittedChanges)) {
			return;
		}

		if (parseGitResource(model.original.uri)?.context?.kind !== 'base' || model.modified.uri.scheme !== Schemas.file) {
			return;
		}

		this.session.value = new BranchChangesDiffDimSession(this.diffEditor, model.modified, this.textModelService, this.editorWorkerService, this.fileService);
	}
}

registerDiffEditorContribution(BranchChangesDiffDimContribution.ID, BranchChangesDiffDimContribution);
