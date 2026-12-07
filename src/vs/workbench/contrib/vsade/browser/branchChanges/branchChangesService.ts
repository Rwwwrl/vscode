/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { arrayEqualsC, structuralEquals } from '../../../../../base/common/equals.js';
import { Disposable, DisposableMap } from '../../../../../base/common/lifecycle.js';
import { derived, derivedOpts, IObservable, IReader, ISettableObservable, ITransaction, observableFromEvent, observableValue, transaction, waitForState } from '../../../../../base/common/observable.js';
import { isEqual } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { createDecorator, IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { observableConfigValue, bindContextKey } from '../../../../../platform/observable/common/platformObservableUtils.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../../platform/storage/common/storage.js';
import { ISCMRepository, ISCMService, ISCMViewService, ViewMode } from '../../../scm/common/scm.js';
import { BranchChangesContextKeys, BranchChangesSettingId, BranchChangesStorageKey, BranchChangesTarget, combineBranchChangesStates, IBranchChange, IBranchCommitSelection, parseBranchChangesTarget, resolveBranchChangesRepository, serializeBranchChangesTarget, withoutRepositoryRoots } from '../../common/branchChanges/branchChanges.js';
import { isVsadeSCMViewService } from '../../common/scmRepositories/scmRepositories.js';
import { BranchChangesGit } from './branchChangesGit.js';
import { BranchChangesModel } from './branchChangesModel.js';

export const IBranchChangesService = createDecorator<IBranchChangesService>('vsadeBranchChangesService');

/** The changes of one repository the Changes view shows. */
export interface IBranchChangesSection {
	readonly model: BranchChangesModel;
	/** The changes of the model, without the folders of other repositories (submodules). */
	readonly changes: readonly IBranchChange[];
}

/** The models of the Branch Changes view, one per git repository, and the view's state. */
export interface IBranchChangesService {
	readonly _serviceBrand: undefined;

	/** The git repositories the view can show, in the order of Source Control (`vsade.scm.repositories.order`). */
	readonly repositories: IObservable<readonly ISCMRepository[]>;

	/** What the view shows, remembered per workspace. Setting it clears the commit selection. */
	readonly target: IObservable<BranchChangesTarget>;
	setTarget(target: BranchChangesTarget): void;

	/**
	 * The models of the repositories the view shows: every git repository for the `all` target;
	 * otherwise the picked one, or, when none is picked (or it is not open), the active git
	 * repository of Source Control, or the first one.
	 */
	readonly shownModels: IObservable<readonly BranchChangesModel[]>;

	/** Whether the view shows several repositories, each under a row of its own. */
	readonly showsRepositories: IObservable<boolean>;

	/** The shown model whose commits are selected; at most one model has a commit selection. */
	readonly selectionModel: IObservable<BranchChangesModel | undefined>;

	/** The models whose changes the Changes view shows: the one with selected commits, else every shown model. */
	readonly visibleModels: IObservable<readonly BranchChangesModel[]>;

	/** The changes of the {@link visibleModels}, in their order. */
	readonly sections: IObservable<readonly IBranchChangesSection[]>;

	/** The state of the view, from those of the {@link shownModels}: `ready` when one of them is, `none` without any. */
	readonly state: IObservable<string>;

	/** Shows the changes of the range of commits of `model` that spans `ids`, and clears the selection of every other model. */
	selectCommits(model: BranchChangesModel, ids: readonly string[]): IBranchCommitSelection | undefined;
	/** Shows the changes of the whole branch of every shown repository again. */
	clearCommitSelection(): void;

	/** Reads the branches and changes of the shown repositories again. */
	refresh(): void;

	/** The name of the repository of `model`, as Source Control shows it. */
	getRepositoryName(model: BranchChangesModel, reader: IReader | undefined): string;

	/** The model of the git repository at `root`, waiting for the repository to open. */
	waitForModel(root: URI): Promise<BranchChangesModel>;

	/** Whether the Changes view shows a list or a tree. */
	readonly viewMode: IObservable<ViewMode>;
	setViewMode(mode: ViewMode): void;

	/** Compares the current branch of `model` with `base`, or with the detected base when undefined. */
	setBaseOverride(model: BranchChangesModel, base: string | undefined): void;
}

type BaseOverrides = Readonly<Record<string, Readonly<Record<string, string>>>>;

function isGitRepository(repository: ISCMRepository): boolean {
	return repository.provider.providerId === 'git' && !!repository.provider.rootUri;
}

const modelsEqual = arrayEqualsC<BranchChangesModel>();

export class BranchChangesService extends Disposable implements IBranchChangesService {
	declare readonly _serviceBrand: undefined;

	readonly repositories: IObservable<readonly ISCMRepository[]>;

	private readonly _target: ISettableObservable<BranchChangesTarget>;
	readonly target: IObservable<BranchChangesTarget>;

	readonly shownModels: IObservable<readonly BranchChangesModel[]>;
	readonly showsRepositories: IObservable<boolean>;
	readonly selectionModel: IObservable<BranchChangesModel | undefined>;
	readonly visibleModels: IObservable<readonly BranchChangesModel[]>;
	readonly sections: IObservable<readonly IBranchChangesSection[]>;
	readonly state: IObservable<string>;

	private readonly _viewMode: ISettableObservable<ViewMode>;
	readonly viewMode: IObservable<ViewMode>;

	private readonly _baseOverrides: ISettableObservable<BaseOverrides>;
	private readonly _baseSetting: IObservable<string>;
	private readonly _git: BranchChangesGit;
	private readonly _models = this._register(new DisposableMap<string, BranchChangesModel>());

	constructor(
		@ISCMService private readonly scmService: ISCMService,
		@ISCMViewService private readonly scmViewService: ISCMViewService,
		@IStorageService private readonly storageService: IStorageService,
		@IConfigurationService configurationService: IConfigurationService,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
	) {
		super();

		this._git = instantiationService.createInstance(BranchChangesGit);
		this._baseSetting = observableConfigValue<string>(BranchChangesSettingId.Base, '', configurationService);
		this._baseOverrides = observableValue<BaseOverrides>(this, this.readBaseOverrides());

		const defaultViewMode = configurationService.getValue<string>('scm.defaultViewMode') === ViewMode.Tree ? ViewMode.Tree : ViewMode.List;
		const storedViewMode = storageService.get(BranchChangesStorageKey.ViewMode, StorageScope.WORKSPACE);
		this._viewMode = observableValue<ViewMode>(this, storedViewMode === ViewMode.Tree || storedViewMode === ViewMode.List ? storedViewMode : defaultViewMode);
		this.viewMode = this._viewMode;
		this._register(bindContextKey(BranchChangesContextKeys.ViewMode, contextKeyService, reader => this._viewMode.read(reader)));

		// Already filtered and ordered by `vsade.scm.repositories.order`
		this.repositories = observableFromEvent(this, scmViewService.onDidChangeRepositories, () => scmViewService.repositories.filter(isGitRepository));

		this._target = observableValue<BranchChangesTarget>(this, parseBranchChangesTarget(storageService.get(BranchChangesStorageKey.Repository, StorageScope.WORKSPACE)));
		this.target = this._target;

		this._register(scmService.onDidRemoveRepository(repository => this._models.deleteAndDispose(repository.id)));

		this.shownModels = derivedOpts<readonly BranchChangesModel[]>({ owner: this, equalsFn: modelsEqual }, reader => {
			// The repositories of the SCM view service wrap those of the SCM service
			const toModel = (id: string) => {
				const repository = scmService.getRepository(id);
				return repository && isGitRepository(repository) ? this.getModel(repository) : undefined;
			};
			const repositories = this.repositories.read(reader);
			const target = this._target.read(reader);
			if (target.kind === 'all') {
				return repositories.map(repository => toModel(repository.id)).filter(model => !!model);
			}

			const candidates = repositories.map(repository => ({ id: repository.id, root: repository.provider.rootUri!.toString() }));
			// A picked repository that is not open (yet) leaves the view on the active repository until it opens
			const picked = target.kind === 'repository' ? target.root : undefined;
			const active = scmViewService.activeRepository.read(reader)?.repository;
			const candidate = resolveBranchChangesRepository(candidates, picked, active?.id);
			const model = candidate && toModel(candidate.id);
			return model ? [model] : [];
		});

		this.showsRepositories = derived(this, reader => this._target.read(reader).kind === 'all' && this.shownModels.read(reader).length > 1);

		this.selectionModel = derived(this, reader => this.shownModels.read(reader).find(model => !!model.selection.read(reader)));

		this.visibleModels = derivedOpts<readonly BranchChangesModel[]>({ owner: this, equalsFn: modelsEqual }, reader => {
			const selectionModel = this.selectionModel.read(reader);
			return selectionModel ? [selectionModel] : this.shownModels.read(reader);
		});

		this.sections = derived(this, reader => {
			const roots = this.repositories.read(reader).map(repository => repository.provider.rootUri!);
			return this.visibleModels.read(reader).map(model => ({
				model,
				changes: withoutRepositoryRoots(model.changes.read(reader), roots.filter(root => !isEqual(root, model.root))),
			}));
		});

		this.state = derived(this, reader => combineBranchChangesStates(this.shownModels.read(reader).map(model => model.state.read(reader))));

		this._register(bindContextKey(BranchChangesContextKeys.HasCommitSelection, contextKeyService, reader => !!this.selectionModel.read(reader)));
		this._register(bindContextKey(BranchChangesContextKeys.State, contextKeyService, reader => this.state.read(reader)));
		this._register(bindContextKey(BranchChangesContextKeys.RepositoryCount, contextKeyService, reader => this.repositories.read(reader).length));
	}

	async waitForModel(root: URI): Promise<BranchChangesModel> {
		const repositories = observableFromEvent(this, this.scmService.onDidAddRepository, () => [...this.scmService.repositories]);
		const repository = await waitForState(repositories.map(all => all.find(repository => isGitRepository(repository) && isEqual(repository.provider.rootUri, root))));
		return this.getModel(repository);
	}

	setTarget(target: BranchChangesTarget): void {
		if (structuralEquals(target, this._target.get())) {
			return;
		}

		const stored = serializeBranchChangesTarget(target);
		if (stored) {
			this.storageService.store(BranchChangesStorageKey.Repository, stored, StorageScope.WORKSPACE, StorageTarget.MACHINE);
		} else {
			this.storageService.remove(BranchChangesStorageKey.Repository, StorageScope.WORKSPACE);
		}
		transaction(tx => {
			this.clearSelections(undefined, tx);
			this._target.set(target, tx);
		});
	}

	selectCommits(model: BranchChangesModel, ids: readonly string[]): IBranchCommitSelection | undefined {
		let selection: IBranchCommitSelection | undefined;
		transaction(tx => {
			this.clearSelections(model, tx);
			selection = model.selectCommits(ids, tx);
		});
		return selection;
	}

	clearCommitSelection(): void {
		transaction(tx => this.clearSelections(undefined, tx));
	}

	/** Clears the commit selection of every model but `except`, shown or not, so that no other comes back when the view shows it again. */
	private clearSelections(except: BranchChangesModel | undefined, tx: ITransaction): void {
		for (const [, model] of this._models) {
			if (model !== except && model.selection.get()) {
				model.selectCommits([], tx);
			}
		}
	}

	refresh(): void {
		for (const model of this.shownModels.get()) {
			model.refresh();
		}
	}

	getRepositoryName(model: BranchChangesModel, reader: IReader | undefined): string {
		return isVsadeSCMViewService(this.scmViewService) ? this.scmViewService.getVsadeRepositoryName(model.repository, reader) : model.repository.provider.name;
	}

	setViewMode(mode: ViewMode): void {
		this._viewMode.set(mode, undefined);
		this.storageService.store(BranchChangesStorageKey.ViewMode, mode, StorageScope.WORKSPACE, StorageTarget.MACHINE);
	}

	setBaseOverride(model: BranchChangesModel, base: string | undefined): void {
		const head = model.head.get();
		if (!head) {
			return;
		}

		const root = model.root.toString();
		const overrides = this.readBaseOverrides();
		const forRoot = { ...overrides[root] };
		if (base) {
			forRoot[head.id] = base;
		} else {
			delete forRoot[head.id];
		}
		const updated = { ...overrides, [root]: forRoot };
		if (Object.keys(forRoot).length === 0) {
			delete updated[root];
		}

		this.storageService.store(BranchChangesStorageKey.BaseOverrides, JSON.stringify(updated), StorageScope.WORKSPACE, StorageTarget.MACHINE);
		this._baseOverrides.set(updated, undefined);
	}

	private getModel(repository: ISCMRepository): BranchChangesModel {
		let model = this._models.get(repository.id);
		if (!model) {
			const root = repository.provider.rootUri!.toString();
			const baseOverride = derived(this, reader => {
				const head = repository.provider.historyProvider.read(reader)?.historyItemRef.read(reader);
				return head ? this._baseOverrides.read(reader)[root]?.[head.id] : undefined;
			});
			model = this.instantiationService.createInstance(BranchChangesModel, repository, baseOverride, this._baseSetting, this._git);
			this._models.set(repository.id, model);
		}
		return model;
	}

	private readBaseOverrides(): BaseOverrides {
		try {
			const value = JSON.parse(this.storageService.get(BranchChangesStorageKey.BaseOverrides, StorageScope.WORKSPACE, '{}'));
			return value && typeof value === 'object' ? value : {};
		} catch {
			return {};
		}
	}
}
