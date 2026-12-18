/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { Emitter, Event } from '../../../../../base/common/event.js';
import { Disposable } from '../../../../../base/common/lifecycle.js';
import { ILanguageFeaturesService } from '../../../../../editor/common/services/languageFeatures.js';
import { ITextModelService } from '../../../../../editor/common/services/resolverService.js';
import { localize } from '../../../../../nls.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { INotificationService } from '../../../../../platform/notification/common/notification.js';
import { IStorageService, StorageScope, StorageTarget, WillSaveStateReason } from '../../../../../platform/storage/common/storage.js';
import { EditorInput } from '../../../../common/editor/editorInput.js';
import { IEditorService, PreferredGroup } from '../../../../services/editor/common/editorService.js';
import { EMPTY_FILE_FILTER_STATE } from '../../common/fileFilter/fileFilter.js';
import { IMultibufferFileMatches, IMultibufferReferencesOrigin, IMultibufferTextQuery, isSameMultibufferSource, MultibufferSearchScope, MultibufferSettingId, MultibufferSource } from '../../common/multibuffer/multibuffer.js';
import { addClosedMultibuffer, deserializeClosedMultibuffers, IClosedMultibuffer, IMultibufferService, MULTIBUFFER_CLOSED_STORAGE_KEY, serializeClosedMultibuffers } from '../../common/multibuffer/multibufferService.js';
import { MultibufferEditorInput } from './multibufferEditorInput.js';
import { MultibufferModel } from './multibufferModel.js';
import { MultibufferReferences } from './multibufferReferences.js';
import { findReferencesOfOrigin } from './multibufferSources.js';
import { getTextSearchTitle, MultibufferTextSearch } from './multibufferTextSearch.js';

export class MultibufferService extends Disposable implements IMultibufferService {

	declare readonly _serviceBrand: undefined;

	private readonly _onDidChangeClosed = this._register(new Emitter<void>());
	readonly onDidChangeClosed: Event<void> = this._onDidChangeClosed.event;

	private closed: readonly IClosedMultibuffer[];

	/** The open multibuffers, with when each was last the active editor. */
	private readonly lastActive = new Map<MultibufferEditorInput, number>();

	constructor(
		@IEditorService private readonly editorService: IEditorService,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IStorageService private readonly storageService: IStorageService,
		@ITextModelService private readonly textModelService: ITextModelService,
		@ILanguageFeaturesService private readonly languageFeaturesService: ILanguageFeaturesService,
		@INotificationService private readonly notificationService: INotificationService,
	) {
		super();
		this.closed = deserializeClosedMultibuffers(storageService.get(MULTIBUFFER_CLOSED_STORAGE_KEY, StorageScope.WORKSPACE));

		this._register(editorService.onDidActiveEditorChange(() => {
			const active = editorService.activeEditor;
			if (active instanceof MultibufferEditorInput && this.lastActive.has(active)) {
				this.lastActive.set(active, Date.now());
			}
		}));

		// A multibuffer is gone after a reload: the open ones are remembered as closed, to be opened again
		this._register(storageService.onWillSaveState(e => {
			if (e.reason === WillSaveStateReason.SHUTDOWN) {
				for (const input of this.lastActive.keys()) {
					this.remember(input);
				}
			}
		}));
	}

	private get contextLines(): number {
		return this.configurationService.getValue<number>(MultibufferSettingId.ContextLines) ?? 6;
	}

	async openTextSearch(query: IMultibufferTextQuery, group?: PreferredGroup, scope?: MultibufferSearchScope, fileFilter = EMPTY_FILE_FILTER_STATE): Promise<void> {
		const model = new MultibufferModel(getTextSearchTitle(query, scope), [], this.contextLines);
		const search = this.instantiationService.createInstance(MultibufferTextSearch, model, scope, fileFilter);
		const input = new MultibufferEditorInput(model, search);
		// The search starts before the editor opens, which then shows its query and focuses its results
		const running = query.pattern ? search.run(query) : undefined;
		this.track(input);
		await this.editorService.openEditor(input, { pinned: true }, group);
		await running;
	}

	async openReferences(origin: IMultibufferReferencesOrigin, files: readonly IMultibufferFileMatches[], group?: PreferredGroup, fileFilter = EMPTY_FILE_FILTER_STATE): Promise<void> {
		const model = new MultibufferModel(origin.title, [], this.contextLines);
		const references = this.instantiationService.createInstance(MultibufferReferences, model, origin, files, fileFilter);
		const input = new MultibufferEditorInput(model, undefined, references);
		this.track(input);
		await this.editorService.openEditor(input, { pinned: true }, group);
	}

	getSource(editor: EditorInput): MultibufferSource | undefined {
		return editor instanceof MultibufferEditorInput ? editor.getSource() : undefined;
	}

	getClosed(): readonly IClosedMultibuffer[] {
		return this.closed;
	}

	removeClosed(closed: IClosedMultibuffer): void {
		this.setClosed(this.closed.filter(entry => entry !== closed));
	}

	async reopen(closed: IClosedMultibuffer, group?: PreferredGroup): Promise<void> {
		const source = closed.source;
		if (source.kind === 'textSearch') {
			return this.openTextSearch(source.query, group, source.scope, source.fileFilter);
		}

		let origin: IMultibufferReferencesOrigin;
		let files: IMultibufferFileMatches[];
		try {
			({ origin, files } = await findReferencesOfOrigin(this.textModelService, this.languageFeaturesService, source.origin, CancellationToken.None));
		} catch (error) {
			this.notificationService.error(localize('multibuffer.reopenFailed', "Could not look up {0} again: {1}", closed.title, error instanceof Error ? error.message : String(error)));
			return;
		}
		if (files.length === 0) {
			this.notificationService.info(localize('multibuffer.reopenNoReferences', "No references found for {0} anymore.", closed.title));
			return;
		}
		await this.openReferences(origin, files, group, source.fileFilter);
	}

	/** Tracks when `input` is active, and remembers it as closed once it is disposed. */
	private track(input: MultibufferEditorInput): void {
		this.lastActive.set(input, Date.now());
		const source = input.getSource();
		// The closed multibuffer it opens again, if any, is open now
		if (source && this.closed.some(entry => isSameMultibufferSource(entry.source, source))) {
			this.setClosed(this.closed.filter(entry => !isSameMultibufferSource(entry.source, source)));
		}
		Event.once(input.onWillDispose)(() => {
			this.remember(input);
			this.lastActive.delete(input);
		});
	}

	private remember(input: MultibufferEditorInput): void {
		const source = input.getSource();
		if (source) {
			this.setClosed(addClosedMultibuffer(this.closed, { source, title: input.getName(), lastActive: this.lastActive.get(input) ?? Date.now() }));
		}
	}

	private setClosed(closed: readonly IClosedMultibuffer[]): void {
		this.closed = closed;
		this.storageService.store(MULTIBUFFER_CLOSED_STORAGE_KEY, serializeClosedMultibuffers(closed), StorageScope.WORKSPACE, StorageTarget.MACHINE);
		this._onDidChangeClosed.fire();
	}
}
