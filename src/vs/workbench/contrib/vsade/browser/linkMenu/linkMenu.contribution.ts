/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { getZoomFactor } from '../../../../../base/browser/browser.js';
import { addDisposableListener, getActiveElement, getActiveWindow, isHTMLElement, onDidRegisterWindow } from '../../../../../base/browser/dom.js';
import { mainWindow } from '../../../../../base/browser/window.js';
import { Event } from '../../../../../base/common/event.js';
import { Disposable, DisposableMap, DisposableStore } from '../../../../../base/common/lifecycle.js';
import { localize } from '../../../../../nls.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { IExternalOpener, IExternalUriOpenContext, IOpenerService } from '../../../../../platform/opener/common/opener.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../../common/contributions.js';
import { IWebview, IWebviewService } from '../../../webview/browser/webview.js';
import { WebviewMouseActivity, webviewMouseActivityEvent } from '../../../webview/common/webview.js';
import { isWebLink, LINK_MENU_ENABLED_SETTING, PendingLinkClicks, toClientPoint } from '../../common/linkMenu/linkMenu.js';
import { showLinkMenu } from './linkMenu.js';

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'vsade.linkMenu',
	title: localize('linkMenuConfigurationTitle', "Link Menu"),
	type: 'object',
	properties: {
		[LINK_MENU_ENABLED_SETTING]: {
			type: 'boolean',
			default: true,
			scope: ConfigurationScope.WINDOW,
			markdownDescription: localize('linkMenu.enabled', "Controls whether clicking a web link in an extension's webview (such as a Claude Code conversation), a Markdown preview or a terminal shows a menu to open it in the default browser or in the integrated browser, or to copy it. In a terminal, a click with the modifier key that opens links goes to the default browser, and to the integrated browser when Shift is held too."),
		},
	},
});

/**
 * Shows a menu with the ways to open a web link when it is clicked in a webview. Webviews hand their
 * links to the opener service, which asks this external opener before it opens the default browser.
 */
class LinkMenuContribution extends Disposable implements IWorkbenchContribution, IExternalOpener {

	static readonly ID = 'workbench.contrib.vsade.linkMenu';

	private readonly webviewListeners = this._register(new DisposableMap<IWebview, DisposableStore>());
	private readonly pendingClicks = new PendingLinkClicks();
	private lastPointer: { readonly position: WebviewMouseActivity; readonly window: Window } | undefined;

	constructor(
		@IOpenerService openerService: IOpenerService,
		@IWebviewService webviewService: IWebviewService,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
	) {
		super();

		for (const webview of webviewService.webviews) {
			this.trackLinkClicks(webview);
		}
		// There is no event for new webviews, but a webview gets the focus before a link in it is clicked
		this._register(webviewService.onDidChangeActiveWebview(webview => {
			if (webview) {
				this.trackLinkClicks(webview);
			}
		}));

		this._register(Event.runAndSubscribe(onDidRegisterWindow, ({ window, disposables }) => {
			disposables.add(addDisposableListener(window, webviewMouseActivityEvent, (e: CustomEvent<WebviewMouseActivity>) => {
				this.lastPointer = { position: e.detail, window };
			}));
		}, { window: mainWindow, disposables: this._store }));

		this._register(openerService.registerExternalOpener(this));
	}

	private trackLinkClicks(webview: IWebview): void {
		if (this.webviewListeners.has(webview)) {
			return;
		}
		const store = new DisposableStore();
		this.webviewListeners.set(webview, store);
		store.add(webview.onDidClickLink(href => {
			if (isWebLink(href)) {
				this.pendingClicks.note(href, Date.now());
			}
		}));
		store.add(webview.onDidDispose(() => this.webviewListeners.deleteAndDispose(webview)));
	}

	async openExternal(_href: string, ctx: IExternalUriOpenContext & { preferredOpenerId?: string }): Promise<boolean> {
		// A preferred opener means that the choice was made, also when it was made in this menu
		if (ctx.preferredOpenerId || !this.pendingClicks.take(ctx.sourceHref, Date.now())) {
			return false;
		}
		if (!this.configurationService.getValue<boolean>(LINK_MENU_ENABLED_SETTING)) {
			return false;
		}

		// The options of the open call that MainThreadWebviews made for this click
		return this.instantiationService.invokeFunction(showLinkMenu, ctx.sourceHref, this.getAnchor(), { fromUserGesture: true, fromWorkspace: true });
	}

	/** The pointer, or the focused webview when the pointer has not moved over a webview of the window. */
	private getAnchor(): HTMLElement | { x: number; y: number } {
		const targetWindow = getActiveWindow();
		if (this.lastPointer?.window === targetWindow) {
			const { screenX, screenY } = this.lastPointer.position;
			const zoomFactor = getZoomFactor(targetWindow);
			// A native title bar is part of the outer height only
			const titleBarHeight = Math.max(0, targetWindow.outerHeight - targetWindow.innerHeight * zoomFactor);
			return toClientPoint({ x: screenX, y: screenY }, { x: targetWindow.screenX, y: targetWindow.screenY + titleBarHeight }, zoomFactor);
		}
		const activeElement = getActiveElement();
		return isHTMLElement(activeElement) ? activeElement : targetWindow.document.body;
	}
}

// External openers are asked in the order of their registration. The menu has to come before upstream's
// ExternalUriOpenerService, which the integrated browser creates in this phase too, or links that
// `workbench.externalUriOpeners` or `workbench.browser.openLocalhostLinks` assign would skip the menu.
registerWorkbenchContribution2(LinkMenuContribution.ID, LinkMenuContribution, WorkbenchPhase.BlockStartup);
