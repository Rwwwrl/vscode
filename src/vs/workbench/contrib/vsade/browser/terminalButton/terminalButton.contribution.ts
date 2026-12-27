/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Codicon } from '../../../../../base/common/codicons.js';
import { localize } from '../../../../../nls.js';
import { MenuId, MenuRegistry } from '../../../../../platform/actions/common/actions.js';
import { TerminalCommandId } from '../../../terminal/common/terminal.js';
import { TerminalContextKeys } from '../../../terminal/common/terminalContextKey.js';

MenuRegistry.appendMenuItem(MenuId.TitleBar, {
	command: {
		id: TerminalCommandId.CreateTerminalEditor,
		title: localize('terminalButton.newTerminal', "New Terminal"),
		icon: Codicon.terminal,
	},
	group: 'navigation',
	order: 12, // after the globe of the integrated browser (10) and Linear (11)
	when: TerminalContextKeys.processSupported,
});
