/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { DocumentSymbol, SymbolKind } from '../../../../../../editor/common/languages.js';
import { createTextModel } from '../../../../../../editor/test/common/testTextModel.js';
import { IConfigurationOverrides, isConfigurationOverrides } from '../../../../../../platform/configuration/common/configuration.js';
import { TestConfigurationService } from '../../../../../../platform/configuration/test/common/testConfigurationService.js';
import { filterDocumentSymbolsByOutline, SYMBOLS_USE_OUTLINE_FILTER_SETTING } from '../../../browser/symbolFilter/symbolFilter.js';

suite('Symbol Filter', () => {

	const store = ensureNoDisposablesAreLeakedInTestSuite();

	const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
	const symbol = (name: string, kind: SymbolKind): DocumentSymbol => ({ name, detail: '', kind, tags: [], range, selectionRange: range });
	const symbols = [
		symbol('Class', SymbolKind.Class),
		symbol('Variable', SymbolKind.Variable),
		symbol('Function', SymbolKind.Function),
		symbol('Constant', SymbolKind.Constant),
	];

	class LanguageConfigurationService extends TestConfigurationService {

		constructor(configuration: Record<string, unknown>, private readonly languageId: string, private readonly languageConfiguration: Record<string, unknown>) {
			super(configuration);
		}

		override getValue<T>(arg1?: string | IConfigurationOverrides, arg2?: IConfigurationOverrides): T | undefined {
			if (typeof arg1 === 'string' && isConfigurationOverrides(arg2) && arg2.overrideIdentifier === this.languageId && this.languageConfiguration[arg1] !== undefined) {
				return this.languageConfiguration[arg1] as T;
			}
			return super.getValue<T>(arg1, arg2);
		}
	}

	function visibleSymbols(configurationService: TestConfigurationService): string[] {
		const model = store.add(createTextModel('', 'python'));
		return filterDocumentSymbolsByOutline(configurationService, symbols, model).map(symbol => symbol.name);
	}

	test('keeps every symbol when the setting is off', () => {
		assert.deepStrictEqual(visibleSymbols(new TestConfigurationService({
			'outline.showVariables': false,
		})), ['Class', 'Variable', 'Function', 'Constant']);
	});

	test('drops the kinds the Outline hides', () => {
		assert.deepStrictEqual(visibleSymbols(new TestConfigurationService({
			[SYMBOLS_USE_OUTLINE_FILTER_SETTING]: true,
			'outline.showClasses': true,
			'outline.showVariables': false,
		})), ['Class', 'Function', 'Constant']);
	});

	test('uses the Outline settings of the document language', () => {
		const configuration = { [SYMBOLS_USE_OUTLINE_FILTER_SETTING]: true, 'outline.showVariables': false };
		const languageConfiguration = { 'outline.showVariables': true, 'outline.showConstants': false };
		assert.deepStrictEqual({
			python: visibleSymbols(new LanguageConfigurationService(configuration, 'python', languageConfiguration)),
			other: visibleSymbols(new LanguageConfigurationService(configuration, 'typescript', languageConfiguration)),
		}, {
			python: ['Class', 'Variable', 'Function'],
			other: ['Class', 'Function', 'Constant'],
		});
	});
});
