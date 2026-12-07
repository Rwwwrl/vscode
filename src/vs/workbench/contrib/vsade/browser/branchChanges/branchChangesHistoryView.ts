/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/branchChangesHistory.css';
import { $, addDisposableListener, append, EventType } from '../../../../../base/browser/dom.js';
import { IMouseEvent } from '../../../../../base/browser/mouseEvent.js';
import { IActionViewItem } from '../../../../../base/browser/ui/actionbar/actionbar.js';
import { IDropdownMenuActionViewItemOptions } from '../../../../../base/browser/ui/dropdown/dropdownActionViewItem.js';
import { StandardKeyboardEvent } from '../../../../../base/browser/keyboardEvent.js';
import { HoverStyle } from '../../../../../base/browser/ui/hover/hover.js';
import { HoverPosition } from '../../../../../base/browser/ui/hover/hoverWidget.js';
import { IListAccessibilityProvider } from '../../../../../base/browser/ui/list/listWidget.js';
import { DataTransfers, IDragAndDropData } from '../../../../../base/browser/dnd.js';
import { IKeyboardNavigationLabelProvider, IListDragAndDrop, IListRenderer, IListVirtualDelegate } from '../../../../../base/browser/ui/list/list.js';
import { Action, IAction } from '../../../../../base/common/actions.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { fromNow } from '../../../../../base/common/date.js';
import { onUnexpectedError } from '../../../../../base/common/errors.js';
import { KeyCode } from '../../../../../base/common/keyCodes.js';
import { DisposableStore, toDisposable } from '../../../../../base/common/lifecycle.js';
import { autorun, observableFromEvent } from '../../../../../base/common/observable.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { URI } from '../../../../../base/common/uri.js';
import { localize } from '../../../../../nls.js';
import { IClipboardService } from '../../../../../platform/clipboard/common/clipboardService.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { IContextMenuService } from '../../../../../platform/contextview/browser/contextView.js';
import { IHoverService } from '../../../../../platform/hover/browser/hover.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { IKeybindingService } from '../../../../../platform/keybinding/common/keybinding.js';
import { WorkbenchList } from '../../../../../platform/list/browser/listService.js';
import { IMarkdownRendererService } from '../../../../../platform/markdown/browser/markdownRenderer.js';
import { IOpenerService } from '../../../../../platform/opener/common/opener.js';
import { isDark } from '../../../../../platform/theme/common/theme.js';
import { IThemeService } from '../../../../../platform/theme/common/themeService.js';
import { ViewPane } from '../../../../browser/parts/views/viewPane.js';
import { IViewletViewOptions } from '../../../../browser/parts/views/viewsViewlet.js';
import { IViewDescriptorService } from '../../../../common/views.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { toHistoryItemHoverContent } from '../../../scm/browser/scmHistory.js';
import { ISCMHistoryItem } from '../../../scm/common/history.js';
import { BRANCH_CHANGES_HISTORY_VIEW_ID, BranchChangesCommandId, mergeBranchCommits, resolveCommitSelection, toShortCommitId } from '../../common/branchChanges/branchChanges.js';
import { AGENT_DOCK_COMMITS_DATA_TRANSFER, formatAgentDockCommits, IAgentDockCommits, serializeAgentDockCommits } from '../../common/agentDock/agentDockDrop.js';
import { BranchChangesModel, BranchChangesState } from './branchChangesModel.js';
import { openBranchChanges } from './branchChangesOpen.js';
import { BranchChangesRepositoryActionViewItem } from './branchChangesRepositoryPicker.js';
import { IBranchChangesService } from './branchChangesService.js';

/** A commit of the branch of one of the shown repositories. */
interface IBranchCommitItem {
	readonly commit: ISCMHistoryItem;
	readonly model: BranchChangesModel;
}

/** The height of a row: the subject and a line of details. */
const ROW_HEIGHT = 44;

/** How long loading goes on before the progress bar shows, so that quick reloads do not flicker. */
const PROGRESS_DELAY = 100;

class CommitDelegate implements IListVirtualDelegate<IBranchCommitItem> {

	getHeight(): number {
		return ROW_HEIGHT;
	}

	getTemplateId(): string {
		return CommitRenderer.TEMPLATE_ID;
	}
}

interface ICommitTemplate {
	readonly container: HTMLElement;
	readonly subject: HTMLElement;
	readonly details: HTMLElement;
	readonly elementDisposables: DisposableStore;
}

class CommitRenderer implements IListRenderer<IBranchCommitItem, ICommitTemplate> {

	static readonly TEMPLATE_ID = 'vsade.branchChanges.commit';
	readonly templateId = CommitRenderer.TEMPLATE_ID;

	constructor(
		/** The name of the repository of a commit to show on its row; undefined when one repository is shown. */
		private readonly getRepositoryName: (model: BranchChangesModel) => string | undefined,
		@IHoverService private readonly hoverService: IHoverService,
		@IMarkdownRendererService private readonly markdownRendererService: IMarkdownRendererService,
		@IThemeService private readonly themeService: IThemeService,
	) { }

	renderTemplate(container: HTMLElement): ICommitTemplate {
		const element = append(container, $('.vsade-branch-changes-commit'));
		return {
			container: element,
			subject: append(element, $('.subject')),
			details: append(element, $('.details')),
			elementDisposables: new DisposableStore(),
		};
	}

	renderElement({ commit, model }: IBranchCommitItem, _index: number, template: ICommitTemplate): void {
		template.subject.textContent = commit.subject;

		template.details.replaceChildren();
		this.renderAvatar(template, commit);
		const parts: HTMLElement[] = [];
		if (commit.author) {
			parts.push($('span.author', undefined, commit.author));
		}
		if (commit.timestamp !== undefined) {
			parts.push($('span.time', undefined, fromNow(commit.timestamp, true)));
		}
		parts.push($('span.hash', undefined, commit.displayId ?? toShortCommitId(commit.id)));
		const repositoryName = this.getRepositoryName(model);
		if (repositoryName) {
			parts.push($('span.repository', undefined, repositoryName));
		}
		parts.forEach((part, index) => {
			if (index > 0) {
				append(template.details, $('span.separator', undefined, '·'));
			}
			append(template.details, part);
		});

		const { content, disposables } = toHistoryItemHoverContent(this.markdownRendererService, commit, true);
		template.elementDisposables.add(disposables);
		template.elementDisposables.add(this.hoverService.setupDelayedHover(template.container, {
			content,
			additionalClasses: ['history-item-hover'],
			appearance: { compact: true, showPointer: true },
			position: { hoverPosition: HoverPosition.RIGHT },
			style: HoverStyle.Pointer,
		}, { groupId: 'vsade-branch-changes-history' }));
	}

	private renderAvatar(template: ICommitTemplate, commit: ISCMHistoryItem): void {
		const avatar = append(template.details, $('span.avatar'));
		const icon = commit.authorIcon;
		const renderFallback = () => {
			avatar.replaceChildren();
			append(avatar, $(`span${ThemeIcon.asCSSSelector(Codicon.account)}`));
		};

		if (!icon) {
			renderFallback();
		} else if (ThemeIcon.isThemeIcon(icon)) {
			append(avatar, $(`span${ThemeIcon.asCSSSelector(icon)}`));
		} else {
			const uri: URI = URI.isUri(icon) ? icon : isDark(this.themeService.getColorTheme().type) ? icon.dark : icon.light;
			const image = append(avatar, $<HTMLImageElement>('img'));
			image.alt = '';
			image.src = uri.toString(true);
			template.elementDisposables.add(addDisposableListener(image, EventType.ERROR, renderFallback));
		}
	}

	disposeElement(_commit: IBranchCommitItem, _index: number, template: ICommitTemplate): void {
		template.elementDisposables.clear();
	}

	disposeTemplate(template: ICommitTemplate): void {
		template.elementDisposables.dispose();
	}
}

class CommitAccessibilityProvider implements IListAccessibilityProvider<IBranchCommitItem> {

	getWidgetAriaLabel(): string {
		return localize('branchChanges.history.widgetAriaLabel', "Branch Commits");
	}

	getAriaLabel({ commit }: IBranchCommitItem): string {
		const details = [commit.author, commit.timestamp !== undefined ? fromNow(commit.timestamp, true) : undefined].filter(detail => !!detail);
		return details.length ? localize('branchChanges.history.commitAriaLabel', "{0}, {1}", commit.subject, details.join(', ')) : commit.subject;
	}
}

class CommitKeyboardNavigationLabelProvider implements IKeyboardNavigationLabelProvider<IBranchCommitItem> {

	getKeyboardNavigationLabel({ commit }: IBranchCommitItem): string {
		return commit.subject;
	}
}

/**
 * Drags the dragged commits (the selected ones when a selected commit is dragged) as the range of commits that spans
 * them, which the Agent Dock inserts as `commit: a1b2c3d4` or `commits: 0f1e2d3c^..a1b2c3d4`; elsewhere it drops as that text.
 */
class CommitDragAndDrop implements IListDragAndDrop<IBranchCommitItem> {

	getDragURI({ commit, model }: IBranchCommitItem): string | null {
		return `${model.root.toString()}:${commit.id}`;
	}

	getDragLabel(commits: IBranchCommitItem[]): string | undefined {
		const range = this.getRange(commits);
		return range ? formatAgentDockCommits(range) : undefined;
	}

	onDragStart(data: IDragAndDropData, originalEvent: DragEvent): void {
		const range = this.getRange(data.getData() as IBranchCommitItem[]);
		if (!range || !originalEvent.dataTransfer) {
			return;
		}
		originalEvent.dataTransfer.setData(AGENT_DOCK_COMMITS_DATA_TRANSFER, serializeAgentDockCommits(range));
		originalEvent.dataTransfer.setData(DataTransfers.TEXT, formatAgentDockCommits(range));
	}

	onDragOver(): boolean {
		return false;
	}

	drop(): void { }

	dispose(): void { }

	/** The range of the commits of the repository of the first dragged commit. */
	private getRange(commits: readonly IBranchCommitItem[]): IAgentDockCommits | undefined {
		const model = commits[0]?.model;
		if (!model) {
			return undefined;
		}
		const selection = resolveCommitSelection(model.commits.get(), commits.filter(item => item.model === model).map(item => item.commit.id));
		return selection && { newest: selection.newest, ...(selection.oldest !== selection.newest ? { oldest: selection.oldest } : {}) };
	}
}

/** The History view of Branch Changes: the commits of the current branches, whose selection narrows the Changes view. */
export class BranchChangesHistoryViewPane extends ViewPane {

	static readonly ID = BRANCH_CHANGES_HISTORY_VIEW_ID;

	private list!: WorkbenchList<IBranchCommitItem>;
	private messageElement!: HTMLElement;
	private allChangesElement!: HTMLElement;
	private allChangesDetails!: HTMLElement;
	private bodySize: { readonly height: number; readonly width: number } | undefined;
	/** The commits of the list, and the commits of the models they were made of. */
	private shownCommits: readonly IBranchCommitItem[] = [];
	private shownCommitLists: readonly (readonly ISCMHistoryItem[])[] = [];
	private isSyncingSelection = false;
	private shownRepositories = false;

	constructor(
		private readonly options: IViewletViewOptions,
		@IKeybindingService keybindingService: IKeybindingService,
		@IContextMenuService contextMenuService: IContextMenuService,
		@IConfigurationService configurationService: IConfigurationService,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IViewDescriptorService viewDescriptorService: IViewDescriptorService,
		@IInstantiationService instantiationService: IInstantiationService,
		@IOpenerService openerService: IOpenerService,
		@IThemeService themeService: IThemeService,
		@IHoverService hoverService: IHoverService,
		@IBranchChangesService private readonly branchChangesService: IBranchChangesService,
		@IEditorService private readonly editorService: IEditorService,
		@IClipboardService private readonly clipboardService: IClipboardService,
	) {
		super(options, keybindingService, contextMenuService, configurationService, contextKeyService, viewDescriptorService, instantiationService, openerService, themeService, hoverService);
	}

	override createActionViewItem(action: IAction, options?: IDropdownMenuActionViewItemOptions): IActionViewItem | undefined {
		if (action.id === BranchChangesCommandId.PickRepository) {
			return this.instantiationService.createInstance(BranchChangesRepositoryActionViewItem, action, options);
		}
		return super.createActionViewItem(action, options);
	}

	protected override renderBody(container: HTMLElement): void {
		super.renderBody(container);

		container.classList.add('vsade-branch-changes-history');

		// The first row stands for the whole branch: selected while no commit is, a click goes back to it
		this.allChangesElement = append(container, $('.vsade-branch-changes-all.vsade-branch-changes-commit.hidden'));
		this.allChangesElement.tabIndex = 0;
		this.allChangesElement.setAttribute('role', 'button');
		append(this.allChangesElement, $('.subject')).textContent = localize('branchChanges.history.allChanges', "All Branch Changes");
		this.allChangesDetails = append(this.allChangesElement, $('.details'));
		this._register(addDisposableListener(this.allChangesElement, EventType.CLICK, () => this.showAllChanges()));
		this._register(addDisposableListener(this.allChangesElement, EventType.DBLCLICK, () => this.openChanges()));
		this._register(addDisposableListener(this.allChangesElement, EventType.KEY_DOWN, e => {
			const event = new StandardKeyboardEvent(e);
			if (event.keyCode === KeyCode.Enter || event.keyCode === KeyCode.Space) {
				event.preventDefault();
				this.showAllChanges();
			} else if (event.keyCode === KeyCode.DownArrow) {
				event.preventDefault();
				this.list.domFocus();
			}
		}));

		const listContainer = append(container, $('.vsade-branch-changes-history-list'));
		this.messageElement = append(container, $('.vsade-branch-changes-history-message.hidden'));
		this.messageElement.textContent = localize('branchChanges.history.empty', "No commits on this branch yet.");

		const getRepositoryName = (model: BranchChangesModel) => this.branchChangesService.showsRepositories.get() ? this.branchChangesService.getRepositoryName(model, undefined) : undefined;
		this.list = this._register(this.instantiationService.createInstance(
			WorkbenchList<IBranchCommitItem>,
			'BranchChangesHistory',
			listContainer,
			new CommitDelegate(),
			[this.instantiationService.createInstance(CommitRenderer, getRepositoryName)],
			{
				multipleSelectionSupport: true,
				// Opening is explicit: Enter and double click, never a single click
				openOnSingleClick: false,
				horizontalScrolling: false,
				identityProvider: { getId: ({ commit, model }: IBranchCommitItem) => `${model.root.toString()}:${commit.id}` },
				accessibilityProvider: new CommitAccessibilityProvider(),
				keyboardNavigationLabelProvider: new CommitKeyboardNavigationLabelProvider(),
				dnd: new CommitDragAndDrop(),
				overrideStyles: this.getLocationBasedColors().listOverrideStyles,
			}
		));

		this._register(this.list.onDidChangeSelection(() => this.onDidChangeListSelection()));
		this._register(this.list.onDidOpen(e => {
			if (e.browserEvent?.type === EventType.DBLCLICK) {
				this.openChanges();
			}
		}));
		// Enter opens the changes of the whole selection, where the list's own Enter would select the focused commit only
		this._register(this.list.onKeyDown(e => {
			const event = new StandardKeyboardEvent(e);
			if (event.keyCode === KeyCode.Enter && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
				event.preventDefault();
				event.stopPropagation();
				this.openChanges();
			}
		}));
		this._register(this.list.onContextMenu(e => this.onContextMenu(e.element, e.index, e.anchor)));

		this.registerModelListeners();
	}

	private registerModelListeners(): void {
		const isBodyVisible = observableFromEvent(this, this.onDidChangeBodyVisibility, () => this.isBodyVisible());

		// The models read git only while the body is visible
		this._register(autorun(reader => {
			if (isBodyVisible.read(reader)) {
				for (const model of this.branchChangesService.shownModels.read(reader)) {
					reader.store.add(model.acquire());
				}
			}
		}));

		this._register(autorun(reader => {
			if (this.branchChangesService.shownModels.read(reader).some(model => model.isLoading.read(reader))) {
				const progress = this.getProgressIndicator().show(true, PROGRESS_DELAY);
				reader.store.add(toDisposable(() => progress.done()));
			}
		}));

		this._register(autorun(reader => {
			const models = this.branchChangesService.shownModels.read(reader);
			const commitLists = models.map(model => model.commits.read(reader));
			const selectionModel = this.branchChangesService.selectionModel.read(reader);
			const selection = selectionModel?.selection.read(reader);
			const state = this.branchChangesService.state.read(reader);
			// The repository names on the rows show with the repository rows of the Changes view
			const showsRepositories = this.branchChangesService.showsRepositories.read(reader);
			const commitCount = commitLists.reduce((count, commits) => count + commits.length, 0);
			const base = models.length === 1 ? models[0].base.read(reader) : undefined;

			this.updateTitleDescription(base?.name);
			this.allChangesElement.classList.toggle('selected', !selection);
			const hideAllChanges = state !== BranchChangesState.Ready;
			if (this.allChangesElement.classList.contains('hidden') !== hideAllChanges) {
				this.allChangesElement.classList.toggle('hidden', hideAllChanges);
				this.layoutList();
			}
			this.allChangesDetails.textContent = models.length > 1
				? localize('branchChanges.history.allChangesDetailsRepositories', "{0} commits and uncommitted changes in {1} repositories", commitCount, models.length)
				: base
					? localize('branchChanges.history.allChangesDetails', "{0} commits and uncommitted changes since {1}", commitCount, base.name)
					: '';
			this.updateTitle(commitCount ? localize('branchChanges.history.titleWithCount', "History ({0})", commitCount) : this.options.title);
			this.messageElement.classList.toggle('hidden', !(state === BranchChangesState.Ready && commitCount === 0));

			this.runSyncingSelection(() => {
				const showsRepositoriesChanged = showsRepositories !== this.shownRepositories;
				this.shownRepositories = showsRepositories;
				if (showsRepositoriesChanged || commitLists.length !== this.shownCommitLists.length || commitLists.some((commits, index) => commits !== this.shownCommitLists[index])) {
					this.shownCommitLists = commitLists;
					this.shownCommits = mergeBranchCommits(
						commitLists.map((commits, index) => commits.map(commit => ({ commit, model: models[index] }))),
						item => item.commit.timestamp,
					);
					this.list.splice(0, this.list.length, this.shownCommits);
				}
				this.setListSelection(selectionModel, selection?.ids ?? []);
			});
		}));
	}

	/** Makes the list select exactly the commits `ids` of `model`, without telling the models. */
	private setListSelection(model: BranchChangesModel | undefined, ids: readonly string[]): void {
		const selected = new Set(ids);
		const indices: number[] = [];
		this.shownCommits.forEach((item, index) => {
			if (item.model === model && selected.has(item.commit.id)) {
				indices.push(index);
			}
		});

		const current = this.list.getSelection();
		if (current.length !== indices.length || current.some((index, i) => index !== indices[i])) {
			this.list.setSelection(indices);
		}
	}

	private runSyncingSelection(run: () => void): void {
		const wasSyncing = this.isSyncingSelection;
		this.isSyncingSelection = true;
		try {
			run();
		} finally {
			this.isSyncingSelection = wasSyncing;
		}
	}

	private onDidChangeListSelection(): void {
		if (this.isSyncingSelection) {
			return;
		}

		const selected = this.list.getSelectedElements();
		if (!selected.length) {
			this.branchChangesService.clearCommitSelection();
			return;
		}

		// A selection holds the commits of one repository: that of the commit the user acted on. The anchor
		// is that commit for a click and the start of a range for shift+click and shift+arrow, where the focus
		// can be on a commit of another repository.
		const model = [this.list.getAnchorElement(), this.list.getFocusedElements()[0]].find(item => !!item && selected.includes(item))?.model ?? selected[0].model;
		const selection = this.branchChangesService.selectCommits(model, selected.filter(item => item.model === model).map(item => item.commit.id));
		// Commits of the repository between the selected ones are selected too
		this.runSyncingSelection(() => this.setListSelection(model, selection?.ids ?? []));
	}

	private openChanges(): void {
		openBranchChanges(this.editorService).catch(onUnexpectedError);
	}

	private onContextMenu(item: IBranchCommitItem | undefined, index: number | undefined, anchor: HTMLElement | IMouseEvent): void {
		if (!item || index === undefined) {
			return;
		}
		const commit = item.commit;

		// The menu acts on the selection, which the commit replaces when it is not part of it
		if (!this.list.getSelection().includes(index)) {
			this.branchChangesService.selectCommits(item.model, [commit.id]);
		}

		const actions = new DisposableStore();
		this.contextMenuService.showContextMenu({
			getAnchor: () => anchor,
			getActions: (): IAction[] => [
				actions.add(new Action('vsade.branchChanges.history.openChanges', localize('branchChanges.history.openChanges', "Open Changes"), undefined, true, async () => this.openChanges())),
				actions.add(new Action('vsade.branchChanges.copyCommitHash', localize('branchChanges.history.copyHash', "Copy Commit Hash"), undefined, true, () => this.clipboardService.writeText(commit.id))),
			],
			onHide: () => {
				actions.dispose();
				this.list.domFocus();
			},
		});
	}

	protected override layoutBody(height: number, width: number): void {
		super.layoutBody(height, width);
		this.bodySize = { height, width };
		this.layoutList();
	}

	/** Lays the list out in the body, below the All Branch Changes row when it shows. */
	private layoutList(): void {
		if (this.bodySize) {
			const allChangesHeight = this.allChangesElement.classList.contains('hidden') ? 0 : ROW_HEIGHT;
			this.list.layout(this.bodySize.height - allChangesHeight, this.bodySize.width);
		}
	}

	/** Shows the changes of the whole branch, as no commit is selected. */
	private showAllChanges(): void {
		this.branchChangesService.clearCommitSelection();
	}

	override focus(): void {
		super.focus();
		this.list?.domFocus();
	}
}
