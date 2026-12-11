/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize } from '../../../../../nls.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { QUICK_OPEN_IGNORE_FILE_SETTING } from '../../common/quickOpenIgnoreFile/quickOpenIgnoreFile.js';

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'vsade.quickOpen',
	title: localize('quickOpenConfigurationTitle', "Go to File"),
	type: 'object',
	properties: {
		[QUICK_OPEN_IGNORE_FILE_SETTING]: {
			type: 'string',
			default: '',
			scope: ConfigurationScope.WINDOW,
			markdownDescription: localize('quickOpen.ignoreFile', "Name of an ignore file, such as `.fzfignore`, that alone filters the files of Go to File. When set, Go to File lists every file of each workspace folder, hidden and git-ignored files included, except the `.git` folder and the paths matched by the file of this name at the root of the folder, written in `.gitignore` syntax. `.gitignore`, {0} and {1} are not used. When empty, Go to File filters files as usual.", '`#files.exclude#`', '`#search.exclude#`'),
		},
	},
});
