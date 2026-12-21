/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { isSamePage, toInBrowserUrl } from '../../../common/linear/linear.js';

suite('Linear', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('reuses only a tab on exactly the configured page', () => {
		const target = 'https://linear.app/acme/project/roadmap-1a2b/overview';

		assert.deepStrictEqual({
			samePage: isSamePage('https://linear.app/acme/project/roadmap-1a2b/overview', target),
			trailingSlash: isSamePage('https://linear.app/acme/project/roadmap-1a2b/overview/', target),
			noRedirect: isSamePage('https://linear.app/acme/project/roadmap-1a2b/overview?noRedirect=1', target),
			otherQuery: isSamePage('https://linear.app/acme/project/roadmap-1a2b/overview?filter=open', target),
			otherLinearPage: isSamePage('https://linear.app/acme/issue/ACME-12', target),
			otherTabOfProject: isSamePage('https://linear.app/acme/project/roadmap-1a2b/issues', target),
			otherSite: isSamePage('https://example.com/', target),
			noUrl: isSamePage(undefined, target),
		}, { samePage: true, trailingSlash: true, noRedirect: true, otherQuery: false, otherLinearPage: false, otherTabOfProject: false, otherSite: false, noUrl: false });
	});

	test('opens pages with noRedirect so they stay in the browser', () => {
		assert.deepStrictEqual([
			toInBrowserUrl('https://linear.app/acme/project/roadmap-1a2b/overview'),
			toInBrowserUrl('https://linear.app/acme/view/all?layout=board#top'),
			toInBrowserUrl('https://linear.app/acme/inbox?noRedirect=0'),
		], [
			'https://linear.app/acme/project/roadmap-1a2b/overview?noRedirect=1',
			'https://linear.app/acme/view/all?layout=board&noRedirect=1#top',
			'https://linear.app/acme/inbox?noRedirect=1',
		]);
	});
});
