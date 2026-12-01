/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IDragAndDropData } from '../../../../../base/browser/dnd.js';
import { ElementsDragAndDropData, ListViewTargetSector } from '../../../../../base/browser/ui/list/listView.js';
import { ITreeDragAndDrop, ITreeDragOverReaction } from '../../../../../base/browser/ui/tree/tree.js';
import { Schemas } from '../../../../../base/common/network.js';
import { basename } from '../../../../../base/common/resources.js';
import { CodeDataTransfers, IResourceStat } from '../../../../../platform/dnd/browser/dnd.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { fillEditorsDragData } from '../../../../browser/dnd.js';
import { isSCMResource, isSCMResourceNode } from '../../../scm/browser/util.js';

/**
 * The resources of a drag from the Source Control view: the file of each changed resource and each folder of the tree
 * view, in order and once each. Anything else, such as a resource group, is left out.
 */
export function getVsadeScmDragResources(elements: readonly unknown[]): IResourceStat[] {
	const result: IResourceStat[] = [];
	const seen = new Set<string>();
	for (const element of elements) {
		let stat: IResourceStat | undefined;
		if (isSCMResource(element)) {
			stat = { resource: element.sourceUri };
		} else if (isSCMResourceNode(element)) {
			stat = { resource: element.uri, isDirectory: true };
		}

		if (stat && !seen.has(stat.resource.toString())) {
			seen.add(stat.resource.toString());
			result.push(stat);
		}
	}

	return result;
}

/**
 * Makes the folders of the Source Control view's tree draggable, as those of the Explorer are, for example into a tab
 * of the Agent Dock. A drag without folders keeps `dnd`'s own handling.
 */
export function wrapVsadeScmDragAndDrop<T>(dnd: ITreeDragAndDrop<T>, instantiationService: IInstantiationService): ITreeDragAndDrop<T> {
	return new VsadeScmDragAndDrop(dnd, instantiationService);
}

class VsadeScmDragAndDrop<T> implements ITreeDragAndDrop<T> {

	constructor(
		private readonly dnd: ITreeDragAndDrop<T>,
		private readonly instantiationService: IInstantiationService,
	) { }

	getDragURI(element: T): string | null {
		return isSCMResourceNode(element) ? element.uri.toString() : this.dnd.getDragURI(element);
	}

	getDragLabel(elements: T[], originalEvent: DragEvent): string | undefined {
		if (elements.length === 1 && isSCMResourceNode(elements[0])) {
			return basename(elements[0].uri);
		}

		return this.dnd.getDragLabel?.(elements, originalEvent);
	}

	onDragStart(data: IDragAndDropData, originalEvent: DragEvent): void {
		const { context, elements } = data as ElementsDragAndDropData<T, T[]>;
		const dragged = [...context ?? [], ...elements];
		if (!dragged.some(element => isSCMResourceNode(element))) {
			this.dnd.onDragStart?.(data, originalEvent);
			return;
		}

		// As the Explorer does: a folder goes on the drag as a folder, which the editor area does not open as a file
		const resources = getVsadeScmDragResources(dragged);
		if (!originalEvent.dataTransfer || !resources.length) {
			return;
		}

		this.instantiationService.invokeFunction(accessor => fillEditorsDragData(accessor, resources, originalEvent));

		const fileResources = resources.filter(({ resource }) => resource.scheme === Schemas.file).map(({ resource }) => resource.fsPath);
		if (fileResources.length) {
			originalEvent.dataTransfer.setData(CodeDataTransfers.FILES, JSON.stringify(fileResources));
		}
	}

	onDragOver(data: IDragAndDropData, targetElement: T | undefined, targetIndex: number | undefined, targetSector: ListViewTargetSector | undefined, originalEvent: DragEvent): boolean | ITreeDragOverReaction {
		return this.dnd.onDragOver(data, targetElement, targetIndex, targetSector, originalEvent);
	}

	onDragLeave(data: IDragAndDropData, targetElement: T | undefined, targetIndex: number | undefined, originalEvent: DragEvent): void {
		this.dnd.onDragLeave?.(data, targetElement, targetIndex, originalEvent);
	}

	drop(data: IDragAndDropData, targetElement: T | undefined, targetIndex: number | undefined, targetSector: ListViewTargetSector | undefined, originalEvent: DragEvent): void {
		this.dnd.drop(data, targetElement, targetIndex, targetSector, originalEvent);
	}

	onDragEnd(originalEvent: DragEvent): void {
		this.dnd.onDragEnd?.(originalEvent);
	}

	dispose(): void {
		this.dnd.dispose();
	}
}
