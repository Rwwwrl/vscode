# Terminal Button

A terminal icon in the title bar ("New Terminal"), right after the globe of the integrated browser (order 10) and the [Linear button](linear.md) (order 11). Every click opens a new terminal as a tab of the editor area and focuses it.

- It is only a `MenuId.TitleBar` item for upstream's `workbench.action.createTerminalEditor`; the fork adds no command and no setting. It is hidden where terminals cannot run (`terminalProcessSupported`).
- The terminal starts in the workspace folder, or in `terminal.integrated.cwd` when that is set. With several folders it is the last active one, without a picker.

## Files

`src/vs/workbench/contrib/vsade/browser/terminalButton/terminalButton.contribution.ts`.

## Upstream Patch Points

None.
