/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/branchChangesChanges.css';
import { IDragAndDropData } from '../../../../../base/browser/dnd.js';
import { IActionViewItem } from '../../../../../base/browser/ui/actionbar/actionbar.js';
import { IDropdownMenuActionViewItemOptions } from '../../../../../base/browser/ui/dropdown/dropdownActionViewItem.js';
import { $, append } from '../../../../../base/browser/dom.js';
import { IIdentityProvider, IListVirtualDelegate } from '../../../../../base/browser/ui/list/list.js';
import { IListAccessibilityProvider } from '../../../../../base/browser/ui/list/listWidget.js';
import { ElementsDragAndDropData, ListViewTargetSector } from '../../../../../base/browser/ui/list/listView.js';
import { ICompressedTreeElement, ICompressedTreeNode } from '../../../../../base/browser/ui/tree/compressedObjectTreeModel.js';
import { ICompressibleKeyboardNavigationLabelProvider, ICompressibleTreeRenderer } from '../../../../../base/browser/ui/tree/objectTree.js';
import { ITreeContextMenuEvent, ITreeDragAndDrop, ITreeDragOverReaction, ITreeNode, ObjectTreeElementCollapseState } from '../../../../../base/browser/ui/tree/tree.js';
import { IAction, toAction } from '../../../../../base/common/actions.js';
import { compareFileNames } from '../../../../../base/common/comparers.js';
import { Iterable } from '../../../../../base/common/iterator.js';
import { DisposableStore, toDisposable } from '../../../../../base/common/lifecycle.js';
import { Schemas } from '../../../../../base/common/network.js';
import { autorun, derived, observableFromEvent } from '../../../../../base/common/observable.js';
import { IResourceNode, ResourceTree } from '../../../../../base/common/resourceTree.js';
import { basename, dirname } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { localize } from '../../../../../nls.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { IContextMenuService } from '../../../../../platform/contextview/browser/contextView.js';
import { CodeDataTransfers, IResourceStat } from '../../../../../platform/dnd/browser/dnd.js';
import { FileKind } from '../../../../../platform/files/common/files.js';
import { IHoverService } from '../../../../../platform/hover/browser/hover.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { IKeybindingService } from '../../../../../platform/keybinding/common/keybinding.js';
import { ILabelService } from '../../../../../platform/label/common/label.js';
import { IOpenEvent, WorkbenchCompressibleObjectTree } from '../../../../../platform/list/browser/listService.js';
import { observableConfigValue } from '../../../../../platform/observable/common/platformObservableUtils.js';
import { IOpenerService } from '../../../../../platform/opener/common/opener.js';
import { IFileIconTheme, IThemeService } from '../../../../../platform/theme/common/themeService.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { IResourceLabel, ResourceLabels } from '../../../../browser/labels.js';
import { fillEditorsDragData } from '../../../../browser/dnd.js';
import { ViewPane } from '../../../../browser/parts/views/viewPane.js';
import { IViewletViewOptions } from '../../../../browser/parts/views/viewsViewlet.js';
import { IViewDescriptorService } from '../../../../common/views.js';
import { IDecorationsService } from '../../../../services/decorations/common/decorations.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { ViewMode } from '../../../scm/common/scm.js';
import { getFileFilterExpandedFolders, getFileFilterPath, IFileFilterQuery, matchesFileFilter } from '../../common/fileFilter/fileFilter.js';
import { FileFilterWidget } from '../fileFilter/fileFilterWidget.js';
import { BRANCH_CHANGES_CHANGES_VIEW_ID, BranchChangesCommandId, BranchChangesScope, BranchChangeWorkingTreeState, combineWorkingTreeStates, describeBranchChangesScope, getBranchChangeDragResource, hasModifiedSide, IBranchChange } from '../../common/branchChanges/branchChanges.js';
import { toBranchChangeLabelResource } from './branchChangesDecorations.js';
import { BranchChangesModel, BranchChangesState } from './branchChangesModel.js';
import { openBranchChange } from './branchChangesOpen.js';
import { BranchChangesRepositoryActionViewItem } from './branchChangesRepositoryPicker.js';
import { IBranchChangesService } from './branchChangesService.js';

/** A changed file, or a folder of the changed files in the tree view. */
type BranchChangesTreeElement = IBranchChange | IResourceNode<IBranchChange, void>;

function isFolder(element: BranchChangesTreeElement): element is IResourceNode<IBranchChange, void> {
	return ResourceTree.isResourceNode(element);
}

/** How the folders of the tree view open: on their own, or as the file filter decides. */
interface IFolderState {
	/** The folders the file filter opens, `undefined` while it filters nothing. */
	readonly expanded: ReadonlySet<IResourceNode<IBranchChange, void>> | undefined;
	/** Set the folders to the state of the filter, instead of keeping the state the user gave them. */
	readonly reset: boolean;
}

/** The elements of the changes: flat in the list view, nested folders in the tree view. */
function toTreeElements(changes: readonly IBranchChange[], viewMode: ViewMode, root: URI, getFolderState: (tree: ResourceTree<IBranchChange, void>) => IFolderState): ICompressedTreeElement<BranchChangesTreeElement>[] {
	if (viewMode === ViewMode.List) {
		return changes.map(change => ({ element: change, incompressible: true }));
	}

	const tree = new ResourceTree<IBranchChange, void>(undefined, root);
	for (const change of changes) {
		tree.add(change.uri, change);
	}
	return toFolderChildren(tree.root, getFolderState(tree));
}

function getCollapseState(folder: IResourceNode<IBranchChange, void>, state: IFolderState): ObjectTreeElementCollapseState {
	if (!state.expanded) {
		// New folders are expanded, known ones keep their state
		return state.reset ? ObjectTreeElementCollapseState.Expanded : ObjectTreeElementCollapseState.PreserveOrExpanded;
	}
	const expanded = state.expanded.has(folder);
	if (state.reset) {
		return expanded ? ObjectTreeElementCollapseState.Expanded : ObjectTreeElementCollapseState.Collapsed;
	}
	return expanded ? ObjectTreeElementCollapseState.PreserveOrExpanded : ObjectTreeElementCollapseState.PreserveOrCollapsed;
}

function toFolderChildren(folder: IResourceNode<IBranchChange, void>, state: IFolderState): ICompressedTreeElement<BranchChangesTreeElement>[] {
	// Folders first, like the tree view of Source Control
	const children = [...folder.children].sort((a, b) => {
		const aIsFolder = a.element === undefined;
		const bIsFolder = b.element === undefined;
		return aIsFolder !== bIsFolder ? (aIsFolder ? -1 : 1) : compareFileNames(a.name, b.name);
	});

	return children.map((child): ICompressedTreeElement<BranchChangesTreeElement> => {
		if (child.element) {
			return { element: child.element, incompressible: true };
		}

		return {
			element: child,
			children: toFolderChildren(child, state),
			collapsed: getCollapseState(child, state),
			incompressible: !child.parent?.parent,
		};
	});
}

class BranchChangesDelegate implements IListVirtualDelegate<BranchChangesTreeElement> {

	getHeight(): number {
		return 22;
	}

	getTemplateId(): string {
		return BranchChangesRenderer.TEMPLATE_ID;
	}
}

class BranchChangesIdentityProvider implements IIdentityProvider<BranchChangesTreeElement> {

	getId(element: BranchChangesTreeElement): string {
		// A file whose status changes is a new row, since a row that keeps its identity is not rendered again
		return isFolder(element)
			? `folder:${element.uri.toString()}`
			: `file:${element.status}:${element.uri.toString()}:${element.originalUri?.toString() ?? ''}`;
	}
}

class BranchChangesKeyboardNavigationLabelProvider implements ICompressibleKeyboardNavigationLabelProvider<BranchChangesTreeElement> {

	constructor(
		private readonly viewMode: () => ViewMode,
		@ILabelService private readonly labelService: ILabelService,
	) { }

	getKeyboardNavigationLabel(element: BranchChangesTreeElement): { toString(): string } | { toString(): string }[] {
		if (isFolder(element)) {
			return element.name;
		}

		// In the list view, match the file name first and then the path
		return this.viewMode() === ViewMode.List
			? [basename(element.uri), this.labelService.getUriLabel(element.uri, { relative: true })]
			: basename(element.uri);
	}

	getCompressedNodeKeyboardNavigationLabel(elements: BranchChangesTreeElement[]): { toString(): string | undefined } | undefined {
		return elements.map(element => isFolder(element) ? element.name : basename(element.uri)).join('/');
	}
}

/** Where the uncommitted changes of the files of the shown changes stand, and whether they are those of the whole branch. */
interface IWorkingTreeStateProvider {
	/** The state of a file, or of the files in a folder; undefined without uncommitted changes. */
	getState(element: BranchChangesTreeElement): BranchChangeWorkingTreeState | undefined;
	/** Whether the shown changes are those of the whole branch, where a file without uncommitted changes is dimmed. */
	isWholeBranch(): boolean;
}

function describeWorkingTreeState(state: BranchChangeWorkingTreeState | undefined): string | undefined {
	switch (state) {
		case BranchChangeWorkingTreeState.Staged: return localize('branchChanges.state.staged', "All Uncommitted Changes Staged");
		case BranchChangeWorkingTreeState.PartiallyStaged: return localize('branchChanges.state.partiallyStaged', "Partially Staged");
		case BranchChangeWorkingTreeState.Unstaged: return localize('branchChanges.state.unstaged', "Unstaged Changes");
		default: return undefined;
	}
}

/** The files of a folder of the tree view, at any depth. */
function* getFolderFiles(folder: IResourceNode<IBranchChange, void>): Iterable<IBranchChange> {
	for (const child of folder.children) {
		if (child.element) {
			yield child.element;
		} else {
			yield* getFolderFiles(child);
		}
	}
}

class BranchChangesAccessibilityProvider implements IListAccessibilityProvider<BranchChangesTreeElement> {

	constructor(
		private readonly states: IWorkingTreeStateProvider,
		@ILabelService private readonly labelService: ILabelService,
		@IDecorationsService private readonly decorationsService: IDecorationsService,
	) { }

	getWidgetAriaLabel(): string {
		return localize('branchChanges.changes.ariaLabel', "Branch Changes");
	}

	getAriaLabel(element: BranchChangesTreeElement): string {
		if (isFolder(element)) {
			return this.labelService.getUriLabel(element.uri, { relative: true, noPrefix: true }) || element.name;
		}

		const result = [basename(element.uri)];
		const status = this.decorationsService.getDecoration(toBranchChangeLabelResource(element), false)?.tooltip;
		if (status) {
			result.push(status);
		}
		const state = describeWorkingTreeState(this.states.getState(element));
		if (state) {
			result.push(state);
		}
		const path = this.labelService.getUriLabel(dirname(element.uri), { relative: true, noPrefix: true });
		if (path) {
			result.push(path);
		}
		return result.join(', ');
	}
}

interface IBranchChangeTemplate {
	readonly element: HTMLElement;
	readonly label: IResourceLabel;
	/** The dot that tells where the uncommitted changes stand. */
	readonly state: HTMLElement;
	stateDescription: string | undefined;
	readonly disposables: DisposableStore;
}

class BranchChangesRenderer implements ICompressibleTreeRenderer<BranchChangesTreeElement, void, IBranchChangeTemplate> {

	static readonly TEMPLATE_ID = 'vsade.branchChanges.change';
	readonly templateId = BranchChangesRenderer.TEMPLATE_ID;

	constructor(
		private readonly viewMode: () => ViewMode,
		private readonly labels: ResourceLabels,
		private readonly states: IWorkingTreeStateProvider,
		@ILabelService private readonly labelService: ILabelService,
		@IHoverService private readonly hoverService: IHoverService,
	) { }

	renderTemplate(container: HTMLElement): IBranchChangeTemplate {
		const element = append(container, $('.resource'));
		const name = append(element, $('.name'));
		const state = append(element, $('.vsade-branch-changes-state'));
		const disposables = new DisposableStore();
		const template: IBranchChangeTemplate = { element, label: this.labels.create(name, { supportHighlights: false }), state, stateDescription: undefined, disposables };
		disposables.add(this.hoverService.setupDelayedHover(state, () => ({ content: template.stateDescription ?? '' })));
		return template;
	}

	/** Shows where the uncommitted changes of `element` stand, and dims it when the whole branch is shown and it has none. */
	private renderState(element: BranchChangesTreeElement, template: IBranchChangeTemplate): void {
		const state = this.states.getState(element);
		template.state.classList.toggle('staged', state === BranchChangeWorkingTreeState.Staged);
		template.state.classList.toggle('unstaged', state === BranchChangeWorkingTreeState.Unstaged || state === BranchChangeWorkingTreeState.PartiallyStaged);
		template.stateDescription = describeWorkingTreeState(state);
		template.element.classList.toggle('committed', !state && this.states.isWholeBranch());
	}

	renderElement(node: ITreeNode<BranchChangesTreeElement, void>, index: number, template: IBranchChangeTemplate): void {
		const element = node.element;
		const hidePath = this.viewMode() === ViewMode.Tree;
		this.renderState(element, template);

		if (isFolder(element)) {
			template.label.setFile(element.uri, { fileKind: FileKind.FOLDER, hidePath, fileDecorations: { colors: false, badges: true } });
			return;
		}

		const path = this.labelService.getUriLabel(element.uri, { relative: true });
		const title = element.originalUri
			? localize('branchChanges.renamedFrom', "{0} (renamed from {1})", path, this.labelService.getUriLabel(element.originalUri, { relative: true }))
			: path;
		template.label.setFile(toBranchChangeLabelResource(element), { fileKind: FileKind.FILE, hidePath, title, fileDecorations: { colors: false, badges: true } });
	}

	renderCompressedElements(node: ITreeNode<ICompressedTreeNode<BranchChangesTreeElement>, void>, index: number, template: IBranchChangeTemplate): void {
		const folders = node.element.elements as IResourceNode<IBranchChange, void>[];
		const folder = folders[folders.length - 1];
		this.renderState(folder, template);
		template.label.setResource({ resource: folder.uri, name: folders.map(element => element.name) }, {
			fileKind: FileKind.FOLDER,
			fileDecorations: { colors: false, badges: true },
			separator: this.labelService.getSeparator(folder.uri.scheme),
		});
	}

	disposeTemplate(template: IBranchChangeTemplate): void {
		template.label.dispose();
		template.disposables.dispose();
	}
}

/**
 * Makes the rows draggable as those of the Source Control view are, for example into the Agent Dock: a file
 * goes on the drag as the document that shows its changes, a folder as a folder.
 */
class BranchChangesDragAndDrop implements ITreeDragAndDrop<BranchChangesTreeElement> {

	constructor(
		private readonly getModel: () => BranchChangesModel | undefined,
		private readonly instantiationService: IInstantiationService,
	) { }

	getDragURI(element: BranchChangesTreeElement): string | null {
		return element.uri.toString();
	}

	getDragLabel(elements: BranchChangesTreeElement[]): string | undefined {
		return elements.length === 1 ? basename(elements[0].uri) : String(elements.length);
	}

	onDragStart(data: IDragAndDropData, originalEvent: DragEvent): void {
		const { context, elements } = data as ElementsDragAndDropData<BranchChangesTreeElement, BranchChangesTreeElement[]>;
		const resources = this.getResources([...context ?? [], ...elements]);
		if (!originalEvent.dataTransfer || !resources.length) {
			return;
		}

		this.instantiationService.invokeFunction(accessor => fillEditorsDragData(accessor, resources, originalEvent));

		const fileResources = resources.filter(({ resource }) => resource.scheme === Schemas.file).map(({ resource }) => resource.fsPath);
		if (fileResources.length) {
			originalEvent.dataTransfer.setData(CodeDataTransfers.FILES, JSON.stringify(fileResources));
		}
	}

	private getResources(elements: readonly BranchChangesTreeElement[]): IResourceStat[] {
		const model = this.getModel();
		const scope = model?.changesScope.get();
		const result: IResourceStat[] = [];
		const seen = new Set<string>();
		for (const element of elements) {
			const stat: IResourceStat = isFolder(element)
				? { resource: element.uri, isDirectory: true }
				: { resource: model && scope ? getBranchChangeDragResource(element, scope, model.root) : element.uri };
			if (!seen.has(stat.resource.toString())) {
				seen.add(stat.resource.toString());
				result.push(stat);
			}
		}
		return result;
	}

	onDragOver(data: IDragAndDropData, targetElement: BranchChangesTreeElement | undefined, targetIndex: number | undefined, targetSector: ListViewTargetSector | undefined, originalEvent: DragEvent): boolean | ITreeDragOverReaction {
		return false;
	}

	drop(): void { }

	dispose(): void { }
}

/** The Changes view of Branch Changes: the files changed on the current branch, or in the selected commits. */
export class BranchChangesChangesViewPane extends ViewPane {

	static readonly ID = BRANCH_CHANGES_CHANGES_VIEW_ID;

	private readonly baseTitle: string;

	private filterWidget!: FileFilterWidget;
	private viewElement!: HTMLElement;
	private treeContainer!: HTMLElement;
	private messageElement!: HTMLElement;
	private tree!: WorkbenchCompressibleObjectTree<BranchChangesTreeElement>;
	private lastLayout: { height: number; width: number } | undefined;

	/** The model whose changes the tree shows. */
	private model: BranchChangesModel | undefined;
	private viewMode = ViewMode.List;
	private showWelcome = false;

	constructor(
		options: IViewletViewOptions,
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
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
	) {
		super(options, keybindingService, contextMenuService, configurationService, contextKeyService, viewDescriptorService, instantiationService, openerService, themeService, hoverService);

		this.baseTitle = options.title;
	}

	override shouldShowWelcome(): boolean {
		return this.showWelcome;
	}

	override createActionViewItem(action: IAction, options?: IDropdownMenuActionViewItemOptions): IActionViewItem | undefined {
		if (action.id === BranchChangesCommandId.PickRepository) {
			return this.instantiationService.createInstance(BranchChangesRepositoryActionViewItem, action, options);
		}
		return super.createActionViewItem(action, options);
	}

	protected override renderBody(container: HTMLElement): void {
		super.renderBody(container);

		this.filterWidget = this._register(this.instantiationService.createInstance(FileFilterWidget, this.id, this.element));
		append(container, this.filterWidget.element);
		this._register(this.filterWidget.onDidChangeHeight(() => this.relayout()));

		this.viewElement = append(container, $('.branch-changes-view'));
		this.treeContainer = append(this.viewElement, $('.branch-changes-tree.file-icon-themable-tree.show-file-icons'));
		this.messageElement = append(this.viewElement, $('.branch-changes-message.hidden'));
		this.createTree(this.treeContainer);

		this._register(this.filterWidget.onDidRequestFocusView(() => {
			if (!this.tree.getFocus().length) {
				this.tree.focusFirst();
			}
			this.tree.domFocus();
		}));

		// The welcome content explains a repository the view cannot show changes of
		this._register(autorun(reader => {
			const state = this.branchChangesService.activeModel.read(reader)?.state.read(reader);
			const showWelcome = state === BranchChangesState.NoBase || state === BranchChangesState.NoHistory;
			if (showWelcome !== this.showWelcome) {
				this.showWelcome = showWelcome;
				this._onDidChangeViewWelcomeState.fire();
			}
		}));

		// A model reads git only while a view that shows it is visible
		const bodyVisible = observableFromEvent(this, this.onDidChangeBodyVisibility, () => this.isBodyVisible());
		this._register(autorun(reader => {
			const model = this.branchChangesService.activeModel.read(reader);
			if (!model) {
				this.model = undefined;
				this.tree.setChildren(null);
				this.messageElement.classList.add('hidden');
				this.updateTitle(this.baseTitle);
				this.updateTitleDescription(undefined);
				return;
			}
			if (!bodyVisible.read(reader)) {
				return;
			}

			this.model = model;
			reader.store.add(model.acquire());
			this.bindModel(model, reader.store);
		}));

		this._register(this.themeService.onDidFileIconThemeChange(() => this.updateIndentStyles()));
		this.updateIndentStyles();
	}

	private createTree(container: HTMLElement): void {
		const labels = this._register(this.instantiationService.createInstance(ResourceLabels, { onDidChangeVisibility: this.onDidChangeBodyVisibility }));
		const compressionEnabled = observableConfigValue('scm.compactFolders', true, this.configurationService);
		const identityProvider = new BranchChangesIdentityProvider();
		const states: IWorkingTreeStateProvider = {
			getState: element => {
				const workingTreeStates = this.model?.workingTreeStates.get();
				if (!workingTreeStates) {
					return undefined;
				}
				return isFolder(element)
					? combineWorkingTreeStates(Iterable.map(getFolderFiles(element), file => workingTreeStates.get(file.uri)))
					: workingTreeStates.get(element.uri);
			},
			isWholeBranch: () => this.model?.changesScope.get()?.kind === 'all',
		};

		this.tree = this._register(this.instantiationService.createInstance(
			WorkbenchCompressibleObjectTree<BranchChangesTreeElement>,
			'BranchChangesChangesTree',
			container,
			new BranchChangesDelegate(),
			[this.instantiationService.createInstance(BranchChangesRenderer, () => this.viewMode, labels, states)],
			{
				horizontalScrolling: false,
				setRowLineHeight: false,
				transformOptimization: false,
				dnd: new BranchChangesDragAndDrop(() => this.model, this.instantiationService),
				identityProvider,
				keyboardNavigationLabelProvider: this.instantiationService.createInstance(BranchChangesKeyboardNavigationLabelProvider, () => this.viewMode),
				overrideStyles: this.getLocationBasedColors().listOverrideStyles,
				compressionEnabled: compressionEnabled.get(),
				accessibilityProvider: this.instantiationService.createInstance(BranchChangesAccessibilityProvider, states),
				expandOnlyOnTwistieClick: element => !isFolder(element) || this.configurationService.getValue<string>('workbench.tree.expandMode') === 'doubleClick',
			}
		));

		this._register(this.tree.onDidOpen(e => this.open(e)));
		this._register(this.tree.onContextMenu(e => this.onContextMenu(e)));
		this._register(autorun(reader => this.tree.updateOptions({ compressionEnabled: compressionEnabled.read(reader) })));
	}

	/** Shows the changes of `model` until `store` is disposed. */
	private bindModel(model: BranchChangesModel, store: DisposableStore): void {
		// The changes the file filter lets through
		const shownChanges = derived(reader => this.filterChanges(model, model.changes.read(reader), this.filterWidget.query.read(reader)));

		// The query the folders were last set to; a new one sets them again
		let foldedQuery: IFileFilterQuery | undefined;
		store.add(autorun(reader => {
			const changes = shownChanges.read(reader);
			const query = this.filterWidget.query.read(reader);
			const viewMode = this.branchChangesService.viewMode.read(reader);
			const viewModeChanged = viewMode !== this.viewMode;
			this.viewMode = viewMode;

			const reset = query !== foldedQuery;
			foldedQuery = query;
			const getFolderState = (tree: ResourceTree<IBranchChange, void>): IFolderState => ({
				expanded: query && getFileFilterExpandedFolders(query, [tree.root], {
					getChildFolders: folder => Iterable.filter(folder.children, child => !child.element),
					getPath: folder => getFileFilterPath(folder.uri, this.workspaceContextService.getWorkspaceFolder(folder.uri)?.uri, model.root),
				}),
				reset,
			});

			// Rows that keep their identity keep their state, the rest is rendered again
			this.tree.setChildren(null, toTreeElements(changes, viewMode, model.root, getFolderState), { diffIdentityProvider: new BranchChangesIdentityProvider() });
			if (viewModeChanged) {
				this.tree.rerender();
				this.updateIndentStyles();
			}
		}));

		// Rows keep their identity when only the state of their uncommitted changes or the scope changes
		let renderedStates = false;
		store.add(autorun(reader => {
			model.workingTreeStates.read(reader);
			model.changesScope.read(reader);
			if (renderedStates) {
				this.rerenderRows();
			}
			renderedStates = true;
		}));

		store.add(autorun(reader => {
			const count = model.changes.read(reader).length;
			this.updateTitle(count ? localize('branchChanges.changesTitle', "Changes ({0})", count) : this.baseTitle);
			this.updateTitleDescription(this.describeScope(model.changesScope.read(reader), model.base.read(reader)?.name));
		}));

		store.add(autorun(reader => {
			const isReady = model.state.read(reader) === BranchChangesState.Ready && !model.isLoading.read(reader);
			const message = !isReady ? '' : model.changes.read(reader).length === 0 ? localize('branchChanges.noChanges', "No changes")
				: shownChanges.read(reader).length === 0 ? localize('branchChanges.noMatchingChanges', "No matching changes") : '';
			this.messageElement.textContent = message;
			this.messageElement.classList.toggle('hidden', !message);
		}));

		store.add(autorun(reader => {
			if (model.isLoading.read(reader)) {
				const progress = this.getProgressIndicator().show(true, 100);
				reader.store.add(toDisposable(() => progress.done()));
			}
		}));
	}

	/**
	 * Renders every row again, which `rerender()` without an element does only for lists with
	 * dynamic row heights.
	 */
	private rerenderRows(): void {
		const visit = (node: ITreeNode<BranchChangesTreeElement | null, void>) => {
			for (const child of node.children) {
				if (child.element) {
					this.tree.rerender(child.element);
				}
				visit(child);
			}
		};
		visit(this.tree.getNode());
	}

	/** The changes whose path, or path before a rename, matches the file filter. */
	private filterChanges(model: BranchChangesModel, changes: readonly IBranchChange[], query: IFileFilterQuery | undefined): readonly IBranchChange[] {
		if (!query) {
			return changes;
		}

		const matches = (uri: URI) => matchesFileFilter(query, getFileFilterPath(uri, this.workspaceContextService.getWorkspaceFolder(uri)?.uri, model.root));
		return changes.filter(change => matches(change.uri) || (!!change.originalUri && matches(change.originalUri)));
	}

	private describeScope(scope: BranchChangesScope | undefined, baseName: string | undefined): string | undefined {
		if (!scope) {
			return undefined;
		}

		const description = describeBranchChangesScope(scope);
		switch (description.kind) {
			case 'all': return baseName ? localize('branchChanges.changesDescription.base', "vs {0}", baseName) : undefined;
			case 'commit': return description.commit;
			case 'range': return description.range;
		}
	}

	private async open(e: IOpenEvent<BranchChangesTreeElement | undefined>): Promise<void> {
		const element = e.element;
		if (!this.model || !element || isFolder(element)) {
			return;
		}

		await openBranchChange(this.editorService, this.model, element, { ...e.editorOptions, sideBySide: e.sideBySide });
	}

	private onContextMenu(e: ITreeContextMenuEvent<BranchChangesTreeElement | null>): void {
		const model = this.model;
		const element = e.element;
		if (!model || !element || isFolder(element)) {
			return;
		}

		const actions = [
			toAction({
				id: 'vsade.branchChanges.openChange',
				label: localize('branchChanges.openChange', "Open Changes"),
				run: () => openBranchChange(this.editorService, model, element),
			}),
		];
		if (hasModifiedSide(element)) {
			actions.push(toAction({
				id: 'vsade.branchChanges.openFile',
				label: localize('branchChanges.openFile', "Open File"),
				run: () => this.editorService.openEditor({ resource: element.uri }),
			}));
		}

		this.contextMenuService.showContextMenu({
			getAnchor: () => e.anchor,
			getActions: () => actions,
		});
	}

	private updateIndentStyles(): void {
		const theme: IFileIconTheme = this.themeService.getFileIconTheme();
		this.treeContainer.classList.toggle('list-view-mode', this.viewMode === ViewMode.List);
		this.treeContainer.classList.toggle('tree-view-mode', this.viewMode === ViewMode.Tree);
		this.treeContainer.classList.toggle('align-icons-and-twisties', (this.viewMode === ViewMode.List && theme.hasFileIcons) || (theme.hasFileIcons && !theme.hasFolderIcons));
		this.treeContainer.classList.toggle('hide-arrows', this.viewMode === ViewMode.Tree && theme.hidesExplorerArrows === true);
	}

	protected override layoutBody(height: number, width: number): void {
		super.layoutBody(height, width);
		this.lastLayout = { height, width };

		this.filterWidget.layout(width);
		const treeHeight = Math.max(0, height - this.filterWidget.height);
		this.viewElement.style.height = `${treeHeight}px`;
		this.treeContainer.style.height = `${treeHeight}px`;
		this.tree.layout(treeHeight, width);
	}

	private relayout(): void {
		if (this.lastLayout) {
			this.layoutBody(this.lastLayout.height, this.lastLayout.width);
		}
	}

	override focus(): void {
		super.focus();

		if (!this.showWelcome && this.isExpanded()) {
			this.tree.domFocus();
		}
	}
}
