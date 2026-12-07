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
import { Codicon } from '../../../../../base/common/codicons.js';
import { structuralEquals } from '../../../../../base/common/equals.js';
import { DisposableStore, toDisposable } from '../../../../../base/common/lifecycle.js';
import { Schemas } from '../../../../../base/common/network.js';
import { autorun, IReader, observableFromEvent } from '../../../../../base/common/observable.js';
import { IResourceNode, ResourceTree } from '../../../../../base/common/resourceTree.js';
import { basename, dirname } from '../../../../../base/common/resources.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { URI } from '../../../../../base/common/uri.js';
import { localize } from '../../../../../nls.js';
import { CountBadge } from '../../../../../base/browser/ui/countBadge/countBadge.js';
import { ICommandService } from '../../../../../platform/commands/common/commands.js';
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
import { defaultCountBadgeStyles } from '../../../../../platform/theme/browser/defaultStyles.js';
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
import { openBranchChange, openRepositoryBranchChanges } from './branchChangesOpen.js';
import { BranchChangesRepositoryActionViewItem } from './branchChangesRepositoryPicker.js';
import { IBranchChangesService } from './branchChangesService.js';

/** A changed file of the branch of one of the shown repositories. */
interface IBranchChangeItem {
	readonly change: IBranchChange;
	readonly model: BranchChangesModel;
}

/** A folder of the changed files of one repository in the tree view; its context is the repository's model. */
type BranchChangesFolder = IResourceNode<IBranchChangeItem, BranchChangesModel>;

/** The row of a repository when the view shows several, with its changes below it. */
class RepositoryElement {
	constructor(
		readonly model: BranchChangesModel,
		/** The repository has no changes to show below its row, as it has no base. */
		readonly empty: boolean,
	) { }
}

/** A repository, a changed file, or a folder of the changed files in the tree view. */
type BranchChangesTreeElement = RepositoryElement | IBranchChangeItem | BranchChangesFolder;

function isFolder(element: BranchChangesTreeElement): element is BranchChangesFolder {
	return ResourceTree.isResourceNode(element);
}

function isFile(element: BranchChangesTreeElement): element is IBranchChangeItem {
	return !isFolder(element) && !(element instanceof RepositoryElement);
}

/** The model of the repository `element` belongs to. */
function getElementModel(element: BranchChangesTreeElement): BranchChangesModel {
	return isFolder(element) ? element.context : element.model;
}

/** How the folders of the tree view open: on their own, or as the file filter decides. */
interface IFolderState {
	/** The folders the file filter opens, `undefined` while it filters nothing. */
	readonly expanded: ReadonlySet<BranchChangesFolder> | undefined;
	/** Set the folders to the state of the filter, instead of keeping the state the user gave them. */
	readonly reset: boolean;
}

/** The shown changes of one repository: those the file filter lets through. */
interface IShownSection {
	readonly model: BranchChangesModel;
	readonly items: readonly IBranchChangeItem[];
	/** The repository has no base: its row shows, without changes, so that Choose Base is at hand. */
	readonly noBase: boolean;
}

/** What a render of the tree knows of the rows that a kept node of the tree no longer tells. */
interface IRenderedTree {
	/** The files under each folder (by identity), at any depth; a folder the tree keeps holds the files it had when it was added. */
	readonly folderFiles: Map<string, IBranchChangeItem[]>;
	/** The shown files of each repository, by root. */
	readonly repositoryFiles: Map<string, readonly IBranchChangeItem[]>;
	/** The folders the file filter opens, by identity; `undefined` while it filters nothing. */
	readonly expandedFolders: Set<string> | undefined;
}

const identityProvider = new class implements IIdentityProvider<BranchChangesTreeElement> {
	getId(element: BranchChangesTreeElement): string {
		if (element instanceof RepositoryElement) {
			// A repository that gets changes is a new row, as a kept row does not become collapsible
			return `repository:${element.model.root.toString()}${element.empty ? ':empty' : ''}`;
		}
		if (isFolder(element)) {
			return `folder:${element.context.root.toString()}:${element.uri.toString()}`;
		}
		// A file whose status changes is a new row, since a row that keeps its identity is not rendered again
		return `file:${element.model.root.toString()}:${element.change.status}:${element.change.uri.toString()}:${element.change.originalUri?.toString() ?? ''}`;
	}
};

/** The elements of the changes of one repository: flat in the list view, nested folders in the tree view. */
function toChangeElements(section: IShownSection, viewMode: ViewMode, rendered: IRenderedTree, getFolderState: (tree: ResourceTree<IBranchChangeItem, BranchChangesModel>) => IFolderState): ICompressedTreeElement<BranchChangesTreeElement>[] {
	rendered.repositoryFiles.set(section.model.root.toString(), section.items);
	if (viewMode === ViewMode.List) {
		return section.items.map(item => ({ element: item, incompressible: true }));
	}

	const tree = new ResourceTree<IBranchChangeItem, BranchChangesModel>(section.model, section.model.root);
	for (const item of section.items) {
		tree.add(item.change.uri, item);
	}
	return toFolderChildren(tree.root, getFolderState(tree), rendered);
}

function getCollapseState(folder: BranchChangesFolder, state: IFolderState): ObjectTreeElementCollapseState {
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

function toFolderChildren(folder: BranchChangesFolder, state: IFolderState, rendered: IRenderedTree): ICompressedTreeElement<BranchChangesTreeElement>[] {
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

		rendered.folderFiles.set(identityProvider.getId(child), [...getFolderFiles(child)]);
		if (state.expanded?.has(child)) {
			rendered.expandedFolders?.add(identityProvider.getId(child));
		}
		return {
			element: child,
			children: toFolderChildren(child, state, rendered),
			collapsed: getCollapseState(child, state),
			incompressible: !child.parent?.parent,
		};
	});
}

/** The files of a folder of the tree view, at any depth. */
function* getFolderFiles(folder: BranchChangesFolder): Iterable<IBranchChangeItem> {
	for (const child of folder.children) {
		if (child.element) {
			yield child.element;
		} else {
			yield* getFolderFiles(child);
		}
	}
}

class BranchChangesDelegate implements IListVirtualDelegate<BranchChangesTreeElement> {

	getHeight(): number {
		return 22;
	}

	getTemplateId(element: BranchChangesTreeElement): string {
		return element instanceof RepositoryElement ? RepositoryRenderer.TEMPLATE_ID : BranchChangesRenderer.TEMPLATE_ID;
	}
}

class BranchChangesKeyboardNavigationLabelProvider implements ICompressibleKeyboardNavigationLabelProvider<BranchChangesTreeElement> {

	constructor(
		private readonly viewMode: () => ViewMode,
		private readonly getRepositoryName: (model: BranchChangesModel) => string,
		@ILabelService private readonly labelService: ILabelService,
	) { }

	getKeyboardNavigationLabel(element: BranchChangesTreeElement): { toString(): string } | { toString(): string }[] {
		if (element instanceof RepositoryElement) {
			return this.getRepositoryName(element.model);
		}
		if (isFolder(element)) {
			return element.name;
		}

		// In the list view, match the file name first and then the path
		return this.viewMode() === ViewMode.List
			? [basename(element.change.uri), this.labelService.getUriLabel(element.change.uri, { relative: true })]
			: basename(element.change.uri);
	}

	getCompressedNodeKeyboardNavigationLabel(elements: BranchChangesTreeElement[]): { toString(): string | undefined } | undefined {
		return elements.map(element => isFolder(element) ? element.name : this.getKeyboardNavigationLabel(element).toString()).join('/');
	}
}

/** Where the uncommitted changes of the files of the shown changes stand, and whether they are those of the whole branch. */
interface IWorkingTreeStateProvider {
	/** The state of a file, or of the files in a folder or repository; undefined without uncommitted changes. */
	getState(element: BranchChangesTreeElement): BranchChangeWorkingTreeState | undefined;
	/** Whether the changes `element` is part of are those of the whole branch, where a file without uncommitted changes is dimmed. */
	isWholeBranch(element: BranchChangesTreeElement): boolean;
}

/** What the row of a repository shows. */
interface IRepositoryRowProvider {
	getName(model: BranchChangesModel): string;
	/** The branch and its base, or the selected commits. */
	getDescription(element: RepositoryElement): string | undefined;
	/** How many changed files the repository shows. */
	getCount(model: BranchChangesModel): number;
}

function describeWorkingTreeState(state: BranchChangeWorkingTreeState | undefined): string | undefined {
	switch (state) {
		case BranchChangeWorkingTreeState.Staged: return localize('branchChanges.state.staged', "All Uncommitted Changes Staged");
		case BranchChangeWorkingTreeState.PartiallyStaged: return localize('branchChanges.state.partiallyStaged', "Partially Staged");
		case BranchChangeWorkingTreeState.Unstaged: return localize('branchChanges.state.unstaged', "Unstaged Changes");
		default: return undefined;
	}
}

class BranchChangesAccessibilityProvider implements IListAccessibilityProvider<BranchChangesTreeElement> {

	constructor(
		private readonly states: IWorkingTreeStateProvider,
		private readonly repositories: IRepositoryRowProvider,
		@ILabelService private readonly labelService: ILabelService,
		@IDecorationsService private readonly decorationsService: IDecorationsService,
	) { }

	getWidgetAriaLabel(): string {
		return localize('branchChanges.changes.ariaLabel', "Branch Changes");
	}

	getAriaLabel(element: BranchChangesTreeElement): string {
		if (element instanceof RepositoryElement) {
			return [this.repositories.getName(element.model), this.repositories.getDescription(element)].filter(part => !!part).join(', ');
		}
		if (isFolder(element)) {
			return this.labelService.getUriLabel(element.uri, { relative: true, noPrefix: true }) || element.name;
		}

		const change = element.change;
		const result = [basename(change.uri)];
		const status = this.decorationsService.getDecoration(toBranchChangeLabelResource(change), false)?.tooltip;
		if (status) {
			result.push(status);
		}
		const state = describeWorkingTreeState(this.states.getState(element));
		if (state) {
			result.push(state);
		}
		const path = this.labelService.getUriLabel(dirname(change.uri), { relative: true, noPrefix: true });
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
		template.element.classList.toggle('committed', !state && this.states.isWholeBranch(element));
	}

	renderElement(node: ITreeNode<BranchChangesTreeElement, void>, index: number, template: IBranchChangeTemplate): void {
		const element = node.element;
		const hidePath = this.viewMode() === ViewMode.Tree;
		this.renderState(element, template);

		if (isFolder(element)) {
			template.label.setFile(element.uri, { fileKind: FileKind.FOLDER, hidePath, fileDecorations: { colors: false, badges: true } });
			return;
		}

		if (element instanceof RepositoryElement) {
			return;
		}
		const change = element.change;
		const path = this.labelService.getUriLabel(change.uri, { relative: true });
		const title = change.originalUri
			? localize('branchChanges.renamedFrom', "{0} (renamed from {1})", path, this.labelService.getUriLabel(change.originalUri, { relative: true }))
			: path;
		template.label.setFile(toBranchChangeLabelResource(change), { fileKind: FileKind.FILE, hidePath, title, fileDecorations: { colors: false, badges: true } });
	}

	renderCompressedElements(node: ITreeNode<ICompressedTreeNode<BranchChangesTreeElement>, void>, index: number, template: IBranchChangeTemplate): void {
		const folders = node.element.elements as BranchChangesFolder[];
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

interface IRepositoryTemplate {
	readonly name: HTMLElement;
	readonly description: HTMLElement;
	readonly count: CountBadge;
	readonly countElement: HTMLElement;
	/** The dot that tells where the uncommitted changes of the repository's shown files stand. */
	readonly state: HTMLElement;
	stateDescription: string | undefined;
	readonly disposables: DisposableStore;
}

/** The row of a repository: its name, branch and base (or selected commits), how many files changed and their uncommitted changes. */
class RepositoryRenderer implements ICompressibleTreeRenderer<BranchChangesTreeElement, void, IRepositoryTemplate> {

	static readonly TEMPLATE_ID = 'vsade.branchChanges.repository';
	readonly templateId = RepositoryRenderer.TEMPLATE_ID;

	constructor(
		private readonly repositories: IRepositoryRowProvider,
		private readonly states: IWorkingTreeStateProvider,
		@IHoverService private readonly hoverService: IHoverService,
	) { }

	renderTemplate(container: HTMLElement): IRepositoryTemplate {
		const element = append(container, $('.vsade-branch-changes-repository'));
		append(element, $(`span.icon${ThemeIcon.asCSSSelector(Codicon.repo)}`));
		const name = append(element, $('span.name'));
		const description = append(element, $('span.description'));
		const countElement = append(element, $('.count'));
		const state = append(element, $('.vsade-branch-changes-state'));
		const disposables = new DisposableStore();
		const count = disposables.add(new CountBadge(countElement, {}, defaultCountBadgeStyles));
		const template: IRepositoryTemplate = { name, description, count, countElement, state, stateDescription: undefined, disposables };
		disposables.add(this.hoverService.setupDelayedHover(state, () => ({ content: template.stateDescription ?? '' })));
		return template;
	}

	renderElement(node: ITreeNode<BranchChangesTreeElement, void>, index: number, template: IRepositoryTemplate): void {
		this.renderRepository(node.element, template);
	}

	renderCompressedElements(node: ITreeNode<ICompressedTreeNode<BranchChangesTreeElement>, void>, index: number, template: IRepositoryTemplate): void {
		// Repository rows are incompressible
		const elements = node.element.elements;
		this.renderRepository(elements[elements.length - 1], template);
	}

	private renderRepository(element: BranchChangesTreeElement, template: IRepositoryTemplate): void {
		if (!(element instanceof RepositoryElement)) {
			return;
		}

		template.name.textContent = this.repositories.getName(element.model);
		template.description.textContent = this.repositories.getDescription(element) ?? '';
		template.count.setCount(this.repositories.getCount(element.model));
		template.countElement.classList.toggle('hidden', element.empty);

		const state = this.states.getState(element);
		template.state.classList.toggle('staged', state === BranchChangeWorkingTreeState.Staged);
		template.state.classList.toggle('unstaged', state === BranchChangeWorkingTreeState.Unstaged || state === BranchChangeWorkingTreeState.PartiallyStaged);
		template.stateDescription = describeWorkingTreeState(state);
	}

	disposeTemplate(template: IRepositoryTemplate): void {
		template.disposables.dispose();
	}
}

/**
 * Makes the rows draggable as those of the Source Control view are, for example into the Agent Dock: a file
 * goes on the drag as the document that shows its changes, a folder as a folder.
 */
class BranchChangesDragAndDrop implements ITreeDragAndDrop<BranchChangesTreeElement> {

	constructor(private readonly instantiationService: IInstantiationService) { }

	getDragURI(element: BranchChangesTreeElement): string | null {
		if (element instanceof RepositoryElement) {
			return null;
		}
		return (isFolder(element) ? element.uri : element.change.uri).toString();
	}

	getDragLabel(elements: BranchChangesTreeElement[]): string | undefined {
		const element = elements[0];
		if (elements.length !== 1 || element instanceof RepositoryElement) {
			return String(elements.length);
		}
		return basename(isFolder(element) ? element.uri : element.change.uri);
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
		const result: IResourceStat[] = [];
		const seen = new Set<string>();
		for (const element of elements) {
			if (element instanceof RepositoryElement) {
				continue;
			}
			const scope = isFolder(element) ? undefined : element.model.changesScope.get();
			const stat: IResourceStat = isFolder(element)
				? { resource: element.uri, isDirectory: true }
				: { resource: scope ? getBranchChangeDragResource(element.change, scope, element.model.root) : element.change.uri };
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

/** The view state of the tree before commits were selected, to go back to when they no longer are. */
interface ITreeSnapshot {
	/** The identities of the collapsed rows. */
	readonly collapsed: ReadonlySet<string>;
	readonly scrollTop: number;
}

/** The Changes view of Branch Changes: the files changed on the current branches, or in the selected commits. */
export class BranchChangesChangesViewPane extends ViewPane {

	static readonly ID = BRANCH_CHANGES_CHANGES_VIEW_ID;

	private readonly baseTitle: string;

	private filterWidget!: FileFilterWidget;
	private viewElement!: HTMLElement;
	private treeContainer!: HTMLElement;
	private messageElement!: HTMLElement;
	private tree!: WorkbenchCompressibleObjectTree<BranchChangesTreeElement>;
	private lastLayout: { height: number; width: number } | undefined;

	private viewMode = ViewMode.List;
	private showWelcome = false;

	/** What the last render knows of its rows. */
	private rendered: IRenderedTree = { folderFiles: new Map(), repositoryFiles: new Map(), expandedFolders: undefined };
	/** The query the folders were last set to; a new one sets them again. */
	private foldedQuery: IFileFilterQuery | undefined;
	/** The model whose selected commits the tree shows. */
	private renderedSelection: BranchChangesModel | undefined;
	private selectionSnapshot: ITreeSnapshot | undefined;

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
		@ICommandService private readonly commandService: ICommandService,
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

		// The welcome content explains why no repository can be shown
		this._register(autorun(reader => {
			const state = this.branchChangesService.state.read(reader);
			const showWelcome = state === BranchChangesState.NoBase || state === BranchChangesState.NoHistory;
			if (showWelcome !== this.showWelcome) {
				this.showWelcome = showWelcome;
				this._onDidChangeViewWelcomeState.fire();
			}
		}));

		// The models read git only while a view that shows them is visible
		const bodyVisible = observableFromEvent(this, this.onDidChangeBodyVisibility, () => this.isBodyVisible());
		this._register(autorun(reader => {
			if (bodyVisible.read(reader)) {
				for (const model of this.branchChangesService.shownModels.read(reader)) {
					reader.store.add(model.acquire());
				}
			}
		}));

		this._register(autorun(reader => {
			if (bodyVisible.read(reader)) {
				this.renderChanges(reader);
			}
		}));

		// Rows keep their identity when only the state of their uncommitted changes, the scope or the branch changes
		let renderedStates = false;
		this._register(autorun(reader => {
			for (const model of this.branchChangesService.visibleModels.read(reader)) {
				model.workingTreeStates.read(reader);
				model.changesScope.read(reader);
				model.head.read(reader);
				model.base.read(reader);
			}
			if (renderedStates) {
				this.rerenderRows();
			}
			renderedStates = true;
		}));

		this._register(autorun(reader => {
			const sections = this.branchChangesService.sections.read(reader);
			const count = sections.reduce((total, section) => total + section.changes.length, 0);
			this.updateTitle(count ? localize('branchChanges.changesTitle', "Changes ({0})", count) : this.baseTitle);
			this.updateTitleDescription(this.describeShownChanges(reader));
		}));

		this._register(autorun(reader => {
			if (this.branchChangesService.visibleModels.read(reader).some(model => model.isLoading.read(reader))) {
				const progress = this.getProgressIndicator().show(true, 100);
				reader.store.add(toDisposable(() => progress.done()));
			}
		}));

		this._register(this.themeService.onDidFileIconThemeChange(() => this.updateIndentStyles()));
		this.updateIndentStyles();
	}

	private createTree(container: HTMLElement): void {
		const labels = this._register(this.instantiationService.createInstance(ResourceLabels, { onDidChangeVisibility: this.onDidChangeBodyVisibility }));
		const compressionEnabled = observableConfigValue('scm.compactFolders', true, this.configurationService);
		const states: IWorkingTreeStateProvider = {
			getState: element => {
				const combine = (files: readonly IBranchChangeItem[] | undefined) => combineWorkingTreeStates(Iterable.map(files ?? [], file => file.model.workingTreeStates.get().get(file.change.uri)));
				if (element instanceof RepositoryElement) {
					return combine(this.rendered.repositoryFiles.get(element.model.root.toString()));
				}
				if (isFolder(element)) {
					return combine(this.rendered.folderFiles.get(identityProvider.getId(element)));
				}
				return element.model.workingTreeStates.get().get(element.change.uri);
			},
			isWholeBranch: element => !(element instanceof RepositoryElement) && getElementModel(element).changesScope.get()?.kind === 'all',
		};
		const repositories: IRepositoryRowProvider = {
			getName: model => this.branchChangesService.getRepositoryName(model, undefined),
			getDescription: element => this.describeRepository(element),
			getCount: model => this.rendered.repositoryFiles.get(model.root.toString())?.length ?? 0,
		};

		this.tree = this._register(this.instantiationService.createInstance(
			WorkbenchCompressibleObjectTree<BranchChangesTreeElement>,
			'BranchChangesChangesTree',
			container,
			new BranchChangesDelegate(),
			[
				this.instantiationService.createInstance(BranchChangesRenderer, () => this.viewMode, labels, states),
				this.instantiationService.createInstance(RepositoryRenderer, repositories, states),
			],
			{
				horizontalScrolling: false,
				setRowLineHeight: false,
				transformOptimization: false,
				dnd: new BranchChangesDragAndDrop(this.instantiationService),
				identityProvider,
				keyboardNavigationLabelProvider: this.instantiationService.createInstance(BranchChangesKeyboardNavigationLabelProvider, () => this.viewMode, repositories.getName),
				overrideStyles: this.getLocationBasedColors().listOverrideStyles,
				compressionEnabled: compressionEnabled.get(),
				accessibilityProvider: this.instantiationService.createInstance(BranchChangesAccessibilityProvider, states, repositories),
				expandOnlyOnTwistieClick: element => isFile(element) || this.configurationService.getValue<string>('workbench.tree.expandMode') === 'doubleClick',
			}
		));

		this._register(this.tree.onDidOpen(e => this.open(e)));
		this._register(this.tree.onContextMenu(e => this.onContextMenu(e)));
		this._register(autorun(reader => this.tree.updateOptions({ compressionEnabled: compressionEnabled.read(reader) })));
	}

	/** Shows the changes of the visible repositories, once each of them has read the changes of what it shows. */
	private renderChanges(reader: IReader): void {
		const models = this.branchChangesService.visibleModels.read(reader);
		// Changes are read after a new selection, starting once the selection is set: render once they are read, so that
		// going into and out of a selection is one update of the tree each
		if (models.some(model => {
			const scope = model.scope.read(reader);
			return !!scope && !structuralEquals(scope, model.changesScope.read(reader));
		})) {
			return;
		}

		const sections = this.branchChangesService.sections.read(reader);
		const query = this.filterWidget.query.read(reader);
		const viewMode = this.branchChangesService.viewMode.read(reader);
		const showRepositories = this.branchChangesService.showsRepositories.read(reader);
		const selection = this.branchChangesService.selectionModel.read(reader);
		const viewModeChanged = viewMode !== this.viewMode;
		this.viewMode = viewMode;

		const reset = query !== this.foldedQuery;
		this.foldedQuery = query;

		const shownSections = sections.map((section): IShownSection => ({
			model: section.model,
			items: this.filterChanges(section.model, section.changes, query).map(change => ({ change, model: section.model })),
			noBase: section.model.state.read(reader) === BranchChangesState.NoBase,
		}));

		const rendered: IRenderedTree = { folderFiles: new Map(), repositoryFiles: new Map(), expandedFolders: query ? new Set() : undefined };
		const getFolderState = (model: BranchChangesModel) => (tree: ResourceTree<IBranchChangeItem, BranchChangesModel>): IFolderState => ({
			expanded: query && getFileFilterExpandedFolders(query, [tree.root], {
				getChildFolders: folder => Iterable.filter(folder.children, child => !child.element),
				getPath: folder => getFileFilterPath(folder.uri, this.workspaceContextService.getWorkspaceFolder(folder.uri)?.uri, model.root),
			}),
			reset,
		});

		let elements: ICompressedTreeElement<BranchChangesTreeElement>[];
		if (showRepositories) {
			elements = [];
			for (const section of shownSections) {
				if (section.items.length) {
					elements.push({
						element: new RepositoryElement(section.model, false),
						children: toChangeElements(section, viewMode, rendered, getFolderState(section.model)),
						collapsed: reset ? ObjectTreeElementCollapseState.Expanded : ObjectTreeElementCollapseState.PreserveOrExpanded,
						incompressible: true,
					});
				} else if (section.noBase && !query) {
					rendered.repositoryFiles.set(section.model.root.toString(), []);
					elements.push({ element: new RepositoryElement(section.model, true), incompressible: true });
				}
			}
		} else {
			elements = shownSections.flatMap(section => toChangeElements(section, viewMode, rendered, getFolderState(section.model)));
		}

		// Going into a selection of commits, the tree remembers its state to go back to
		if (selection && !this.renderedSelection) {
			this.selectionSnapshot = this.captureTreeState();
		}
		const snapshot = !selection && this.renderedSelection ? this.selectionSnapshot : undefined;
		if (!selection) {
			this.selectionSnapshot = undefined;
		}
		this.renderedSelection = selection;

		this.rendered = rendered;
		// Rows that keep their identity keep their state, the rest is rendered again
		this.tree.setChildren(null, elements, { diffIdentityProvider: identityProvider });

		// The tree keeps the folding of the rows it keeps: set it to the remembered state, or to that of a new query
		if (snapshot) {
			this.setCollapsed(id => snapshot.collapsed.has(id));
			this.tree.scrollTop = snapshot.scrollTop;
		} else if (reset) {
			this.setCollapsed((id, element) => isFolder(element) && !!rendered.expandedFolders && !rendered.expandedFolders.has(id));
		}

		// The rows the tree keeps tell their counts, dots and paths of this render
		this.rerenderRows();
		if (viewModeChanged) {
			this.updateIndentStyles();
		}

		const isReady = models.some(model => model.state.read(reader) === BranchChangesState.Ready) && !models.some(model => model.isLoading.read(reader));
		const message = !isReady || elements.length ? ''
			: sections.every(section => section.changes.length === 0) ? localize('branchChanges.noChanges', "No changes")
				: localize('branchChanges.noMatchingChanges', "No matching changes");
		this.messageElement.textContent = message;
		this.messageElement.classList.toggle('hidden', !message);
	}

	/** The identities of the collapsed rows and the scroll position. */
	private captureTreeState(): ITreeSnapshot {
		const collapsed = new Set<string>();
		this.visitNodes(node => {
			if (node.collapsible && node.collapsed) {
				collapsed.add(identityProvider.getId(node.element));
			}
		});
		return { collapsed, scrollTop: this.tree.scrollTop };
	}

	/** Collapses the rows `isCollapsed` tells to, and expands the others. */
	private setCollapsed(isCollapsed: (id: string, element: BranchChangesTreeElement) => boolean): void {
		const nodes: ITreeNode<BranchChangesTreeElement, void>[] = [];
		this.visitNodes(node => nodes.push(node));
		for (const node of nodes) {
			if (!node.collapsible) {
				continue;
			}
			const collapsed = isCollapsed(identityProvider.getId(node.element), node.element);
			if (collapsed !== node.collapsed) {
				if (collapsed) {
					this.tree.collapse(node.element);
				} else {
					this.tree.expand(node.element);
				}
			}
		}
	}

	/** Visits every row of the tree, collapsed or not; a row of compressed folders is that of its last folder. */
	private visitNodes(visit: (node: ITreeNode<BranchChangesTreeElement, void>) => void): void {
		const walk = (node: ITreeNode<BranchChangesTreeElement | null, void>) => {
			for (const child of node.children) {
				if (child.element) {
					visit(child as ITreeNode<BranchChangesTreeElement, void>);
				}
				walk(child);
			}
		};
		walk(this.tree.getNode());
	}

	/**
	 * Renders every row again, which `rerender()` without an element does only for lists with
	 * dynamic row heights.
	 */
	private rerenderRows(): void {
		this.visitNodes(node => this.tree.rerender(node.element));
	}

	/** The changes whose path, or path before a rename, matches the file filter. */
	private filterChanges(model: BranchChangesModel, changes: readonly IBranchChange[], query: IFileFilterQuery | undefined): readonly IBranchChange[] {
		if (!query) {
			return changes;
		}

		const matches = (uri: URI) => matchesFileFilter(query, getFileFilterPath(uri, this.workspaceContextService.getWorkspaceFolder(uri)?.uri, model.root));
		return changes.filter(change => matches(change.uri) || (!!change.originalUri && matches(change.originalUri)));
	}

	/** The description of the title: the selected commits, the base of the one shown repository, or how many are shown. */
	private describeShownChanges(reader: IReader): string | undefined {
		const selection = this.branchChangesService.selectionModel.read(reader);
		if (selection) {
			return this.describeScope(selection.changesScope.read(reader), undefined);
		}
		const models = this.branchChangesService.shownModels.read(reader);
		if (models.length === 1) {
			return this.describeScope(models[0].changesScope.read(reader), models[0].base.read(reader)?.name);
		}
		return models.length > 1 ? localize('branchChanges.changesDescription.repositories', "{0} repositories", models.length) : undefined;
	}

	/** The description of the row of a repository: its branch and base, or its selected commits. */
	private describeRepository(element: RepositoryElement): string | undefined {
		const model = element.model;
		if (element.empty) {
			return localize('branchChanges.repository.noBase', "No base");
		}
		const scope = model.changesScope.get();
		if (scope?.kind === 'commits') {
			return this.describeScope(scope, undefined);
		}
		const head = model.head.get()?.name;
		const base = model.base.get()?.name;
		return head && base ? localize('branchChanges.repository.branch', "{0} \u00b7 vs {1}", head, base) : base && this.describeScope(scope, base);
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
		if (!element || !isFile(element)) {
			return;
		}

		await openBranchChange(this.editorService, element.model, element.change, { ...e.editorOptions, sideBySide: e.sideBySide });
	}

	private onContextMenu(e: ITreeContextMenuEvent<BranchChangesTreeElement | null>): void {
		const element = e.element;
		if (!element || isFolder(element)) {
			return;
		}

		const actions: IAction[] = [];
		if (element instanceof RepositoryElement) {
			const model = element.model;
			if (!element.empty) {
				actions.push(toAction({
					id: 'vsade.branchChanges.openRepositoryChanges',
					label: localize('branchChanges.openChange', "Open Changes"),
					run: () => openRepositoryBranchChanges(this.editorService, model),
				}));
			}
			actions.push(toAction({
				id: 'vsade.branchChanges.pickRepositoryBase',
				label: localize('branchChanges.pickRepositoryBase', "Choose Base..."),
				run: () => this.commandService.executeCommand(BranchChangesCommandId.PickBase, model.root),
			}));
		} else {
			const { change, model } = element;
			actions.push(toAction({
				id: 'vsade.branchChanges.openChange',
				label: localize('branchChanges.openChange', "Open Changes"),
				run: () => openBranchChange(this.editorService, model, change),
			}));
			if (hasModifiedSide(change)) {
				actions.push(toAction({
					id: 'vsade.branchChanges.openFile',
					label: localize('branchChanges.openFile', "Open File"),
					run: () => this.editorService.openEditor({ resource: change.uri }),
				}));
			}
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
