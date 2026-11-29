/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable } from '../../../../../base/common/lifecycle.js';
import { ResourceMap } from '../../../../../base/common/map.js';
import { IResourceEditorInput } from '../../../../../platform/editor/common/editor.js';
import { EditorResourceAccessor, isEditorInput } from '../../../../common/editor.js';
import { EditorInput } from '../../../../common/editor/editorInput.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { IEditorRecencyService } from '../../common/editorHistory/editorHistory.js';

export class EditorRecencyService extends Disposable implements IEditorRecencyService {

	declare readonly _serviceBrand: undefined;

	readonly sessionStart = Date.now();

	private readonly byEditor = new WeakMap<EditorInput, number>();
	private readonly byResource = new ResourceMap<number>();

	constructor(
		@IEditorService editorService: IEditorService,
	) {
		super();
		this.track(editorService.activeEditor);
		this._register(editorService.onDidActiveEditorChange(() => this.track(editorService.activeEditor)));
	}

	private track(editor: EditorInput | undefined): void {
		if (!editor) {
			return;
		}
		const now = Date.now();
		this.byEditor.set(editor, now);
		const resource = EditorResourceAccessor.getOriginalUri(editor);
		if (resource) {
			this.byResource.set(resource, now);
		}
	}

	getLastActive(editor: EditorInput | IResourceEditorInput): number {
		if (isEditorInput(editor)) {
			const resource = EditorResourceAccessor.getOriginalUri(editor);
			return this.byEditor.get(editor) ?? (resource && this.byResource.get(resource)) ?? this.sessionStart;
		}
		return this.byResource.get(editor.resource) ?? this.sessionStart;
	}
}
