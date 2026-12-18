/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { DocumentSymbol, SymbolKind } from '../../../../../editor/common/languages.js';
import { ITextModel } from '../../../../../editor/common/model.js';
import { IConfigurationOverrides, IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { DocumentSymbolFilter } from '../../../codeEditor/browser/outline/documentSymbolsTree.js';

export const SYMBOLS_USE_OUTLINE_FILTER_SETTING = 'vsade.symbols.useOutlineFilter';

/**
 * Whether the symbol pickers leave out symbols of this kind, because
 * `vsade.symbols.useOutlineFilter` is on and the kind's `outline.show*` setting is off.
 */
export function isSymbolKindHiddenByOutline(configurationService: IConfigurationService, kind: SymbolKind, overrides: IConfigurationOverrides): boolean {
	if (!configurationService.getValue<boolean>(SYMBOLS_USE_OUTLINE_FILTER_SETTING)) {
		return false;
	}
	return configurationService.getValue<boolean>(`outline.${DocumentSymbolFilter.kindToConfigName[kind]}`, overrides) === false;
}

/**
 * The symbols of a document without those the Outline hides by kind,
 * honoring `outline.show*` values set for the document's language.
 */
export function filterDocumentSymbolsByOutline(configurationService: IConfigurationService, symbols: DocumentSymbol[], model: ITextModel): DocumentSymbol[] {
	const overrides: IConfigurationOverrides = { resource: model.uri, overrideIdentifier: model.getLanguageId() };
	return symbols.filter(symbol => !isSymbolKindHiddenByOutline(configurationService, symbol.kind, overrides));
}
