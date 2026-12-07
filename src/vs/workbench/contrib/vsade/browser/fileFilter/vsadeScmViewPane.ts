/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { autorun } from '../../../../../base/common/observable.js';
import { SCMViewPane } from '../../../scm/browser/scmViewPane.js';
import { FileFilterWidget } from './fileFilterWidget.js';
import { getVsadeScmFileFilter } from './scmFileFilter.js';

/** The Source Control view with the file filter input on top of its tree. */
export class VsadeSCMViewPane extends SCMViewPane {

	private filterWidget: FileFilterWidget | undefined;
	/** The body size the view was last laid out with, before the filter takes its height. */
	private bodySize: { height: number | undefined; width: number | undefined } = { height: undefined, width: undefined };

	protected override renderBody(container: HTMLElement): void {
		super.renderBody(container);

		const filter = getVsadeScmFileFilter(this);
		if (!filter) {
			return;
		}

		const widget = this.filterWidget = this._register(this.instantiationService.createInstance(FileFilterWidget, this.id, this.element));
		container.prepend(widget.element);
		this._register(widget.onDidChangeHeight(() => this.layoutBody(this.bodySize.height, this.bodySize.width)));
		this._register(widget.onDidRequestFocusView(() => filter.focusTree()));
		this._register(autorun(reader => filter.setQuery(widget.query.read(reader))));
	}

	protected override layoutBody(height?: number, width?: number): void {
		if (height !== undefined) {
			this.bodySize = { height, width: width ?? this.bodySize.width };
		}

		if (!this.filterWidget || height === undefined) {
			super.layoutBody(height, width);
			return;
		}

		if (width !== undefined) {
			this.filterWidget.layout(width);
		}
		super.layoutBody(Math.max(0, height - this.filterWidget.height), width);
	}
}
