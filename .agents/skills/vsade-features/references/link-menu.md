# Link Menu

A left click on an http(s) link in an extension's webview (Claude Code, Codex, any other panel), a Markdown preview or a terminal (also the `claude` CLI) shows a menu at the pointer: Open in Default Browser, Open in Integrated Browser (the "ADE browser"), other openers that extensions register, and Copy Link. Escape opens nothing. A choice applies to that click only, nothing is remembered.

In terminals Cmd+Click opens the default browser and Shift+Cmd+Click the integrated browser, both without the menu.

Paths below are relative to `src/vs/workbench/contrib/vsade/`.

## Setting

| Id | Default | Effect |
|---|---|---|
| `vsade.linkMenu.enabled` | `true` | Off: upstream behavior. A click in a webview opens the link directly, a terminal needs Cmd+Click. |

## How It Works

- Webviews: a clicked link arrives through `IWebview.onDidClickLink`, and `MainThreadWebviews` passes it to `IOpenerService.open`. `LinkMenuContribution` notes the click, and as an external opener (`IOpenerService.registerExternalOpener`) it shows the menu only for noted links. Links that an extension opens by itself (`vscode.env.openExternal`, sign-in pages) never get a menu. The menu position comes from `webviewMouseActivityEvent`, which webviews send in screen coordinates.
- Order: external openers are asked in the order of registration, so the contribution is registered in `BlockStartup`, before upstream's `ExternalUriOpenerService` exists. Otherwise links assigned by `workbench.externalUriOpeners` or `workbench.browser.openLocalhostLinks` would open without the menu. With them, the assigned browser is the first entry.
- Terminals: `TerminalLinkManager` calls `handleTerminalLinkClick` before it checks the link modifier (`editor.multiCursorModifier`, Cmd by default on macOS). This covers URLs found in the text and links printed with OSC 8. File links, the link quick pick and the Follow Link hover stay upstream's.
- The entries are upstream's `IExternalUriOpenerService.getLinkHandlers`. Choosing one opens the link with that opener's id and the options of the original call, so the trusted domains prompt works as before.

## Limits

- Double-clicking a word of a URL in a terminal shows the menu on the first click. Dragging over it selects text.
- After the menu closes, a second click in the same terminal cell can do nothing: xterm.js looks for a link again only when the pointer enters another cell.
- Links in text editors (Cmd+Click) and in the rich Markdown editor are not covered.
- Cmd+Click and Shift+Cmd+Click work in terminals only: the webview host does not report the modifiers of a click.
- The right-click menu of a link in Claude Code belongs to the extension. Its old look has only Copy Link; with `claudeCode.newLook` on it also has Open in Integrated Browser.

## Files

- `browser/linkMenu/linkMenu.contribution.ts`: the setting and `LinkMenuContribution` (webviews).
- `browser/linkMenu/linkMenu.ts`: `showLinkMenu`, the menu itself.
- `browser/linkMenu/terminalLinkClick.ts`: `handleTerminalLinkClick`.
- `common/linkMenu/linkMenu.ts`: `getTerminalLinkClickAction`, `PendingLinkClicks`, `toClientPoint`.

## Upstream Patch Points

- `contrib/terminalContrib/links/browser/terminalLinkManager.ts`: an import and an early return before each of the two link modifier checks (`linkHandler.activate` and `_setupLinkDetector`).

## Tests

`test/common/linkMenu/linkMenu.test.ts`.
