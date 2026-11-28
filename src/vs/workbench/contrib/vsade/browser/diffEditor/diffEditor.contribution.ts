/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable, MutableDisposable } from '../../../../../base/common/lifecycle.js';
import { IDiffEditor } from '../../../../../editor/browser/editorBrowser.js';
import { registerDiffEditorContribution } from '../../../../../editor/browser/editorExtensions.js';
import { diffEditorDefaultOptions } from '../../../../../editor/common/config/diffEditor.js';
import { IDiffEditorOptions } from '../../../../../editor/common/config/editorOptions.js';
import { IDiffEditorContribution } from '../../../../../editor/common/editorCommon.js';
import { ITextResourceConfigurationService } from '../../../../../editor/common/services/textResourceConfiguration.js';
import { localize } from '../../../../../nls.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { TextDiffEditor } from '../../../../browser/parts/editor/textDiffEditor.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { DiffEditorSettingId, getInlineWhenOriginalEmptyAction, InlineWhenOriginalEmptyAction } from '../../common/diffEditor/diffEditor.js';

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'vsade.diffEditor',
	title: localize('diffEditorConfigurationTitle', "Diff Editor (vsade)"),
	type: 'object',
	properties: {
		[DiffEditorSettingId.InlineWhenOriginalEmpty]: {
			type: 'boolean',
			default: true,
			scope: ConfigurationScope.WINDOW,
			markdownDescription: localize('diffEditor.inlineWhenOriginalEmpty', "Controls whether a diff whose original side is empty, such as an untracked file, is shown in one column instead of side by side. Once the original side has content, for example after the first lines are staged, the diff returns to the layout of `#diffEditor.renderSideBySide#`."),
		},
	},
});

/**
 * Gutter options of every diff tab: no glyph margin on either side (breakpoints, lightbulb lane),
 * no revert arrows, and line numbers only as wide as the file's line count needs.
 */
const compactGutterOptions: IDiffEditorOptions = {
	glyphMargin: false,
	renderMarginRevertIcon: false,
	lineNumbersMinChars: 1,
};

/**
 * Makes the diff of a file pane use its width for code: a compact gutter, and one column while
 * the original side is empty, so a new file does not spend half of the editor on an empty left
 * side. Diff editors embedded in other UI (multi-file diff, chat, notebooks) are left alone.
 */
class DiffEditorWidthContribution extends Disposable implements IDiffEditorContribution {

	static readonly ID = 'vsade.diffEditor.width';

	private readonly originalListener = this._register(new MutableDisposable());
	private isInline = false;

	constructor(
		private readonly diffEditor: IDiffEditor,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@ITextResourceConfigurationService private readonly textResourceConfigurationService: ITextResourceConfigurationService,
		@IEditorService private readonly editorService: IEditorService,
	) {
		super();

		this._register(diffEditor.onDidChangeModel(() => this.onDidChangeModel()));
		this._register(configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration(DiffEditorSettingId.InlineWhenOriginalEmpty)) {
				this.update();
			}
		}));
	}

	private onDidChangeModel(): void {
		const model = this.diffEditor.getModel();
		if (!model) {
			// Keep the layout while the pane switches inputs, so consecutive new files do not flash side by side
			this.originalListener.clear();
			return;
		}
		this.originalListener.value = model.original.onDidChangeContent(() => this.update());
		if (this.isFilePaneControl()) {
			// Applied after the pane has pushed the configured options for the new input; later configuration
			// changes push only the keys that changed, so these stay
			this.diffEditor.updateOptions(compactGutterOptions);
		}
		this.update();
	}

	private update(): void {
		const model = this.diffEditor.getModel();
		if (!model || !this.isFilePaneControl()) {
			return;
		}

		const enabled = this.configurationService.getValue<boolean>(DiffEditorSettingId.InlineWhenOriginalEmpty);
		const action = getInlineWhenOriginalEmptyAction(enabled, model.original.getValueLength(), model.modified.getValueLength(), this.isInline);
		if (action === InlineWhenOriginalEmptyAction.Inline) {
			this.isInline = true;
			this.diffEditor.updateOptions({ renderSideBySide: false, hideOriginalLineNumbers: true });
		} else if (action === InlineWhenOriginalEmptyAction.Restore) {
			this.isInline = false;
			const configured = this.textResourceConfigurationService.getValue<IDiffEditorOptions | undefined>(model.modified.uri, 'diffEditor');
			this.diffEditor.updateOptions({
				renderSideBySide: configured?.renderSideBySide ?? diffEditorDefaultOptions.renderSideBySide,
				hideOriginalLineNumbers: configured?.hideOriginalLineNumbers ?? diffEditorDefaultOptions.hideOriginalLineNumbers,
			});
		}
	}

	private isFilePaneControl(): boolean {
		return this.editorService.visibleEditorPanes.some(pane => pane instanceof TextDiffEditor && pane.getControl() === this.diffEditor);
	}
}

registerDiffEditorContribution(DiffEditorWidthContribution.ID, DiffEditorWidthContribution);
