/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize } from '../../../../../nls.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { SYMBOLS_USE_OUTLINE_FILTER_SETTING } from './symbolFilter.js';

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'vsade.symbols',
	title: localize('symbolsConfigurationTitle', "Go to Symbol"),
	type: 'object',
	properties: {
		[SYMBOLS_USE_OUTLINE_FILTER_SETTING]: {
			type: 'boolean',
			default: false,
			scope: ConfigurationScope.WINDOW,
			markdownDescription: localize('symbols.useOutlineFilter', "Controls whether Go to Symbol in Editor and Go to Symbol in Workspace hide the kinds of symbols that the Outline hides, as set by {0} and the other `outline.show*` settings.", '`#outline.showVariables#`'),
		},
	},
});
