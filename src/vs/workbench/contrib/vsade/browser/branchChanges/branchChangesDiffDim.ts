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
import { IModelDecorationOptions, IModelDeltaDecoration, ITextModel } from '../../../../../editor/common/model.js';
import { IEditorWorkerService } from '../../../../../editor/common/services/editorWorker.js';
import { IResolvedTextEditorModel, ITextModelService } from '../../../../../editor/common/services/resolverService.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IFileService } from '../../../../../platform/files/common/files.js';
import { ITextFileService } from '../../../../services/textfile/common/textfiles.js';
import { ISCMService } from '../../../scm/common/scm.js';
import { BranchChangesSettingId } from '../../common/branchChanges/branchChanges.js';
import { classifyBranchDiff, refineLineChanges } from '../../common/branchChanges/branchChangesDiffDim.js';
import { setBranchChangesWorkingTreeDiff } from '../../common/branchChanges/branchChangesStaging.js';
import { isBranchChangesBaseResource, toGitResource } from '../../common/gitResource.js';
import { BRANCH_CHANGES_STAGED_CLASS_NAME } from './branchChangesColors.js';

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

/** Marks the uncommitted lines whose change is staged; `branchChangesColors.ts` gives them the staged colors. */
const STAGED_DECORATION = {
	description: 'vsade-branch-changes-staged',
	isWholeLine: true,
	className: BRANCH_CHANGES_STAGED_CLASS_NAME,
} as const;

const UPDATE_DELAY = 200;

/** How long changes reported by Source Control are collected before the git documents are read again. */
const RELOAD_DELAY = 100;

/**
 * A `git:` document of the file the diff shows, at `HEAD` or in the index, held open so the
 * editor worker can diff it. Calls `onDidChange` when its content changes, which is how a commit,
 * staging or unstaging reaches the diff, and when a document that did not exist appears.
 * {@link reload} reads it again on demand: the git extension reports a change of these documents
 * late (debounced, and only while the window has focus).
 */
class GitDocument extends Disposable {

	private readonly store = this._register(new DisposableStore());
	private resolved = false;
	private _model: ITextModel | undefined;

	/** The document, or undefined while git has no such version of the file. */
	get model(): ITextModel | undefined { return this._model; }

	constructor(
		private readonly uri: URI,
		private readonly onDidChange: () => void,
		private readonly textModelService: ITextModelService,
		private readonly fileService: IFileService,
		private readonly textFileService: ITextFileService,
	) {
		super();
	}

	/** Reads the document again from git; a change of its content calls `onDidChange`. */
	async reload(): Promise<void> {
		if (!this._model) {
			this.onDidChange(); // the next update tries to open it again
			return;
		}

		try {
			await this.textFileService.files.resolve(this.uri, { reload: { async: false }, forceReadFromFile: true });
		} catch {
			// The version is gone, for example a new file was unstaged: drop the stale content until it appears again
			this.store.clear();
			this._model = undefined;
			this.resolved = false;
			this.onDidChange();
		}
	}

	async resolve(): Promise<void> {
		if (this.resolved) {
			return;
		}
		this.resolved = true;

		let reference: IReference<IResolvedTextEditorModel>;
		try {
			reference = await this.textModelService.createModelReference(this.uri);
		} catch {
			// Git has no such version of the file yet: wait for it to appear, for example when it is committed or staged
			this.resolved = false;
			if (!this._store.isDisposed) {
				this.store.clear();
				this.store.add(this.fileService.onDidFilesChange(e => {
					if (e.contains(this.uri)) {
						this.onDidChange();
					}
				}));
			}
			return;
		}

		if (this._store.isDisposed) {
			reference.dispose();
			return;
		}

		this.store.clear();
		this.store.add(reference);
		this._model = reference.object.textEditorModel;
		this.store.add(this._model.onDidChangeContent(() => this.onDidChange()));
	}
}

/**
 * The state of one diff shown in a diff editor: dims the changes that commits of the branch
 * already made, so the ones that are not committed yet stand out, and colors the staged ones.
 *
 * It compares the working tree file with `HEAD` and with the index, two diffs next to the one the
 * diff editor shows, and keeps the bright class on the lines changed by the first and the staged
 * class on those of them the second leaves alone (see {@link classifyBranchDiff}). The stylesheet
 * dims every diff line of the editor except the ones that carry the bright class.
 */
class BranchChangesDiffDimSession extends Disposable {

	private readonly updateScheduler = this._register(new RunOnceScheduler(() => this.update(), UPDATE_DELAY));
	private readonly originalDecorations: IEditorDecorationsCollection;
	private readonly modifiedDecorations: IEditorDecorationsCollection;
	private readonly head: GitDocument;
	private readonly index: GitDocument;
	private isUpdating = false;

	constructor(
		private readonly diffEditor: IDiffEditor,
		private readonly modified: ITextModel,
		textModelService: ITextModelService,
		private readonly editorWorkerService: IEditorWorkerService,
		fileService: IFileService,
		textFileService: ITextFileService,
		scmService: ISCMService,
	) {
		super();

		this.head = this._register(new GitDocument(toGitResource(modified.uri, 'HEAD'), () => this.updateScheduler.schedule(), textModelService, fileService, textFileService));
		// `''` is the index itself; `~` is HEAD until the git extension's next status run lists the file as staged
		this.index = this._register(new GitDocument(toGitResource(modified.uri, ''), () => this.updateScheduler.schedule(), textModelService, fileService, textFileService));

		// Source Control reports staging, unstaging and commits right away, before the git documents change.
		// The git extension stages selected lines on top of its `~` document, which it reads again when it
		// stages, before its status run lists the file as staged: `~` of a new file then stays empty, and the
		// next staged lines would replace the ones staged before. Read it again too, once the status is current.
		const stagingBaseUri = toGitResource(modified.uri, '~');
		const reloadScheduler = this._register(new RunOnceScheduler(() => {
			this.head.reload();
			this.index.reload();
			if (textFileService.files.get(stagingBaseUri)) {
				textFileService.files.resolve(stagingBaseUri, { reload: { async: true }, forceReadFromFile: true });
			}
		}, RELOAD_DELAY));
		const repository = scmService.getRepository(modified.uri);
		if (repository) {
			this._register(repository.provider.onDidChangeResources(() => reloadScheduler.schedule()));
		}

		this.originalDecorations = diffEditor.getOriginalEditor().createDecorationsCollection();
		this.modifiedDecorations = diffEditor.getModifiedEditor().createDecorationsCollection();
		this._register(toDisposable(() => {
			this.originalDecorations.clear();
			this.modifiedDecorations.clear();
		}));

		this.setDimmed(true);
		this._register(toDisposable(() => this.setDimmed(false)));
		this._register(toDisposable(() => setBranchChangesWorkingTreeDiff(this, modified.uri, undefined)));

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
			const [uncommitted, unstaged] = await Promise.all([this.computeChanges(this.head), this.computeChanges(this.index)]);
			if (this._store.isDisposed || version !== this.modified.getVersionId()) {
				return; // the content changed meanwhile and scheduled another update
			}

			const total = this.diffEditor.getDiffComputationResult()?.changes2;
			if (!total) {
				return; // the diff editor has not computed its diff yet; it notifies when it has
			}

			// Line staging stages against the index; without a diff from it nothing is offered
			setBranchChangesWorkingTreeDiff(this, this.modified.uri, unstaged);

			// Without the uncommitted changes the diff keeps the normal colors rather than showing a wrong guess
			this.setDimmed(!!uncommitted);
			// Without the unstaged changes nothing is marked staged
			const { modifiedBright, originalBright, modifiedStaged, originalStaged } = classifyBranchDiff(total, uncommitted ?? [], uncommitted ? unstaged : undefined);
			this.modifiedDecorations.set([...toDecorations(modifiedBright, BRIGHT_DECORATION), ...toDecorations(modifiedStaged, STAGED_DECORATION)]);
			this.originalDecorations.set([...toDecorations(originalBright, BRIGHT_DECORATION), ...toDecorations(originalStaged, STAGED_DECORATION)]);
		} catch (error) {
			onUnexpectedError(error);
		} finally {
			this.isUpdating = false;
		}
	}

	/**
	 * The changes of the working tree file over `document` (`HEAD` or the index). A file that the
	 * document does not have is new to it, so all of the file is changed. Undefined when the diff
	 * cannot be computed.
	 */
	private async computeChanges(document: GitDocument): Promise<readonly LineRangeMapping[] | undefined> {
		await document.resolve();
		if (this._store.isDisposed) {
			return undefined;
		}

		if (!document.model) {
			return [new LineRangeMapping(new LineRange(1, 1), new LineRange(1, this.modified.getLineCount() + 1))];
		}

		// Undefined when either side changed meanwhile, which schedules another update
		return computeRefinedLineChanges(this.editorWorkerService, document.model, this.modified);
	}
}

/**
 * The changes from `original` to `modified`, line by line (see {@link refineLineChanges}). Undefined
 * when the diff cannot be computed or either model changed while it was.
 */
export async function computeRefinedLineChanges(editorWorkerService: IEditorWorkerService, original: ITextModel, modified: ITextModel): Promise<LineRangeMapping[] | undefined> {
	const versions = [original.getVersionId(), modified.getVersionId()];
	const diff = await editorWorkerService.computeDiff(original.uri, modified.uri, { ignoreTrimWhitespace: false, maxComputationTimeMs: 1000, computeMoves: false }, 'advanced');
	if (!diff || diff.quitEarly || original.isDisposed() || modified.isDisposed() || versions[0] !== original.getVersionId() || versions[1] !== modified.getVersionId()) {
		return undefined;
	}
	// Per line: a line the algorithm joined into a change while it is the same on both sides is not changed
	return refineLineChanges(diff.changes, lineNumber => original.getLineContent(lineNumber), lineNumber => modified.getLineContent(lineNumber));
}

function toDecorations(ranges: readonly LineRange[], options: IModelDecorationOptions): IModelDeltaDecoration[] {
	return ranges
		.filter(range => !range.isEmpty)
		.map(range => ({ range: new Range(range.startLineNumber, 1, range.endLineNumberExclusive - 1, 1), options }));
}

/**
 * Dims the committed changes of a diff of all the changes of a branch and colors the staged ones,
 * which the Branch Changes view opens from the file at the merge base to the file in the working tree. Every other diff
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
		@ITextFileService private readonly textFileService: ITextFileService,
		@ISCMService private readonly scmService: ISCMService,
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

		if (!isBranchChangesBaseResource(model.original.uri) || model.modified.uri.scheme !== Schemas.file) {
			return;
		}

		this.session.value = new BranchChangesDiffDimSession(this.diffEditor, model.modified, this.textModelService, this.editorWorkerService, this.fileService, this.textFileService, this.scmService);
	}
}

registerDiffEditorContribution(BranchChangesDiffDimContribution.ID, BranchChangesDiffDimContribution);
