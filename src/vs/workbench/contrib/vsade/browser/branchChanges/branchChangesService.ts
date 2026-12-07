/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable, DisposableMap } from '../../../../../base/common/lifecycle.js';
import { derived, IObservable, ISettableObservable, observableFromEvent, observableValue, waitForState } from '../../../../../base/common/observable.js';
import { isEqual } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { createDecorator, IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { observableConfigValue, bindContextKey } from '../../../../../platform/observable/common/platformObservableUtils.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../../platform/storage/common/storage.js';
import { ISCMRepository, ISCMService, ISCMViewService, ViewMode } from '../../../scm/common/scm.js';
import { BranchChangesContextKeys, BranchChangesSettingId, BranchChangesStorageKey, resolveBranchChangesRepository } from '../../common/branchChanges/branchChanges.js';
import { isVsadeSCMViewService } from '../../common/scmRepositories/scmRepositories.js';
import { BranchChangesGit } from './branchChangesGit.js';
import { BranchChangesModel } from './branchChangesModel.js';

export const IBranchChangesService = createDecorator<IBranchChangesService>('vsadeBranchChangesService');

/** The models of the Branch Changes view, one per git repository, and the view's state. */
export interface IBranchChangesService {
	readonly _serviceBrand: undefined;

	/**
	 * The model of the git repository the view shows: the picked one, or, when none is picked (or it is not
	 * open), the active git repository of Source Control, or the first one.
	 */
	readonly activeModel: IObservable<BranchChangesModel | undefined>;

	/** The name of the repository of {@link activeModel}, as Source Control shows it. */
	readonly activeRepositoryName: IObservable<string | undefined>;

	/** The git repositories the view can show, in the order of Source Control (`vsade.scm.repositories.order`). */
	readonly repositories: IObservable<readonly ISCMRepository[]>;

	/** The root of the picked repository, remembered per workspace; undefined to follow Source Control. */
	readonly pickedRepositoryRoot: IObservable<URI | undefined>;
	setPickedRepository(repository: ISCMRepository | undefined): void;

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

export class BranchChangesService extends Disposable implements IBranchChangesService {
	declare readonly _serviceBrand: undefined;

	readonly activeModel: IObservable<BranchChangesModel | undefined>;
	readonly activeRepositoryName: IObservable<string | undefined>;
	readonly repositories: IObservable<readonly ISCMRepository[]>;

	private readonly _pickedRepositoryRoot: ISettableObservable<URI | undefined>;
	readonly pickedRepositoryRoot: IObservable<URI | undefined>;

	private readonly _viewMode: ISettableObservable<ViewMode>;
	readonly viewMode: IObservable<ViewMode>;

	private readonly _baseOverrides: ISettableObservable<BaseOverrides>;
	private readonly _baseSetting: IObservable<string>;
	private readonly _git: BranchChangesGit;
	private readonly _models = this._register(new DisposableMap<string, BranchChangesModel>());

	constructor(
		@ISCMService private readonly scmService: ISCMService,
		@ISCMViewService scmViewService: ISCMViewService,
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

		const storedRoot = storageService.get(BranchChangesStorageKey.Repository, StorageScope.WORKSPACE);
		this._pickedRepositoryRoot = observableValue<URI | undefined>(this, storedRoot ? URI.parse(storedRoot) : undefined);
		this.pickedRepositoryRoot = this._pickedRepositoryRoot;

		this._register(scmService.onDidRemoveRepository(repository => this._models.deleteAndDispose(repository.id)));

		const activeRepository = derived(this, reader => {
			const candidates = this.repositories.read(reader).map(repository => ({ id: repository.id, root: repository.provider.rootUri!.toString(), repository }));
			// A picked repository that is not open (yet) leaves the view on the active repository until it opens
			const picked = this._pickedRepositoryRoot.read(reader)?.toString();
			const active = scmViewService.activeRepository.read(reader)?.repository;
			const candidate = resolveBranchChangesRepository(candidates, picked, active?.id);
			// The repositories of the SCM view service wrap those of the SCM service
			const repository = candidate && scmService.getRepository(candidate.id);
			return repository && isGitRepository(repository) ? repository : undefined;
		});
		this.activeModel = derived(this, reader => {
			const repository = activeRepository.read(reader);
			return repository ? this.getModel(repository) : undefined;
		});
		this.activeRepositoryName = derived(this, reader => {
			const repository = activeRepository.read(reader);
			if (!repository) {
				return undefined;
			}
			return isVsadeSCMViewService(scmViewService) ? scmViewService.getVsadeRepositoryName(repository, reader) : repository.provider.name;
		});

		this._register(bindContextKey(BranchChangesContextKeys.HasCommitSelection, contextKeyService, reader => !!this.activeModel.read(reader)?.selection.read(reader)));
		this._register(bindContextKey(BranchChangesContextKeys.State, contextKeyService, reader => this.activeModel.read(reader)?.state.read(reader) ?? 'none'));
		this._register(bindContextKey(BranchChangesContextKeys.RepositoryCount, contextKeyService, reader => this.repositories.read(reader).length));
	}

	async waitForModel(root: URI): Promise<BranchChangesModel> {
		const repositories = observableFromEvent(this, this.scmService.onDidAddRepository, () => [...this.scmService.repositories]);
		const repository = await waitForState(repositories.map(all => all.find(repository => isGitRepository(repository) && isEqual(repository.provider.rootUri, root))));
		return this.getModel(repository);
	}

	setPickedRepository(repository: ISCMRepository | undefined): void {
		const root = repository?.provider.rootUri;
		if (root) {
			this.storageService.store(BranchChangesStorageKey.Repository, root.toString(), StorageScope.WORKSPACE, StorageTarget.MACHINE);
		} else {
			this.storageService.remove(BranchChangesStorageKey.Repository, StorageScope.WORKSPACE);
		}
		this._pickedRepositoryRoot.set(root, undefined);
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
