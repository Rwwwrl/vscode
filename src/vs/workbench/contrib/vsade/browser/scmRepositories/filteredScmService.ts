/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter } from '../../../../../base/common/event.js';
import { Disposable } from '../../../../../base/common/lifecycle.js';
import { autorun, IObservable, IReader, ISettableObservable, observableValue } from '../../../../../base/common/observable.js';
import { isEqual } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { observableConfigValue } from '../../../../../platform/observable/common/platformObservableUtils.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { ISCMProvider, ISCMRepository, ISCMService } from '../../../scm/common/scm.js';
import { rankRepositories, ScmRepositoriesSettingId } from '../../common/scmRepositories/scmRepositories.js';

/**
 * A view of the SCM service that holds only the repositories listed in
 * `vsade.scm.repositories.order`, so the SCM view service built on it shows
 * those alone. Repositories are admitted and dropped as the list changes and
 * as their names resolve (the repository name of a worktree arrives after the
 * repository itself).
 */
export class VsadeFilteredSCMService extends Disposable implements ISCMService {

	declare readonly _serviceBrand: undefined;

	private readonly _onDidAddRepository = this._register(new Emitter<ISCMRepository>());
	readonly onDidAddRepository = this._onDidAddRepository.event;

	private readonly _onDidRemoveRepository = this._register(new Emitter<ISCMRepository>());
	readonly onDidRemoveRepository = this._onDidRemoveRepository.event;

	private readonly _onDidChangeOrder = this._register(new Emitter<void>());
	/** Fires when the listed position of an admitted repository changes. */
	readonly onDidChangeOrder = this._onDidChangeOrder.event;

	private readonly allRepositories: ISettableObservable<readonly ISCMRepository[]>;
	private readonly orderConfig: IObservable<readonly string[]>;
	private readonly worktreeRepositoryNameConfig: IObservable<boolean>;

	private admitted: readonly ISCMRepository[] = [];
	private admittedSet = new Set<ISCMRepository>();
	private ranks = new Map<ISCMRepository, number>();

	constructor(
		private readonly scmService: ISCMService,
		configurationService: IConfigurationService,
		private readonly workspaceContextService: IWorkspaceContextService,
	) {
		super();

		this.orderConfig = observableConfigValue<readonly string[]>(ScmRepositoriesSettingId.Order, [], configurationService);
		this.worktreeRepositoryNameConfig = observableConfigValue<boolean>(ScmRepositoriesSettingId.WorktreeRepositoryName, true, configurationService);

		this.allRepositories = observableValue<readonly ISCMRepository[]>(this, [...scmService.repositories]);
		this._register(scmService.onDidAddRepository(repository => {
			this.allRepositories.set([...this.allRepositories.get(), repository], undefined);
		}));
		this._register(scmService.onDidRemoveRepository(repository => {
			this.allRepositories.set(this.allRepositories.get().filter(r => r !== repository), undefined);
		}));

		this._register(autorun(reader => {
			const repositories = this.allRepositories.read(reader);
			const order = this.orderConfig.read(reader);
			const names = repositories.map(repository => this.getRepositoryName(repository, reader));
			this.update(repositories, rankRepositories(names, Array.isArray(order) ? order : []));
		}));
	}

	get repositories(): Iterable<ISCMRepository> {
		return this.admitted;
	}

	get repositoryCount(): number {
		return this.admitted.length;
	}

	registerSCMProvider(provider: ISCMProvider): ISCMRepository {
		return this.scmService.registerSCMProvider(provider);
	}

	getRepository(id: string): ISCMRepository | undefined;
	getRepository(resource: URI): ISCMRepository | undefined;
	getRepository(idOrResource: string | URI): ISCMRepository | undefined {
		const repository = typeof idOrResource === 'string'
			? this.scmService.getRepository(idOrResource)
			: this.scmService.getRepository(idOrResource);

		return repository && this.admittedSet.has(repository) ? repository : undefined;
	}

	/**
	 * Position of the repository in the configured list, or `undefined` when the list does not apply.
	 */
	getRank(repository: ISCMRepository): number | undefined {
		return this.ranks.get(repository);
	}

	/**
	 * The name a repository is listed and shown by: for a worktree opened as a workspace
	 * folder, the name of its repository (`app.cvat.ai`) instead of the worktree folder;
	 * otherwise the provider name.
	 */
	getRepositoryName(repository: ISCMRepository, reader: IReader | undefined): string {
		const provider = repository.provider;

		if (provider.rootUri && this.worktreeRepositoryNameConfig.read(reader)) {
			const folder = this.workspaceContextService.getWorkspaceFolder(provider.rootUri);
			const repositoryName = folder && isEqual(folder.uri, provider.rootUri)
				? provider.activeRepositoryName.read(reader)
				: undefined;

			if (repositoryName) {
				return repositoryName;
			}
		}

		return provider.name;
	}

	private update(repositories: readonly ISCMRepository[], ranks: (number | undefined)[] | undefined): void {
		const nextRanks = new Map<ISCMRepository, number>();
		repositories.forEach((repository, index) => {
			const rank = ranks?.[index];
			if (rank !== undefined) {
				nextRanks.set(repository, rank);
			}
		});

		const admitted = ranks ? repositories.filter(repository => nextRanks.has(repository)) : repositories;
		const previous = this.admittedSet;
		const orderChanged = nextRanks.size !== this.ranks.size || [...nextRanks].some(([repository, rank]) => this.ranks.get(repository) !== rank);

		this.admitted = admitted;
		this.admittedSet = new Set(admitted);
		this.ranks = nextRanks;

		for (const repository of previous) {
			if (!this.admittedSet.has(repository)) {
				this._onDidRemoveRepository.fire(repository);
			}
		}

		for (const repository of admitted) {
			if (!previous.has(repository)) {
				this._onDidAddRepository.fire(repository);
			}
		}

		if (orderChanged) {
			this._onDidChangeOrder.fire();
		}
	}
}
