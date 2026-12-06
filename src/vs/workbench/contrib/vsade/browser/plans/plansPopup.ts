/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, append, getActiveElement, getWindow, isAncestor, trackFocus } from '../../../../../base/browser/dom.js';
import { ActionBar } from '../../../../../base/browser/ui/actionbar/actionbar.js';
import { IListVirtualDelegate } from '../../../../../base/browser/ui/list/list.js';
import { IListAccessibilityProvider } from '../../../../../base/browser/ui/list/listWidget.js';
import { IAsyncDataSource, ITreeNode, ITreeRenderer, ITreeSorter } from '../../../../../base/browser/ui/tree/tree.js';
import { IAsyncDataTreeViewState } from '../../../../../base/browser/ui/tree/asyncDataTree.js';
import { mainWindow } from '../../../../../base/browser/window.js';
import { toAction } from '../../../../../base/common/actions.js';
import { RunOnceScheduler } from '../../../../../base/common/async.js';
import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { compareFileNames } from '../../../../../base/common/comparers.js';
import { toErrorMessage } from '../../../../../base/common/errorMessage.js';
import { Emitter, Event } from '../../../../../base/common/event.js';
import { FuzzyScore, createMatches } from '../../../../../base/common/filters.js';
import { AnchorAlignment, AnchorPosition, IAnchor } from '../../../../../base/common/layout.js';
import { Disposable, DisposableMap, DisposableStore, toDisposable } from '../../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { URI } from '../../../../../base/common/uri.js';
import { localize } from '../../../../../nls.js';
import { IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { IContextViewService } from '../../../../../platform/contextview/browser/contextView.js';
import { IDialogService } from '../../../../../platform/dialogs/common/dialogs.js';
import { FileKind, IFileService } from '../../../../../platform/files/common/files.js';
import { createDecorator, IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { ServiceCollection } from '../../../../../platform/instantiation/common/serviceCollection.js';
import { WorkbenchAsyncDataTree } from '../../../../../platform/list/browser/listService.js';
import { INotificationService } from '../../../../../platform/notification/common/notification.js';
import { IThemeService, IFileIconTheme } from '../../../../../platform/theme/common/themeService.js';
import { DEFAULT_LABELS_CONTAINER, IResourceLabel, ResourceLabels } from '../../../../browser/labels.js';
import { ACTIVE_GROUP, IEditorService, SIDE_GROUP } from '../../../../services/editor/common/editorService.js';
import { IWorkingCopyFileService } from '../../../../services/workingCopy/common/workingCopyFileService.js';
import { PLANS_STATUS_ENTRY_ID, PlansPopupFocusedContext, PlansSettingId } from '../../common/plans/plans.js';
import { IPlansRoot, PlansRootResolver } from './plansRoots.js';
import './media/plans.css';

export const IPlansPopupService = createDecorator<IPlansPopupService>('vsadePlansPopupService');

/** The popup of the plans status bar entry: a file tree of the configured plan folders, above any part. */
export interface IPlansPopupService {
	readonly _serviceBrand: undefined;

	/** Opens the popup, or closes it when it is open. */
	toggle(): Promise<void>;
	close(): void;
	/** Deletes the focused file or folder of the popup, after a confirmation. */
	deleteFocused(): Promise<void>;
}

const enum PlansElementKind {
	Root,
	File,
}

interface IPlansRootElement {
	readonly kind: PlansElementKind.Root;
	readonly resource: URI;
	readonly label: string;
	readonly description: string | undefined;
}

interface IPlansFileElement {
	readonly kind: PlansElementKind.File;
	readonly resource: URI;
	readonly name: string;
	readonly isDirectory: boolean;
}

type PlansElement = IPlansRootElement | IPlansFileElement;

class PlansTreeInput {
	constructor(readonly roots: readonly IPlansRootElement[]) { }
}

const POPUP_WIDTH = 360;
const ROW_HEIGHT = 22;
const POPUP_PADDING = 4;

class PlansDelegate implements IListVirtualDelegate<PlansElement> {
	getHeight(): number {
		return ROW_HEIGHT;
	}
	getTemplateId(): string {
		return PlansRenderer.TEMPLATE_ID;
	}
}

/** Lists folders, and watches each listed folder while the popup is open so that the tree follows the disk. */
class PlansDataSource extends Disposable implements IAsyncDataSource<PlansTreeInput, PlansElement> {

	private readonly watchers = this._register(new DisposableMap<string>());
	private readonly _onDidChangeFolder = this._register(new Emitter<void>());
	readonly onDidChangeFolder: Event<void> = this._onDidChangeFolder.event;

	constructor(
		@IFileService private readonly fileService: IFileService,
	) {
		super();
	}

	hasChildren(element: PlansTreeInput | PlansElement): boolean {
		if (element instanceof PlansTreeInput) {
			return true;
		}
		return element.kind === PlansElementKind.Root || element.isDirectory;
	}

	async getChildren(element: PlansTreeInput | PlansElement): Promise<PlansElement[]> {
		if (element instanceof PlansTreeInput) {
			return [...element.roots];
		}
		this.watch(element.resource);
		try {
			const stat = await this.fileService.resolve(element.resource);
			return (stat.children ?? []).map(child => ({ kind: PlansElementKind.File, resource: child.resource, name: child.name, isDirectory: child.isDirectory }));
		} catch {
			return [];
		}
	}

	private watch(resource: URI): void {
		const key = resource.toString();
		if (this.watchers.has(key)) {
			return;
		}
		const store = new DisposableStore();
		const watcher = store.add(this.fileService.createWatcher(resource, { recursive: false, excludes: [] }));
		store.add(watcher.onDidChange(() => this._onDidChangeFolder.fire()));
		this.watchers.set(key, store);
	}
}

/** The Explorer's default order: roots as configured, then folders before files, by name. */
class PlansSorter implements ITreeSorter<PlansElement> {
	compare(a: PlansElement, b: PlansElement): number {
		if (a.kind === PlansElementKind.Root || b.kind === PlansElementKind.Root) {
			return 0;
		}
		if (a.isDirectory !== b.isDirectory) {
			return a.isDirectory ? -1 : 1;
		}
		return compareFileNames(a.name, b.name);
	}
}

interface IPlansTemplate {
	readonly label: IResourceLabel;
	readonly actionBar: ActionBar;
}

class PlansRenderer implements ITreeRenderer<PlansElement, FuzzyScore, IPlansTemplate> {

	static readonly TEMPLATE_ID = 'vsadePlansElement';
	readonly templateId = PlansRenderer.TEMPLATE_ID;

	constructor(
		private readonly labels: ResourceLabels,
		private readonly onDelete: (element: IPlansFileElement) => void,
	) { }

	renderTemplate(container: HTMLElement): IPlansTemplate {
		const row = append(container, $('.vsade-plans-row'));
		const label = this.labels.create(row, { supportHighlights: true });
		const actionBar = new ActionBar(append(row, $('.vsade-plans-row-actions')));
		return { label, actionBar };
	}

	renderElement(node: ITreeNode<PlansElement, FuzzyScore>, _index: number, template: IPlansTemplate): void {
		const element = node.element;
		template.actionBar.clear();
		if (element.kind === PlansElementKind.Root) {
			template.label.setResource({ resource: element.resource, name: element.label, description: element.description }, { fileKind: FileKind.FOLDER, matches: createMatches(node.filterData) });
			return;
		}
		template.label.setFile(element.resource, { fileKind: element.isDirectory ? FileKind.FOLDER : FileKind.FILE, hidePath: true, matches: createMatches(node.filterData) });
		template.actionBar.push(toAction({
			id: 'vsade.plans.deleteRow',
			label: localize('vsade.plans.delete', "Delete"),
			class: ThemeIcon.asClassName(Codicon.trash),
			run: () => this.onDelete(element),
		}), { icon: true, label: false });
	}

	disposeTemplate(template: IPlansTemplate): void {
		template.label.dispose();
		template.actionBar.dispose();
	}
}

class PlansAccessibilityProvider implements IListAccessibilityProvider<PlansElement> {
	getWidgetAriaLabel(): string {
		return localize('vsade.plans.ariaLabel', "Plans");
	}
	getAriaLabel(element: PlansElement): string {
		return element.kind === PlansElementKind.Root ? element.label : element.name;
	}
}

/** The content of the open popup. */
class PlansPopupWidget extends Disposable {

	readonly domNode: HTMLElement;
	private readonly tree: WorkbenchAsyncDataTree<PlansTreeInput, PlansElement, FuzzyScore> | undefined;
	private readonly treeContainer: HTMLElement | undefined;

	constructor(
		container: HTMLElement,
		roots: readonly IPlansRoot[],
		viewState: IAsyncDataTreeViewState | undefined,
		private readonly maxHeight: number,
		private readonly onDidLayout: () => void,
		onDelete: (element: IPlansFileElement) => void,
		@IInstantiationService instantiationService: IInstantiationService,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IThemeService themeService: IThemeService,
		@IEditorService editorService: IEditorService,
	) {
		super();

		this.domNode = append(container, $('.vsade-plans-popup'));
		this.domNode.style.width = `${POPUP_WIDTH}px`;
		this._register(toDisposable(() => this.domNode.remove()));

		const scopedContextKeyService = this._register(contextKeyService.createScoped(this.domNode));
		PlansPopupFocusedContext.bindTo(scopedContextKeyService).set(true);

		if (roots.length === 0) {
			this.domNode.tabIndex = 0;
			const empty = append(this.domNode, $('.vsade-plans-empty'));
			empty.textContent = localize('vsade.plans.empty', "No plan folders found. Configure them with the `{0}` setting.", PlansSettingId.Folders);
			return;
		}

		const treeContainer = this.treeContainer = append(this.domNode, $('.vsade-plans-tree.file-icon-themable-tree.show-file-icons'));
		const onFileIconThemeChange = (fileIconTheme: IFileIconTheme) => {
			treeContainer.classList.toggle('align-icons-and-twisties', fileIconTheme.hasFileIcons && !fileIconTheme.hasFolderIcons);
			treeContainer.classList.toggle('hide-arrows', fileIconTheme.hidesExplorerArrows === true);
		};
		this._register(themeService.onDidFileIconThemeChange(onFileIconThemeChange));
		onFileIconThemeChange(themeService.getFileIconTheme());

		const scopedInstantiationService = this._register(instantiationService.createChild(new ServiceCollection([IContextKeyService, scopedContextKeyService])));
		const labels = this._register(scopedInstantiationService.createInstance(ResourceLabels, DEFAULT_LABELS_CONTAINER));
		const dataSource = this._register(scopedInstantiationService.createInstance(PlansDataSource));
		const tree = this.tree = scopedInstantiationService.createInstance(
			WorkbenchAsyncDataTree<PlansTreeInput, PlansElement, FuzzyScore>,
			'VsadePlansPopup',
			treeContainer,
			new PlansDelegate(),
			[new PlansRenderer(labels, onDelete)],
			dataSource,
			{
				multipleSelectionSupport: false,
				sorter: new PlansSorter(),
				identityProvider: { getId: element => element.resource.toString() },
				keyboardNavigationLabelProvider: { getKeyboardNavigationLabel: element => element.kind === PlansElementKind.Root ? element.label : element.name },
				accessibilityProvider: new PlansAccessibilityProvider(),
				collapseByDefault: element => element.kind !== PlansElementKind.Root,
				showNotFoundMessage: false,
			});
		// The tree cannot be disposed while it opens an element, so wait for the current event to finish
		this._register(toDisposable(() => setTimeout(() => tree.dispose(), 0)));

		this._register(tree.onDidOpen(e => {
			const element = e.element;
			if (element?.kind !== PlansElementKind.File || element.isDirectory) {
				return;
			}
			// Never a preview: these files are opened to be read and edited, so each one gets its own tab
			editorService.openEditor({ resource: element.resource, options: { pinned: true, preserveFocus: true, revealIfOpened: true } }, e.sideBySide ? SIDE_GROUP : ACTIVE_GROUP);
		}));
		this._register(tree.onDidChangeContentHeight(() => this.layout()));

		const refresh = this._register(new RunOnceScheduler(() => tree.updateChildren(), 100));
		this._register(dataSource.onDidChangeFolder(() => refresh.schedule()));

		this.layout();
		void this.setInput(tree, roots, viewState);
	}

	private async setInput(tree: WorkbenchAsyncDataTree<PlansTreeInput, PlansElement, FuzzyScore>, roots: readonly IPlansRoot[], viewState: IAsyncDataTreeViewState | undefined): Promise<void> {
		await tree.setInput(new PlansTreeInput(roots.map(root => ({ kind: PlansElementKind.Root, ...root }))), viewState);
		if (!tree.getFocus().length) {
			tree.focusFirst();
		}
		this.layout();
	}

	focus(): void {
		if (this.tree) {
			this.tree.domFocus();
		} else {
			this.domNode.focus();
		}
	}

	getViewState(): IAsyncDataTreeViewState | undefined {
		return this.tree?.getViewState();
	}

	getFocusedFile(): IPlansFileElement | undefined {
		const focused = this.tree?.getFocus()[0];
		return focused?.kind === PlansElementKind.File ? focused : undefined;
	}

	private layout(): void {
		if (!this.tree || !this.treeContainer) {
			return;
		}
		const height = Math.max(ROW_HEIGHT, Math.min(this.maxHeight - 2 * POPUP_PADDING, this.tree.contentHeight));
		this.treeContainer.style.height = `${height}px`;
		this.tree.layout(height, POPUP_WIDTH - 2 * POPUP_PADDING);
		this.onDidLayout();
	}
}

export class PlansPopupService extends Disposable implements IPlansPopupService {

	declare readonly _serviceBrand: undefined;

	private popup: { readonly widget: PlansPopupWidget; readonly close: () => void } | undefined;
	private opening = false;
	/** Set while a confirmation dialog of the popup is up, which takes the focus without closing the popup. */
	private confirming = false;
	/** The expanded folders and the focus of the last popup, restored by the next one. */
	private viewState: IAsyncDataTreeViewState | undefined;

	constructor(
		@IInstantiationService private readonly instantiationService: IInstantiationService,
		@IContextViewService private readonly contextViewService: IContextViewService,
		@IDialogService private readonly dialogService: IDialogService,
		@IWorkingCopyFileService private readonly workingCopyFileService: IWorkingCopyFileService,
		@INotificationService private readonly notificationService: INotificationService,
		@IEditorService private readonly editorService: IEditorService,
	) {
		super();
	}

	async toggle(): Promise<void> {
		if (this.popup) {
			this.close();
			return;
		}
		if (this.opening) {
			return;
		}
		this.opening = true;
		try {
			const roots = await this.instantiationService.createInstance(PlansRootResolver).resolve();
			this.show(roots);
		} finally {
			this.opening = false;
		}
	}

	close(): void {
		this.popup?.close();
	}

	async deleteFocused(): Promise<void> {
		const element = this.popup?.widget.getFocusedFile();
		if (element) {
			await this.delete(element);
		}
	}

	private show(roots: readonly IPlansRoot[]): void {
		const anchorElement = this.findAnchorElement();
		const anchor: HTMLElement | IAnchor = anchorElement ?? { x: 8, y: mainWindow.innerHeight - 22, width: 0, height: 0 };
		const window = anchorElement ? getWindow(anchorElement) : mainWindow;
		const anchorTop = anchorElement ? anchorElement.getBoundingClientRect().top : window.innerHeight - 22;
		const maxHeight = Math.max(4 * ROW_HEIGHT, Math.min(window.innerHeight * 0.6, anchorTop - 16));

		let widget: PlansPopupWidget | undefined;
		const open = this.contextViewService.showContextView({
			getAnchor: () => anchor,
			anchorPosition: AnchorPosition.ABOVE,
			anchorAlignment: AnchorAlignment.LEFT,
			render: container => {
				const store = new DisposableStore();
				widget = store.add(this.instantiationService.createInstance(PlansPopupWidget, container, roots, this.viewState, maxHeight,
					() => this.contextViewService.layout(),
					element => { void this.delete(element); }));
				const popupNode = widget.domNode;
				const focusTracker = store.add(trackFocus(popupNode));
				store.add(focusTracker.onDidBlur(() => {
					// Clicking the status bar entry focuses it first; the click itself then closes the popup
					const active = getActiveElement();
					if (!this.confirming && !isAncestor(active, popupNode) && !(anchorElement && isAncestor(active, anchorElement))) {
						this.close();
					}
				}));
				return store;
			},
			focus: () => widget?.focus(),
			onDOMEvent: (e: UIEvent) => {
				if (e.type !== 'click' || this.confirming || !widget) {
					return;
				}
				const target = e.target as Node | null;
				if (!isAncestor(target, widget.domNode) && !(anchorElement && isAncestor(target, anchorElement))) {
					this.close();
				}
			},
			onHide: () => {
				const hadFocus = !!widget && isAncestor(getActiveElement(), widget.domNode);
				this.viewState = widget?.getViewState() ?? this.viewState;
				this.popup = undefined;
				if (hadFocus) {
					this.editorService.activeEditorPane?.focus();
				}
			},
		});
		if (widget) {
			this.popup = { widget, close: () => open.close() };
		}
	}

	private findAnchorElement(): HTMLElement | undefined {
		// The status bar names each item element after its entry id, but does not expose the element otherwise.
		// eslint-disable-next-line eslint-js/no-restricted-syntax -- see above
		const element = mainWindow.document.getElementById(PLANS_STATUS_ENTRY_ID);
		return element && element.getClientRects().length > 0 ? element : undefined;
	}

	private async delete(element: IPlansFileElement): Promise<void> {
		this.confirming = true;
		try {
			const { confirmed } = await this.dialogService.confirm({
				message: element.isDirectory
					? localize('vsade.plans.deleteFolderConfirm', "Are you sure you want to delete '{0}' and its contents?", element.name)
					: localize('vsade.plans.deleteFileConfirm', "Are you sure you want to delete '{0}'?", element.name),
				detail: localize('vsade.plans.deleteDetail', "You can restore it from the Trash."),
				primaryButton: localize({ key: 'vsade.plans.deleteButton', comment: ['&& denotes a mnemonic'] }, "&&Move to Trash"),
			});
			if (confirmed) {
				await this.workingCopyFileService.delete([{ resource: element.resource, useTrash: true, recursive: true }], CancellationToken.None);
			}
		} catch (error) {
			this.notificationService.error(localize('vsade.plans.deleteFailed', "Could not delete '{0}': {1}", element.name, toErrorMessage(error)));
		} finally {
			this.confirming = false;
			this.popup?.widget.focus();
		}
	}
}
