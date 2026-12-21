# Linear Button

A Linear icon in the title bar, right after the globe of the integrated browser (`OpenOrListBrowsersAction`, order 10). A click opens the page in `vsade.linear.url` in the integrated browser. The command is `vsade.linear.open` ("Open Linear"), also in the Command Palette.

Paths below are relative to `src/vs/workbench/contrib/vsade/`.

## Setting

| Id | Default | Effect |
|---|---|---|
| `vsade.linear.url` | `""` | The Linear page to open, usually a project. Empty: no button. Window scope, so it goes in a folder's `.vscode/settings.json` and each worktree has its own. |

## Desktop App Handoff

A Linear page that loads in a browser hands itself to a running Linear desktop app (over `127.0.0.1:44450`) and shows only "Link opened in the Linear app". It does so when the account preference Open in desktop app is on, and always while nobody is signed in in that browser. A `noRedirect` query parameter skips the handoff, so the button opens `<vsade.linear.url>?noRedirect=1`. Links clicked inside Linear are not handed off. Linear's own "Open here instead" button could not be clicked in the integrated browser (cause not found).

## Tab Reuse

- A browser tab whose URL is exactly the setting's (a trailing slash and `noRedirect` aside) is revealed where it is, the most recently active one first. Nothing else is normalized.
- A Linear tab on another page (an issue, another tab of the project) is never reused or navigated; a new tab opens instead, where `workbench.browser.newTabPlacement` puts new tabs (`BrowserViewCommandId.Open`).
- The setting holds a full page address such as `.../project/<slug>/issues`: Linear redirects a bare project URL to `.../overview`, and a URL that redirects never matches a tab, so every click would open a new one.

## Files

- `browser/linear/linear.contribution.ts`: the setting and the action.
- `browser/linear/media/linear.css`: the icon, `codicon-vsade-linear`: Linear's app icon (the white mark from Simple Icons on a black rounded square) inlined as a CSS background, the same in every theme. Not an SVG file: packaged builds ship only the SVG files listed in `build/next/resources.ts`, so a file icon is blank after `just build`.
- `common/linear/linear.ts`: ids and `isSamePage`.

## Upstream Patch Points

None.

## Tests

`test/common/linear/linear.test.ts`.
