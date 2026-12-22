# Agent Dock

An editor part of its own, shown as the view `vsade.agentDock.view` in the view container `vsade.agentDock` (secondary side bar, `ViewContainerLocation.AuxiliaryBar`). It holds only agent tabs: terminals, Claude Code conversations (webview `claudeVSCodePanel`) and Codex conversations (custom editor `chatgpt.conversationEditor`). Its groups are locked and never preview, so files always open in the editor area and anything else that lands in the dock moves out. It can be split, its tabs line up with the editor area's tab bar, and it restores across reloads with terminals reconnecting.

Paths below are relative to `src/vs/workbench/contrib/vsade/`.

## UI Parts

| The owner says | What it is | Where |
|---|---|---|
| the dock | The editor part laid over the whole view, title included | `browser/agentDock/agentDockView.ts` (`AgentDockViewPane`), part created in `browser/agentDock/agentDockService.ts` (`createEditorPart`) |
| dock tab bar, dock buttons | `MenuId.EditorTitle` entries gated on the scoped context key `vsade.agentDockGroup`, in order: New Terminal (`-3`), New Claude Code (`-2`, `Codicon.claude`, orange through `vsade.agentDock.claudeCodeIconForeground`, `browser/agentDock/agentDockColors.ts`), New Codex (`-1`, `Codicon.openai`) | `browser/agentDock/agentDock.contribution.ts` |
| empty dock | `MenuId.ViewTitle` buttons (orders 1-3) and the welcome text with New Terminal / New Claude Code / New Codex links; only visible while the dock has no tab | `browser/agentDock/agentDock.contribution.ts` |
| selection badge, Drag to Agent | The `@` pill next to an editor or Markdown preview selection; dragging it drops a line reference on an agent tab | `browser/agentDock/agentDockSelectionBadge.ts` (editor), `extensions/markdown-language-features/preview-src/vsadeSelectionBadge.ts` (preview) |
| drop into a tab, drag a browser tab, drag a plan tab | Files, folders and selections dropped onto a dock tab become `@path` mentions (Claude Code), `add-context-file` messages (Codex) or paths/text (terminal); a tab of the integrated browser goes in as the URL of its page (see Browser Tabs); the tab of a Claude Code plan goes in as the plan's file (see Claude Code Plans) | `browser/agentDock/agentDockDropController.ts`, `common/agentDock/agentDockDrop.ts` |

## Commands

| Id | Title | Notes |
|---|---|---|
| `vsade.agentDock.toggle` | View: Toggle Agent Dock | Shows or hides; opens a Claude Code conversation if the dock has none. No default keybinding; meant for cmd+] in the user's keybindings. |
| `vsade.agentDock.focus` | Focus Agent Dock | |
| `vsade.agentDock.focusEditorArea` | Focus Editor Area | |
| `vsade.agentDock.newTerminal` | New Terminal in Agent Dock | View title + dock tab bar |
| `vsade.agentDock.newClaudeCode` | New Claude Code in Agent Dock | View title + dock tab bar. Runs `claude-vscode.editor.open` with the dock group's column, so it opens a new conversation in the dock. |
| `vsade.agentDock.newCodex` | New Codex in Agent Dock | View title + dock tab bar. Opens `openai-codex://route/extension/panel/new#vsade-<uuid>` with `override: 'chatgpt.conversationEditor'`. |
| `vsade.agentDock.insertSelection` | Insert Selection into Agent Dock | Editor or Markdown preview selection into the last active agent |

## Settings and Context Keys

- `vsade.agentDock.webviews` (default `["claudeVSCodePanel", "chatgpt.conversationEditor"]`): view types that belong in the dock.
- `vsade.agentDock.captureWebviews` (default `true`): move those panels into the dock wherever they open.
- `vsade.agentDock.selectionBadge` (`mouse` default, `always`, `off`).
- `vsade.agentDock.terminalSelectionDrop` (`reference` default, `text`).
- `vsade.agentDock.claudeCodePlansFolders` (default `["~/.claude/plans"]`): where the files of dragged plan tabs are looked for after Claude Code's own `plansDirectory`; `~` is the home folder, a relative path is relative to the first workspace folder.
- Colour `vsade.agentDock.claudeCodeIconForeground` (default `#D97757`, the Claude logo's orange; none in high contrast): the New Claude Code buttons in the dock, applied by a theming participant.
- Context keys: `vsade.agentDockGroup` (scoped to dock groups), `vsade.agentDock.available`, `vsade.agentDock.active`, `vsade.agentDock.activeEditorAreaGroupLast`, `vsade.agentDock.markdownPreviewFocus`.

## Commit References

A document opened by the Branch Changes view ([branch-changes.md](branch-changes.md)) is a `git:` resource whose query carries a `vsade` context (`common/gitResource.ts`). When it has `kind: 'commit'`, a file drop, a dragged diff tab or a line selection (badge or Insert Selection) inserts a commit reference instead of a path: `commit: a1b2c3d4, file = src/app/handlers.py lines: 10-18` (also `lines: 10`, or no lines for a whole file), and `commits: 0f1e2d3c^..a1b2c3d4, file = ...` for a range, where `context.oldest` is set and `ref` is the newest. Hashes are 8 characters, the path is relative to `context.root` with `/` separators, and the line numbers are those of the commit's document, so nothing is located in the working tree. `kind: 'base'` and no context behave as before (mapped to the working-tree file). The resolver is `resolveAgentDockDropResources` (`IAgentDockDropEntry`, `IAgentDockCommit`, `IAgentDockSelection.commit`), the formatters `getAgentDockCommitPath` / `formatAgentDockCommitReference` in `common/agentDock/agentDockDrop.ts`. Delivery: a terminal gets the text typed (`terminalSelectionDrop` = `text` still sends the selected text); Claude Code gets an `insert_at_mention` message whose text does not start with `@`, which its chat input inserts as is (checked in 2.1.325 and 2.1.337); Codex gets `{ type: 'codex-micro-insert-composer-text', text }` (`createCodexInsertComposerTextMessage`, checked in 26.1120.50957 and 26.1123.92249), which calls `insertTextAtSelection` in its composer, because `add-context-file` cannot carry free text.

Commits dragged from the History view of Branch Changes carry `application/vnd.code.vsade.commits` (`AGENT_DOCK_COMMITS_DATA_TRANSFER`, `{ newest, oldest? }`); the drop controller turns them into the payload `{ kind: 'commits' }`, inserted as the text `commit: a1b2c3d4` or `commits: 0f1e2d3c^..a1b2c3d4` (`formatAgentDockCommits`) the same way into all three kinds of tab (`AgentDockInsertService.insertText`).

## Browser Tabs

A tab of the integrated browser (`BrowserEditorInput`) dragged onto a dock tab inserts the URL of the page it shows, as text followed by a space, the same way as dragged commits (`AgentDockInsertPayload` `{ kind: 'links' }`, `AgentDockInsertService.insertText`): typed into a terminal, `insert_at_mention` for Claude Code, `codex-micro-insert-composer-text` for Codex. Only `http:` and `https:` pages are links; a `file:` page goes in as its file, like a dropped file, and `about:blank` or any other page inserts nothing (`resolveAgentDockBrowserUrl`, `formatAgentDockLinks` in `common/agentDock/agentDockDrop.ts`). Several tabs dragged together insert their files first, then their links once each. A browser tab dragged from another window carries its URL in `options.viewState` of its editor drop data (`override` `workbench.editor.browser`). The overlay hint reads "Drop to insert the link" when only browser tabs are dragged. Only tabs of the dock take the drop: a terminal of the bottom panel keeps upstream's handling, which ignores browser tabs.

## Claude Code Plans

When a plan is ready, the Claude Code extension shows it in a webview panel of view type `claudePlanPreview` (in the editor area: it is not a dock editor). Dragging that tab onto a dock tab inserts the plan's Markdown file as a dropped file does. The extension never gives the panel the file's path, only the rendered plan and a title: the plan's heading (its first non-blank line when that is a `# ` heading of at most 200 characters), cut to 30 characters at a word with `…` when longer, or `Claude’s Plan` without a heading (checked in 2.1.353). The plans folders are the `plansDirectory` of the Claude Code settings (the first of `.claude/settings.local.json` and `.claude/settings.json` of the first workspace folder, then `~/.claude/settings.json`, that sets it; relative to the workspace folder, `getClaudeCodePlansDirectory`), then `vsade.agentDock.claudeCodePlansFolders`. So `AgentDockClaudePlanResolver` (`browser/agentDock/agentDockClaudePlanResolver.ts`) takes the `.md` files of the plans folders, the most recently changed first (at most 200), reads their first 4 KB and returns the first whose heading matches the tab's title (`matchesClaudeCodePlanTitle` in `common/agentDock/agentDockClaudePlan.ts`; a cut title matches a heading that starts with it). Two plans whose headings share the same first 30 characters resolve to the newer one. A plan with no matching file shows "Could not find the file of the plan ..." and inserts nothing. The drop's data is read before the first `await` of `resolvePayloads`, and the files are looked for after. A plan tab dragged from another window is not handled: its drag data has neither title nor file.

## Files

- `browser/agentDock/agentDock.contribution.ts`: view container, view, welcome, settings, actions, workbench contributions.
- `browser/agentDock/agentDockService.ts`: `IAgentDockService`; creates and locks the part, moves panels in and editors out, persists state, `openClaudeCode()` / `openCodex()`.
- `browser/agentDock/agentDockOpenWith.ts`: keeps Codex tabs in the dock when the extension reopens them through `vscode.openWith`.
- `browser/agentDock/agentDockInsertService.ts`: inserts references into a terminal, Claude Code or Codex.
- `browser/agentDock/agentDockPreviewSelection.ts`, `agentDockPreviewDrag.ts`: Markdown preview selection and drag (shared with Copy Original Text).
- `common/agentDock/agentDock.ts`: ids, context keys, Claude/Codex constants, `isAgentDockEditor`, `isAgentDockWebview`.
- `common/agentDock/agentDockDrop.ts`, `common/agentDock/agentDockPreview.ts`: drop targets, message builders, preview message protocol.
- `common/agentDock/agentDockClaudePlan.ts`, `browser/agentDock/agentDockClaudePlanResolver.ts`: the plan tab of Claude Code, its title rule and the lookup of its file.
- `browser/agentDock/media/agentDock.css`, `browser/agentDock/media/agentDockSelectionBadge.css`.
- `browser/scmRepositories/scmFolderDragAndDrop.ts`: `wrapVsadeScmDragAndDrop` makes folders of the Source Control tree draggable like Explorer folders (upstream drags only changed files), so they drop into a dock tab as a folder.

## Upstream Patch Points

- `extensions/markdown-language-features/preview-src/index.ts`: two `FORK:` hunks that start `startVsadeSelectionBadge` in the preview.
- `src/vs/workbench/contrib/scm/browser/scmViewPane.ts`: two `FORK:` hunks (import, and `dnd: wrapVsadeScmDragAndDrop(...)` where the tree is built).
- Shared by every core feature: the `FORK:` import in `src/vs/workbench/workbench.common.main.ts` and the ledger line for `build/lib/i18n.resources.json`.

## External Dependencies

- Claude Code extension: webview view type `claudeVSCodePanel`, command `claude-vscode.editor.open` (takes a column). Its own `editor/title` button (`claude-vscode.editor.openLast`, the orange logo) shows in every editor title bar; the owner hides it with right-click > Hide and uses the dock's button instead.
- Claude Code plans: webview view type `claudePlanPreview` and the title rule above; plan files in `~/.claude/plans` (`<slug>-of-<session id>.md`).
- Codex extension: custom editor `chatgpt.conversationEditor`, `openai-codex:` URIs, and an `add-context-file` message shape pinned to Codex 26.1120.50957 (`createCodexAddContextFileMessage`). Its own `editor/title` button (`chatgpt.openSidebar`) opens its sidebar, which replaces the dock.
- Neither extension is detected up front: the buttons always show, and a click without the extension shows "Could not open ...".

## Tests

`test/common/agentDock/agentDock.test.ts` (editor classification), `agentDockDrop.test.ts` (drop targets and messages), `agentDockPreview.test.ts` (line ranges, message parsing), `agentDockClaudePlan.test.ts` (plan tab, heading, title matching, `plansDirectory`, plans folders), `test/browser/scmRepositories/scmFolderDragAndDrop.test.ts` (resources of a Source Control drag). No tests for actions, menus or the service.
