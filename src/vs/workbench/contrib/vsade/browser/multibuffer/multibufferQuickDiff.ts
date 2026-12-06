/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Event } from '../../../../../base/common/event.js';
import { Disposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { URI } from '../../../../../base/common/uri.js';
import { ICodeEditor } from '../../../../../editor/browser/editorBrowser.js';
import { IEditorDecorationsCollection } from '../../../../../editor/common/editorCommon.js';
import { ModelDecorationOptions } from '../../../../../editor/common/model/textModel.js';
import { localize } from '../../../../../nls.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IQuickDiffModelService, QuickDiffModel } from '../../../scm/browser/quickDiffModel.js';
import { ChangeType, IQuickDiffService } from '../../../scm/common/quickDiff.js';
import { computeQuickDiffGutterMarks, IMultibufferQuickDiffMark } from '../../common/multibuffer/multibufferQuickDiff.js';

/**
 * The options of a gutter indicator. They use the classes of the indicators of the editor of a file, whose styles are
 * global, so the indicators look the same and follow the same width and visibility settings.
 */
function createOptions(type: ChangeType, secondary: boolean, pattern: boolean): ModelDecorationOptions {
	const name = type === ChangeType.Add ? 'added' : type === ChangeType.Modify ? 'modified' : 'deleted';
	const tooltip = type === ChangeType.Add
		? localize('multibuffer.quickDiff.added', "Added lines")
		: type === ChangeType.Modify
			? localize('multibuffer.quickDiff.modified', "Changed lines")
			: localize('multibuffer.quickDiff.deleted', "Removed lines");
	return ModelDecorationOptions.register({
		description: 'vsade-multibuffer-quick-diff',
		isWholeLine: type !== ChangeType.Delete,
		linesDecorationsClassName: `dirty-diff-glyph dirty-diff-${name} ${secondary ? 'secondary' : 'primary'}${pattern ? ' pattern' : ''}`,
		linesDecorationsTooltip: tooltip,
	});
}

const OPTIONS = new Map<string, ModelDecorationOptions>();

function getOptions(mark: IMultibufferQuickDiffMark, pattern: { readonly added: boolean; readonly modified: boolean }): ModelDecorationOptions {
	// Removed lines have no pattern
	const usePattern = mark.type === ChangeType.Add ? pattern.added : mark.type === ChangeType.Modify ? pattern.modified : false;
	const key = `${mark.type}/${mark.secondary}/${usePattern}`;
	let options = OPTIONS.get(key);
	if (!options) {
		options = createOptions(mark.type, mark.secondary, usePattern);
		OPTIONS.set(key, options);
	}
	return options;
}

/**
 * Shows the git diff indicators of a file in the gutter of the editor of a multibuffer that shows it, as the editor of
 * the file does. The workbench only decorates the editors of editor tabs, which the editors of a multibuffer are not.
 */
export class MultibufferQuickDiffDecorator extends Disposable {

	private readonly decorations: IEditorDecorationsCollection;
	private readonly model: QuickDiffModel | undefined;

	constructor(
		editor: ICodeEditor,
		resource: URI,
		@IQuickDiffModelService quickDiffModelService: IQuickDiffModelService,
		@IQuickDiffService private readonly quickDiffService: IQuickDiffService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
	) {
		super();
		this.decorations = editor.createDecorationsCollection();
		this._register(toDisposable(() => this.decorations.clear()));

		// No reference for a file that is not a text file of the workspace, such as an untitled one
		const reference = quickDiffModelService.createQuickDiffModelReference(resource);
		if (!reference) {
			this.model = undefined;
			return;
		}
		this._register(reference);
		this.model = reference.object;

		this._register(configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('scm.diffDecorations') || e.affectsConfiguration('scm.diffDecorationsGutterPattern')) {
				this.render();
			}
		}));
		this._register(Event.runAndSubscribe(this.model.onDidChange, () => this.render()));
	}

	private render(): void {
		const model = this.model;
		const decorations = this.configurationService.getValue<string>('scm.diffDecorations');
		if (!model || (decorations !== 'all' && decorations !== 'gutter')) {
			this.decorations.clear();
			return;
		}
		const pattern = this.configurationService.getValue<{ added: boolean; modified: boolean } | undefined>('scm.diffDecorationsGutterPattern') ?? { added: false, modified: true };
		const marks = computeQuickDiffGutterMarks(model.changes, model.quickDiffs, id => this.quickDiffService.isQuickDiffProviderVisible(id));
		this.decorations.set(marks.map(mark => ({
			range: mark.type === ChangeType.Delete
				? { startLineNumber: mark.startLineNumber, startColumn: Number.MAX_VALUE, endLineNumber: mark.startLineNumber, endColumn: Number.MAX_VALUE }
				: { startLineNumber: mark.startLineNumber, startColumn: 1, endLineNumber: mark.endLineNumber, endColumn: 1 },
			options: getOptions(mark, pattern),
		})));
	}
}
