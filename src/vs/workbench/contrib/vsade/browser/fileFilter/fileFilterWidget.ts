/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/fileFilter.css';
import { $, addStandardDisposableListener, append, EventType, isAncestorOfActiveElement, trackFocus } from '../../../../../base/browser/dom.js';
import { IKeyboardEvent } from '../../../../../base/browser/keyboardEvent.js';
import { IActionViewItemOptions } from '../../../../../base/browser/ui/actionbar/actionViewItems.js';
import { InputBox, MessageType } from '../../../../../base/browser/ui/inputbox/inputBox.js';
import { ToggleActionViewItem } from '../../../../../base/browser/ui/toggle/toggle.js';
import { Action, IAction } from '../../../../../base/common/actions.js';
import { RunOnceScheduler } from '../../../../../base/common/async.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { Emitter, Event } from '../../../../../base/common/event.js';
import { KeyCode } from '../../../../../base/common/keyCodes.js';
import { Disposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { autorun, constObservable, derived, derivedOpts, IObservable, observableValue } from '../../../../../base/common/observable.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { localize } from '../../../../../nls.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IContextKey, IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { IContextViewService } from '../../../../../platform/contextview/browser/contextView.js';
import { observableConfigValue } from '../../../../../platform/observable/common/platformObservableUtils.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../../platform/storage/common/storage.js';
import { defaultInputBoxStyles, defaultToggleStyles } from '../../../../../platform/theme/browser/defaultStyles.js';
import { EMPTY_FILE_FILTER_STATE, FileFilterActiveContext, FileFilterInputFocusContext, FileFilterSettingId, FileFilterViewContext, equalsFileFilter, getFileFilterStorageKey, getUnknownFileFilterTemplates, IFileFilterQuery, IFileFilterState, parseFileFilter, readFileFilterState } from '../../common/fileFilter/fileFilter.js';
import { compileFileFilterTemplates } from '../../common/fileFilter/fileFilterTemplates.js';

/** How long typing pauses before the filter applies. */
const FILTER_DELAY = 150;

/** The widgets of the views that have one, so commands can find the one of a view. */
const widgets = new Set<FileFilterWidget>();

/** The file filter of the view that has the focus. */
export function getFocusedFileFilterWidget(): FileFilterWidget | undefined {
	for (const widget of widgets) {
		if (widget.isEnabled() && isAncestorOfActiveElement(widget.viewElement)) {
			return widget;
		}
	}
	return undefined;
}

/** The file filter of the view `viewId`, if it is rendered. */
export function getFileFilterWidget(viewId: string): FileFilterWidget | undefined {
	for (const widget of widgets) {
		if (widget.viewId === viewId) {
			return widget;
		}
	}
	return undefined;
}

/**
 * The input on top of a view that shows only the files whose relative path matches it. It remembers its text and
 * fuzzy toggle per view in the workspace, and hides itself while `vsade.fileFilter.enabled` is off. Outside of a view,
 * such as in a multibuffer, it has no `viewId`: it always shows, and its owner keeps its state.
 */
export class FileFilterWidget extends Disposable {

	/** The height the widget takes from the view body, `0` while hidden. */
	static readonly HEIGHT = 32;

	readonly element: HTMLElement;
	private readonly inputBox: InputBox;
	private readonly fuzzyAction: Action;
	private readonly clearAction: Action;
	private readonly applyScheduler: RunOnceScheduler;

	private readonly _state = observableValue<IFileFilterState>(this, EMPTY_FILE_FILTER_STATE);
	/** The text and the toggle that apply. */
	readonly state: IObservable<IFileFilterState> = this._state;
	private readonly enabled: IObservable<boolean>;

	/** The warning of the view, such as that the results were cut off. */
	private viewWarning: string | undefined;
	/** The warning about `?name` terms without a template, shown in place of the one of the view. */
	private templateWarning: string | undefined;

	/** What the views filter with: `undefined` while nothing is filtered or the feature is off. */
	readonly query: IObservable<IFileFilterQuery | undefined>;

	private readonly _onDidChangeHeight = this._register(new Emitter<void>());
	readonly onDidChangeHeight: Event<void> = this._onDidChangeHeight.event;

	private readonly _onDidRequestFocusView = this._register(new Emitter<void>());
	/** Enter, Down or Escape in an empty input: the view should focus its tree. */
	readonly onDidRequestFocusView: Event<void> = this._onDidRequestFocusView.event;

	private readonly inputFocusContext: IContextKey<boolean>;
	private readonly activeContext: IContextKey<boolean>;

	constructor(
		readonly viewId: string | undefined,
		readonly viewElement: HTMLElement,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IContextViewService contextViewService: IContextViewService,
		@IConfigurationService configurationService: IConfigurationService,
		@IStorageService private readonly storageService: IStorageService,
	) {
		super();

		this.element = $('.vsade-file-filter');
		append(this.element, $(`span.vsade-file-filter-icon${ThemeIcon.asCSSSelector(Codicon.search)}`));

		this.fuzzyAction = this._register(new Action('vsade.fileFilter.toggleFuzzy', localize('fileFilter.fuzzy', "Fuzzy Match"), ThemeIcon.asClassName(Codicon.searchFuzzy), true, () => { this.fuzzyAction.checked = !this.fuzzyAction.checked; }));
		this.clearAction = this._register(new Action('vsade.fileFilter.clearInput', localize('fileFilter.clear', "Clear Filter"), ThemeIcon.asClassName(Codicon.close), true, () => {
			this.clear();
			this.inputBox.focus();
		}));

		this.inputBox = this._register(new InputBox(this.element, contextViewService, {
			placeholder: localize('fileFilter.placeholder', "Filter files"),
			ariaLabel: localize('fileFilter.ariaLabel', "Filter files by relative path. Separate terms with spaces, exclude with !, use a template with ?"),
			tooltip: localize('fileFilter.tooltip', "Show only files whose relative path contains every term. Separate terms with spaces; a term starting with ! excludes; ?name stands for a template of the vsade.fileFilter.templates setting."),
			inputBoxStyles: defaultInputBoxStyles,
			actions: [this.fuzzyAction],
			actionViewItemProvider: (action: IAction, options: IActionViewItemOptions) => action.id === this.fuzzyAction.id ? new ToggleActionViewItem(null, action, { ...options, toggleStyles: defaultToggleStyles }) : undefined,
		}));

		this.inputFocusContext = FileFilterInputFocusContext.bindTo(contextKeyService);
		this.activeContext = FileFilterActiveContext.bindTo(contextKeyService);
		const viewContext = FileFilterViewContext.bindTo(contextKeyService);
		this._register(toDisposable(() => {
			this.inputFocusContext.reset();
			this.activeContext.reset();
			viewContext.reset();
		}));

		const focusTracker = this._register(trackFocus(this.inputBox.inputElement));
		this._register(focusTracker.onDidFocus(() => this.inputFocusContext.set(true)));
		this._register(focusTracker.onDidBlur(() => this.inputFocusContext.set(false)));

		this.enabled = viewId === undefined ? constObservable(true) : observableConfigValue(FileFilterSettingId.Enabled, true, configurationService);
		const templatesValue = observableConfigValue<unknown>(FileFilterSettingId.Templates, undefined, configurationService);
		const templates = derived(this, reader => compileFileFilterTemplates(templatesValue.read(reader)));
		this.query = derivedOpts({ owner: this, equalsFn: equalsFileFilter }, reader => {
			const state = this.state.read(reader);
			return this.enabled.read(reader) ? parseFileFilter(state.text, state.fuzzy, templates.read(reader)) : undefined;
		});

		// Restore before listening, so restoring does not write back
		if (viewId !== undefined) {
			const restored = readFileFilterState(this.storageService.get(getFileFilterStorageKey(viewId), StorageScope.WORKSPACE));
			this.inputBox.value = restored.text;
			this.fuzzyAction.checked = restored.fuzzy;
			this._state.set(restored, undefined);
		}
		this.updateControls();

		this._register(autorun(reader => {
			const defined = templates.read(reader);
			const unknown = getUnknownFileFilterTemplates(this.state.read(reader).text, defined);
			this.templateWarning = this.getTemplateWarning(unknown, [...defined.keys()]);
			this.updateWarning();
		}));

		this.applyScheduler = this._register(new RunOnceScheduler(() => this.apply(), FILTER_DELAY));
		this._register(this.inputBox.onDidChange(() => {
			this.updateControls();
			this.applyScheduler.schedule();
		}));
		this._register(addStandardDisposableListener(this.inputBox.inputElement, EventType.KEY_DOWN, e => this.onKeyDown(e)));
		// The toggle sets `checked` on its action without running it
		this._register(this.fuzzyAction.onDidChange(e => {
			if (e.checked !== undefined) {
				this.applyScheduler.cancel();
				this.apply();
			}
		}));

		this._register(Event.runAndSubscribe(configurationService.onDidChangeConfiguration, e => {
			if (!e || e.affectsConfiguration(FileFilterSettingId.Enabled)) {
				const enabled = this.isEnabled();
				this.element.classList.toggle('hidden', !enabled);
				viewContext.set(enabled);
				if (e) {
					this._onDidChangeHeight.fire();
				}
			}
		}));

		widgets.add(this);
		this._register(toDisposable(() => widgets.delete(this)));
	}

	isEnabled(): boolean {
		return this.enabled.get();
	}

	get height(): number {
		return this.isEnabled() ? FileFilterWidget.HEIGHT : 0;
	}

	hasFocus(): boolean {
		return this.inputBox.hasFocus();
	}

	focus(): void {
		this.inputBox.focus();
		this.inputBox.select();
	}

	clear(): void {
		if (this.inputBox.value) {
			this.inputBox.value = '';
			this.applyScheduler.cancel();
			this.apply();
		}
	}

	/** Shows `state`, such as that of another multibuffer, in place of what was typed. */
	setState(state: IFileFilterState): void {
		this.inputBox.value = state.text;
		this.fuzzyAction.checked = state.fuzzy;
		this.applyScheduler.cancel();
		this.apply();
	}

	/** Shows a warning on the input, such as that the results were cut off; `undefined` removes it. */
	setWarning(message: string | undefined): void {
		this.viewWarning = message;
		this.updateWarning();
	}

	private getTemplateWarning(unknown: readonly string[], defined: readonly string[]): string | undefined {
		if (!unknown.length) {
			return undefined;
		}
		const format = (names: readonly string[]) => names.map(name => `?${name}`).join(', ');
		return defined.length
			? localize('fileFilter.unknownTemplate', "No template for {0}. Defined in the {1} setting: {2}", format(unknown), FileFilterSettingId.Templates, format(defined))
			: localize('fileFilter.noTemplates', "No template for {0}. Define templates in the {1} setting.", format(unknown), FileFilterSettingId.Templates);
	}

	private updateWarning(): void {
		const message = this.templateWarning ?? this.viewWarning;
		if (message) {
			this.inputBox.showMessage({ content: message, type: MessageType.WARNING });
		} else {
			this.inputBox.hideMessage();
		}
	}

	layout(width: number): void {
		this.element.style.width = `${width}px`;
		this.inputBox.layout();
	}

	private apply(): void {
		const state: IFileFilterState = { text: this.inputBox.value, fuzzy: !!this.fuzzyAction.checked };
		const current = this.state.get();
		if (current.text === state.text && current.fuzzy === state.fuzzy) {
			return;
		}
		this._state.set(state, undefined);
		this.updateControls();
		if (this.viewId === undefined) {
			return;
		}
		if (state.text || state.fuzzy) {
			this.storageService.store(getFileFilterStorageKey(this.viewId), JSON.stringify(state), StorageScope.WORKSPACE, StorageTarget.MACHINE);
		} else {
			this.storageService.remove(getFileFilterStorageKey(this.viewId), StorageScope.WORKSPACE);
		}
	}

	private updateControls(): void {
		const hasText = this.inputBox.value.length > 0;
		this.activeContext.set(hasText);
		this.inputBox.setActions(hasText ? [this.fuzzyAction, this.clearAction] : [this.fuzzyAction]);
		if (!hasText) {
			this.setWarning(undefined);
		}
	}

	private onKeyDown(e: IKeyboardEvent): void {
		if (e.equals(KeyCode.Escape)) {
			if (this.inputBox.value) {
				this.clear();
			} else {
				this._onDidRequestFocusView.fire();
			}
		} else if (e.equals(KeyCode.Enter) || e.equals(KeyCode.DownArrow)) {
			// Apply what was typed right away, then move to the tree
			this.applyScheduler.cancel();
			this.apply();
			this._onDidRequestFocusView.fire();
		} else {
			return;
		}
		e.preventDefault();
		e.stopPropagation();
	}
}
