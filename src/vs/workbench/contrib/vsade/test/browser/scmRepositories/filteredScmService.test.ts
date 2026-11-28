/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { Emitter } from '../../../../../../base/common/event.js';
import { ISettableObservable, observableValue } from '../../../../../../base/common/observable.js';
import { URI } from '../../../../../../base/common/uri.js';
import { mock } from '../../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { ConfigurationTarget } from '../../../../../../platform/configuration/common/configuration.js';
import { TestConfigurationService } from '../../../../../../platform/configuration/test/common/testConfigurationService.js';
import { testWorkspace } from '../../../../../../platform/workspace/test/common/testWorkspace.js';
import { TestContextService } from '../../../../../test/common/workbenchTestServices.js';
import { ISCMProvider, ISCMRepository, ISCMService } from '../../../../scm/common/scm.js';
import { ScmRepositoriesSettingId } from '../../../common/scmRepositories/scmRepositories.js';
import { VsadeFilteredSCMService } from '../../../browser/scmRepositories/filteredScmService.js';

suite('Filtered SCM service', () => {

	const disposables = ensureNoDisposablesAreLeakedInTestSuite();

	const workspaceRoot = URI.file('/worktrees/feature-branch');

	interface ITestRepository extends ISCMRepository {
		readonly activeRepositoryName: ISettableObservable<string | undefined>;
	}

	function repository(rootUri: URI, name: string): ITestRepository {
		const activeRepositoryName = observableValue<string | undefined>('activeRepositoryName', undefined);
		const provider = new class extends mock<ISCMProvider>() {
			override readonly id = rootUri.toString();
			override readonly providerId = 'git';
			override readonly name = name;
			override readonly rootUri = rootUri;
			override readonly activeRepositoryName = activeRepositoryName;
		}();
		return new class extends mock<ITestRepository>() {
			override readonly provider = provider;
			override readonly activeRepositoryName = activeRepositoryName;
		}();
	}

	function setup(order: string[], repositories: ISCMRepository[]) {
		const onDidAddRepository = disposables.add(new Emitter<ISCMRepository>());
		const onDidRemoveRepository = disposables.add(new Emitter<ISCMRepository>());
		const all = [...repositories];
		const scmService = new class extends mock<ISCMService>() {
			override readonly onDidAddRepository = onDidAddRepository.event;
			override readonly onDidRemoveRepository = onDidRemoveRepository.event;
			override get repositories() { return all; }
		}();

		const configurationService = new TestConfigurationService({ [ScmRepositoriesSettingId.Order]: order });
		const workspaceContextService = new TestContextService(testWorkspace(workspaceRoot));
		const service = disposables.add(new VsadeFilteredSCMService(scmService, configurationService, workspaceContextService));

		const events: string[] = [];
		disposables.add(service.onDidAddRepository(r => events.push(`+${r.provider.name}`)));
		disposables.add(service.onDidRemoveRepository(r => events.push(`-${r.provider.name}`)));
		disposables.add(service.onDidChangeOrder(() => events.push('order')));

		const state = () => [...service.repositories].map(r => `${service.getRepositoryName(r, undefined)}:${service.getRank(r)}`);
		const add = (r: ISCMRepository) => { all.push(r); onDidAddRepository.fire(r); };
		const setOrder = (value: string[]) => {
			void configurationService.setUserConfiguration(ScmRepositoriesSettingId.Order, value);
			configurationService.onDidChangeConfigurationEmitter.fire({
				source: ConfigurationTarget.USER,
				affectedKeys: new Set([ScmRepositoriesSettingId.Order]),
				change: { keys: [ScmRepositoriesSettingId.Order], overrides: [] },
				affectsConfiguration: key => key === ScmRepositoriesSettingId.Order,
			});
		};

		return { service, events, state, add, setOrder };
	}

	test('admits listed repositories as they and their names arrive', () => {
		const root = repository(workspaceRoot, 'feature-branch');
		const enterprise = repository(URI.joinPath(workspaceRoot, 'cvat_enterprise'), 'cvat_enterprise');
		const models = repository(URI.joinPath(workspaceRoot, 'cvat_enterprise/cvat/cvat-models'), 'cvat-models');
		const { events, state, add, setOrder } = setup(['app.cvat.ai', 'cvat_enterprise'], [enterprise]);

		const snapshots: unknown[] = [state()];
		add(root);
		snapshots.push(state());
		root.activeRepositoryName.set('app.cvat.ai', undefined);
		snapshots.push(state());
		add(models);
		snapshots.push(state());
		setOrder(['cvat-models', 'app.cvat.ai']);
		snapshots.push(state());
		setOrder([]);
		snapshots.push(state());

		assert.deepStrictEqual({ snapshots, events }, {
			snapshots: [
				['cvat_enterprise:1'],
				['cvat_enterprise:1'],
				['cvat_enterprise:1', 'app.cvat.ai:0'],
				['cvat_enterprise:1', 'app.cvat.ai:0'],
				['app.cvat.ai:1', 'cvat-models:0'],
				['cvat_enterprise:undefined', 'app.cvat.ai:undefined', 'cvat-models:undefined'],
			],
			events: [
				'+feature-branch', 'order',
				'-cvat_enterprise', '+cvat-models', 'order',
				'+cvat_enterprise', 'order',
			],
		});
	});

	test('shows every repository when none is listed', () => {
		const other = repository(URI.file('/elsewhere/project'), 'project');
		const { state } = setup(['app.cvat.ai'], [other]);

		assert.deepStrictEqual(state(), ['project:undefined']);
	});
});
