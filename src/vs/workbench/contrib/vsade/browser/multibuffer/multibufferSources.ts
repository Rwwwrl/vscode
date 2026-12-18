/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { IPosition, Position } from '../../../../../editor/common/core/position.js';
import { USUAL_WORD_SEPARATORS } from '../../../../../editor/common/core/wordHelper.js';
import { LocationLink } from '../../../../../editor/common/languages.js';
import { ITextModel } from '../../../../../editor/common/model.js';
import { ILanguageFeaturesService } from '../../../../../editor/common/services/languageFeatures.js';
import { ITextModelService } from '../../../../../editor/common/services/resolverService.js';
import { getReferencesAtPosition } from '../../../../../editor/contrib/gotoSymbol/browser/goToSymbol.js';
import { ReferencesModel } from '../../../../../editor/contrib/gotoSymbol/browser/referencesModel.js';
import { IMultibufferFileMatches, IMultibufferReferencesOrigin } from '../../common/multibuffer/multibuffer.js';

/**
 * `locations` by file, as the references view shows them: files in the order of their paths, and the locations in each
 * file in their order, without duplicates.
 */
export function groupLocationsByFile(locations: readonly LocationLink[]): IMultibufferFileMatches[] {
	// The references model sorts what it gets in place
	const references = new ReferencesModel([...locations], '');
	try {
		return references.groups.map(group => ({
			resource: group.uri,
			matches: group.children.map(reference => reference.range),
		}));
	} finally {
		references.dispose();
	}
}

/** The references to the symbol at `position` of `model`, the declaration among them, by file. */
export async function findReferencesByFile(languageFeaturesService: ILanguageFeaturesService, model: ITextModel, position: Position, token: CancellationToken): Promise<IMultibufferFileMatches[]> {
	const locations = await getReferencesAtPosition(languageFeaturesService.referenceProvider, model, position, false, false, token);
	return groupLocationsByFile(locations);
}

/**
 * Where the symbol `word` that was at `position` of `model` is now: there, or else its occurrence on the line nearest to
 * it, as edits above it move it. The position itself when the symbol is not known or is gone.
 */
export function locateSymbol(model: ITextModel, position: IPosition, word: string | undefined): Position {
	const validated = model.validatePosition(position);
	if (!word || model.getWordAtPosition(validated)?.word === word) {
		return validated;
	}
	const distance = (lineNumber: number) => Math.abs(lineNumber - position.lineNumber);
	let nearest: Position | undefined;
	for (const { range } of model.findMatches(word, false, false, true, USUAL_WORD_SEPARATORS, false)) {
		if (!nearest || distance(range.startLineNumber) < distance(nearest.lineNumber)) {
			nearest = range.getStartPosition();
		}
	}
	return nearest ?? validated;
}

/** Looks up the references to the symbol of `origin` again, and tells where that symbol is now. */
export async function findReferencesOfOrigin(textModelService: ITextModelService, languageFeaturesService: ILanguageFeaturesService, origin: IMultibufferReferencesOrigin, token: CancellationToken): Promise<{ origin: IMultibufferReferencesOrigin; files: IMultibufferFileMatches[] }> {
	const reference = await textModelService.createModelReference(origin.resource);
	try {
		const model = reference.object.textEditorModel;
		const position = locateSymbol(model, origin.position, origin.word);
		const files = await findReferencesByFile(languageFeaturesService, model, position, token);
		return { origin: { ...origin, position: { lineNumber: position.lineNumber, column: position.column } }, files };
	} finally {
		reference.dispose();
	}
}
