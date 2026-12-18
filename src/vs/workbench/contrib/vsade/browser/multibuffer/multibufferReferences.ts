/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken, CancellationTokenSource } from '../../../../../base/common/cancellation.js';
import { Disposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { transaction } from '../../../../../base/common/observable.js';
import { ILanguageFeaturesService } from '../../../../../editor/common/services/languageFeatures.js';
import { ITextModelService } from '../../../../../editor/common/services/resolverService.js';
import { localize } from '../../../../../nls.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { IFileFilterState } from '../../common/fileFilter/fileFilter.js';
import { IMultibufferFileMatches, IMultibufferReferencesOrigin, MultibufferSettingId } from '../../common/multibuffer/multibuffer.js';
import { createMultibufferFileFilter } from './multibufferFileFilter.js';
import { MultibufferModel } from './multibufferModel.js';
import { findReferencesOfOrigin } from './multibufferSources.js';

/**
 * The references to a symbol that a references multibuffer shows: puts those in the files that pass its file filter into
 * its model, and looks them up again on request.
 */
export class MultibufferReferences extends Disposable {

	private running: CancellationTokenSource | undefined;

	/**
	 * @param files The references as they were looked up, before the filter.
	 */
	constructor(
		private readonly model: MultibufferModel,
		private _origin: IMultibufferReferencesOrigin,
		private files: readonly IMultibufferFileMatches[],
		private _fileFilter: IFileFilterState,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
		@ITextModelService private readonly textModelService: ITextModelService,
		@ILanguageFeaturesService private readonly languageFeaturesService: ILanguageFeaturesService,
	) {
		super();
		this._register(toDisposable(() => this.running?.dispose(true)));
		this.showFiles();
	}

	/** The symbol, where it was when it was looked up last. */
	get origin(): IMultibufferReferencesOrigin {
		return this._origin;
	}

	get fileFilter(): IFileFilterState {
		return this._fileFilter;
	}

	setFileFilter(fileFilter: IFileFilterState): void {
		this._fileFilter = fileFilter;
		this.showFiles();
	}

	/** Looks the references up again. The multibuffer shows those it has until then, and keeps them if that fails. */
	async refresh(): Promise<void> {
		this.running?.dispose(true);
		const cts = this.running = new CancellationTokenSource();
		this.model.isLoading.set(true, undefined);
		try {
			const { origin, files } = await this.lookUp(cts.token);
			if (cts.token.isCancellationRequested) {
				return;
			}
			this._origin = origin;
			this.files = files;
			transaction(tx => {
				this.model.isLoading.set(false, tx);
				this.showFiles();
			});
		} catch (error) {
			if (cts.token.isCancellationRequested) {
				return;
			}
			transaction(tx => {
				this.model.isLoading.set(false, tx);
				this.model.message.set(localize('multibuffer.refreshFailed', "Could not look up the references again: {0}", error instanceof Error ? error.message : String(error)), tx);
			});
		} finally {
			if (this.running === cts) {
				this.running = undefined;
				cts.dispose();
			}
		}
	}

	private lookUp(token: CancellationToken): ReturnType<typeof findReferencesOfOrigin> {
		return findReferencesOfOrigin(this.textModelService, this.languageFeaturesService, this._origin, token);
	}

	private showFiles(): void {
		const filter = createMultibufferFileFilter(this._fileFilter, this.configurationService, this.workspaceContextService);
		const files = filter ? this.files.filter(file => filter.matches(file.resource)) : this.files;
		const contextLines = this.configurationService.getValue<number>(MultibufferSettingId.ContextLines) ?? 6;
		transaction(tx => {
			this.model.setFiles(files, contextLines, tx, true);
			this.model.message.set(files.length > 0
				? undefined
				: this.files.length > 0
					? localize('multibuffer.noFilteredReferences', "No references in the files that match the filter.")
					: localize('multibuffer.noReferencesAnymore', "No references found."), tx);
		});
	}
}
