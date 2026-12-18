/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { getTerminalLinkClickAction, PendingLinkClicks, toClientPoint } from '../../../common/linkMenu/linkMenu.js';

suite('Link menu', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('reports a clicked link once and only right after the click', () => {
		const clicks = new PendingLinkClicks();
		clicks.note('https://a.test/', 1000);
		clicks.note('https://b.test/', 1000);

		assert.deepStrictEqual({
			notClicked: clicks.take('https://c.test/', 1001),
			clicked: clicks.take('https://a.test/', 1500),
			again: clicks.take('https://a.test/', 1501),
			late: clicks.take('https://b.test/', 5000),
		}, { notClicked: false, clicked: true, again: false, late: false });
	});

	test('decides what a click on a terminal link does', () => {
		const click = { type: 'mouseup', button: 0, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
		const plain = { isLinkModifierDown: false, hasSelection: false };
		const withModifier = { isLinkModifierDown: true, hasSelection: false };
		const href = 'https://a.test/';

		assert.deepStrictEqual({
			plain: getTerminalLinkClickAction(href, click, plain),
			modifier: getTerminalLinkClickAction(href, { ...click, metaKey: true }, withModifier),
			modifierAndShift: getTerminalLinkClickAction(href, { ...click, metaKey: true, shiftKey: true }, withModifier),
			otherModifier: getTerminalLinkClickAction(href, { ...click, altKey: true }, plain),
			shift: getTerminalLinkClickAction(href, { ...click, shiftKey: true }, plain),
			endOfDrag: getTerminalLinkClickAction(href, click, { ...plain, hasSelection: true }),
			rightButton: getTerminalLinkClickAction(href, { ...click, button: 2 }, plain),
			quickPick: getTerminalLinkClickAction(href, { ...click, type: 'click' }, plain),
			file: getTerminalLinkClickAction('file:///a.ts', click, plain),
		}, {
			plain: 'menu',
			modifier: 'default',
			modifierAndShift: 'integrated',
			otherModifier: undefined,
			shift: undefined,
			endOfDrag: undefined,
			rightButton: undefined,
			quickPick: undefined,
			file: undefined,
		});
	});

	test('converts a screen position to client coordinates of a zoomed window', () => {
		assert.deepStrictEqual([
			toClientPoint({ x: 300, y: 250 }, { x: 100, y: 50 }, 1),
			toClientPoint({ x: 300, y: 250 }, { x: 100, y: 50 }, 2),
			toClientPoint({ x: -700, y: 250 }, { x: -1000, y: 50 }, 1),
		], [{ x: 200, y: 200 }, { x: 100, y: 100 }, { x: 300, y: 200 }]);
	});
});
