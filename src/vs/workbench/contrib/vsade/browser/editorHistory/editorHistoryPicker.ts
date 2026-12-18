/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Codicon } from '../../../../../base/common/codicons.js';
import { compareItemsByFuzzyScore, FuzzyScorerCache, prepareQuery, scoreItemFuzzy } from '../../../../../base/common/fuzzyScorer.js';
import { DisposableStore } from '../../../../../base/common/lifecycle.js';
import { basenameOrAuthority, dirname } from '../../../../../base/common/resources.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { URI } from '../../../../../base/common/uri.js';
import { ILanguageService } from '../../../../../editor/common/languages/language.js';
import { getIconClasses } from '../../../../../editor/common/services/getIconClasses.js';
import { IModelService } from '../../../../../editor/common/services/model.js';
import { localize } from '../../../../../nls.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IResourceEditorInput } from '../../../../../platform/editor/common/editor.js';
import { ILabelService } from '../../../../../platform/label/common/label.js';
import { IKeyMods, IQuickInputButton, IQuickInputService, IQuickPickItemWithResource, QuickPickItemScorerAccessor, quickPickItemScorerAccessor } from '../../../../../platform/quickinput/common/quickInput.js';
import { EditorResourceAccessor, isEditorInput, IWorkbenchEditorConfiguration } from '../../../../common/editor.js';
import { EditorInput } from '../../../../common/editor/editorInput.js';
import { ICustomEditorLabelService } from '../../../../services/editor/common/customEditorLabelService.js';
import { IEditorGroupsService } from '../../../../services/editor/common/editorGroupsService.js';
import { ACTIVE_GROUP, IEditorService, SIDE_GROUP } from '../../../../services/editor/common/editorService.js';
import { IFilesConfigurationService } from '../../../../services/filesConfiguration/common/filesConfigurationService.js';
import { IHistoryService } from '../../../../services/history/common/history.js';
import { IWorkingCopyService } from '../../../../services/workingCopy/common/workingCopyService.js';
import { IEditorRecencyService, mergeByRecency } from '../../common/editorHistory/editorHistory.js';
import { isSameMultibufferSource } from '../../common/multibuffer/multibuffer.js';
import { IClosedMultibuffer, IMultibufferService } from '../../common/multibuffer/multibufferService.js';

/** An entry of the picker: an editor of the editor history, or a closed multibuffer that opens by running it again. */
type EditorHistoryEntry =
	| { readonly kind: 'editor'; readonly editor: EditorInput | IResourceEditorInput }
	| { readonly kind: 'closedMultibuffer'; readonly closed: IClosedMultibuffer };

interface IEditorHistoryPick extends IQuickPickItemWithResource {
	readonly entry: EditorHistoryEntry;
	readonly lastActive: number;
}

/** The setting of Go to File that orders the editor history by recency, instead of by how well it matches, while filtering. */
const HISTORY_FILTER_SORT_ORDER_SETTING = 'search.quickOpen.history.filterSortOrder';

/** Matches on the name of an editor only, unless the query has a path separator. */
const labelOnlyAccessor = new QuickPickItemScorerAccessor({ skipDescription: true });

/**
 * A picker of the editor history with an input to filter it, unlike Go to File it never lists the files of the
 * workspace. It lists the closed multibuffers too, which run their search or reference lookup again when picked.
 */
export class EditorHistoryPicker {

	private readonly scorerCache: FuzzyScorerCache = Object.create(null);

	constructor(
		@IQuickInputService private readonly quickInputService: IQuickInputService,
		@IHistoryService private readonly historyService: IHistoryService,
		@IEditorService private readonly editorService: IEditorService,
		@IEditorGroupsService private readonly editorGroupsService: IEditorGroupsService,
		@IMultibufferService private readonly multibufferService: IMultibufferService,
		@IEditorRecencyService private readonly editorRecencyService: IEditorRecencyService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@ILabelService private readonly labelService: ILabelService,
		@ICustomEditorLabelService private readonly customEditorLabelService: ICustomEditorLabelService,
		@IModelService private readonly modelService: IModelService,
		@ILanguageService private readonly languageService: ILanguageService,
		@IWorkingCopyService private readonly workingCopyService: IWorkingCopyService,
		@IFilesConfigurationService private readonly filesConfigurationService: IFilesConfigurationService,
	) { }

	show(): void {
		const store = new DisposableStore();
		const picker = store.add(this.quickInputService.createQuickPick<IEditorHistoryPick>());
		picker.placeholder = localize('editorHistory.placeholder', "Search recently opened editors by name");
		// The picks are filtered and highlighted here, by the rules of the editor history of Go to File
		picker.matchOnLabel = false;
		picker.matchOnDescription = false;
		picker.matchOnDetail = false;
		picker.sortByLabel = false;

		let picks = this.createPicks();
		const update = () => {
			const query = picker.value;
			const shown = this.filter(picks, query);
			picker.items = shown;
			// The active editor comes first: start on the one before it, so that Enter goes back to it at once
			if (!query.trim() && shown.length > 1 && this.editorGroupsService.activeGroup.count > 0) {
				picker.activeItems = [shown[1]];
			}
		};

		store.add(picker.onDidChangeValue(update));
		store.add(picker.onDidAccept(event => {
			const pick = picker.activeItems[0];
			if (!pick) {
				return;
			}
			const keyMods = picker.keyMods;
			if (!event.inBackground) {
				picker.hide();
			}
			void this.open(pick.entry, keyMods, false, event.inBackground);
		}));
		store.add(picker.onDidTriggerItemButton(({ item, button }) => {
			if (button === item.buttons?.[0] && this.editorGroupsService.supportsSplitting) {
				picker.hide();
				void this.open(item.entry, picker.keyMods, true, false);
				return;
			}
			this.remove(item.entry);
			// The shown picks are copies with highlights: tell them by their entries
			picks = picks.filter(pick => pick.entry !== item.entry);
			update();
		}));
		store.add(picker.onDidHide(() => store.dispose()));

		update();
		picker.show();
	}

	/** The editor history and the closed multibuffers, by recency; a closed multibuffer that is open again is left out. */
	private createPicks(): IEditorHistoryPick[] {
		const history = this.historyService.getHistory();
		const openSources = history.flatMap(editor => {
			const source = isEditorInput(editor) ? this.multibufferService.getSource(editor) : undefined;
			return source ? [source] : [];
		});
		const closed = this.multibufferService.getClosed().filter(entry => !openSources.some(source => isSameMultibufferSource(source, entry.source)));
		return mergeByRecency(
			history.map(editor => this.createEditorPick(editor)),
			closed.map(entry => this.createClosedMultibufferPick(entry)),
			pick => pick.lastActive,
		);
	}

	private filter(picks: readonly IEditorHistoryPick[], value: string): IEditorHistoryPick[] {
		const query = prepareQuery(value);
		if (!query.normalized) {
			return picks.map(pick => ({ ...pick, highlights: undefined }));
		}

		const accessor = query.containsPathSeparator ? quickPickItemScorerAccessor : labelOnlyAccessor;
		const matches: IEditorHistoryPick[] = [];
		for (const pick of picks) {
			const { score, labelMatch, descriptionMatch } = scoreItemFuzzy(pick, query, false, accessor, this.scorerCache);
			if (score) {
				matches.push({ ...pick, highlights: { label: labelMatch, description: descriptionMatch } });
			}
		}
		if (this.configurationService.getValue<string>(HISTORY_FILTER_SORT_ORDER_SETTING) === 'recency') {
			return matches;
		}
		return matches.sort((a, b) => compareItemsByFuzzyScore(a, b, query, false, accessor, this.scorerCache));
	}

	private createEditorPick(editor: EditorInput | IResourceEditorInput): IEditorHistoryPick {
		let resource: URI | undefined;
		let label: string;
		let description: string | undefined;
		let isDirty: boolean;
		let iconClasses: string[];
		if (isEditorInput(editor)) {
			resource = EditorResourceAccessor.getOriginalUri(editor);
			label = editor.getName();
			description = editor.getDescription();
			isDirty = editor.isDirty() && !editor.isSaving();
			iconClasses = getIconClasses(this.modelService, this.languageService, resource, undefined, editor.getIcon()).concat(editor.getLabelExtraClasses());
		} else {
			resource = editor.resource;
			const customLabel = this.customEditorLabelService.getName(resource);
			label = customLabel || basenameOrAuthority(resource);
			description = this.labelService.getUriLabel(customLabel ? resource : dirname(resource), { relative: true });
			isDirty = this.workingCopyService.isDirty(resource) && !this.filesConfigurationService.hasShortAutoSaveDelay(resource);
			iconClasses = getIconClasses(this.modelService, this.languageService, resource);
		}
		const removeButton: IQuickInputButton = {
			// The style of Go to File, which turns the dot of an unsaved editor into a close button on hover
			iconClass: isDirty ? `dirty-anything ${ThemeIcon.asClassName(Codicon.circleFilled)}` : ThemeIcon.asClassName(Codicon.close),
			tooltip: localize('editorHistory.remove', "Remove from Recently Opened"),
			alwaysVisible: isDirty,
		};
		return {
			entry: { kind: 'editor', editor },
			lastActive: this.editorRecencyService.getLastActive(editor),
			resource,
			label,
			description,
			ariaLabel: isDirty ? localize('editorHistory.ariaLabelDirty', "{0} unsaved changes", description ? `${label} ${description}` : label) : undefined,
			iconClasses,
			buttons: [...this.getOpenToSideButtons(), removeButton],
		};
	}

	private createClosedMultibufferPick(closed: IClosedMultibuffer): IEditorHistoryPick {
		const isSearch = closed.source.kind === 'textSearch';
		const description = isSearch
			? localize('editorHistory.closedSearch', "closed multibuffer, searches again")
			: localize('editorHistory.closedReferences', "closed multibuffer, finds the references again");
		// Two closed multibuffers can have the same title and differ only in their file filter
		const filter = closed.source.fileFilter?.text.trim();
		return {
			entry: { kind: 'closedMultibuffer', closed },
			lastActive: closed.lastActive,
			label: closed.title,
			description: filter ? localize('editorHistory.closedFiltered', "{0}, filter: {1}", description, filter) : description,
			// The classes of a file icon, as for an open multibuffer: the bare codicon classes would turn the whole label into the icon
			iconClasses: getIconClasses(this.modelService, this.languageService, undefined, undefined, isSearch ? Codicon.search : Codicon.references),
			buttons: [...this.getOpenToSideButtons(), {
				iconClass: ThemeIcon.asClassName(Codicon.close),
				tooltip: localize('editorHistory.removeClosed', "Remove from Recently Opened"),
			}],
		};
	}

	private getOpenToSideButtons(): IQuickInputButton[] {
		if (!this.editorGroupsService.supportsSplitting) {
			return [];
		}
		const direction = this.configurationService.getValue<IWorkbenchEditorConfiguration>().workbench?.editor?.openSideBySideDirection;
		return [direction === 'down'
			? { iconClass: ThemeIcon.asClassName(Codicon.splitVertical), tooltip: localize('editorHistory.openToBottom', "Open to the Bottom") }
			: { iconClass: ThemeIcon.asClassName(Codicon.splitHorizontal), tooltip: localize('editorHistory.openToSide', "Open to the Side") }];
	}

	/** Opens `entry` as Go to File does: Alt opens it to the side, Cmd/Ctrl keeps it open. */
	private async open(entry: EditorHistoryEntry, keyMods: IKeyMods, forceSideBySide: boolean, inBackground: boolean): Promise<void> {
		const group = this.editorGroupsService.supportsSplitting && (forceSideBySide || keyMods.alt) ? SIDE_GROUP : ACTIVE_GROUP;
		if (entry.kind === 'closedMultibuffer') {
			return this.multibufferService.reopen(entry.closed, group);
		}

		const editorConfig = this.configurationService.getValue<IWorkbenchEditorConfiguration>().workbench?.editor;
		const pinned = keyMods.ctrlCmd || inBackground || !editorConfig?.enablePreviewFromQuickOpen || !editorConfig?.enablePreview;
		const options = { pinned, preserveFocus: inBackground };
		if (isEditorInput(entry.editor)) {
			await this.editorService.openEditor(entry.editor, options, group);
		} else {
			await this.editorService.openEditor({ ...entry.editor, options: { ...entry.editor.options, ...options } }, group);
		}
	}

	private remove(entry: EditorHistoryEntry): void {
		if (entry.kind === 'closedMultibuffer') {
			this.multibufferService.removeClosed(entry.closed);
		} else {
			this.historyService.removeFromHistory(entry.editor);
		}
	}
}
