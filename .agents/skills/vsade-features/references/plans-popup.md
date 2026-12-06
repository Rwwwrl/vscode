# Plans Popup

A `$(checklist) Plans` entry on the left of the status bar opens a small file tree of the folders where Claude Code and the task-context skill keep plans, floating above the status bar over whatever side bar, panel or editor is showing. It exists so that a plan can be opened while the Source Control or Branch Changes view stays in the side bar, without switching to the Explorer.

Paths below are relative to `src/vs/workbench/contrib/vsade/`.

## Setting

| Setting | Default | Effect |
|---|---|---|
| `vsade.plans.folders` | `["plans", ".claude/task-contexts", ".claude/task-plans"]` | The folders shown, one root each. Resource scope, so a project can override it in `.vscode/settings.json`. A relative path is resolved against each workspace folder and, when the workspace folder is a git worktree (its `.git` file reads `gitdir: <main>/.git/worktrees/<name>`), against the main checkout too, where task-context keeps its store. Absolute and `~` paths are accepted. Missing folders are left out; read each time the popup opens. |

## Commands

| Id | Title | Keys |
|---|---|---|
| `vsade.plans.toggle` | View: Toggle Plans Popup | Status bar entry, Command Palette; no default keybinding |
| `vsade.plans.close` | Close Plans Popup | Escape while the popup has the focus (after the tree's find widget is closed) |
| `vsade.plans.delete` | Delete File in Plans Popup | Cmd+Backspace (Delete elsewhere) on the focused row; also the trash button of a hovered or focused row |

Context key `vsade.plans.popupFocused`: set in the popup's scoped context.

## Behavior

- Rows look like the Explorer (`ResourceLabels`, the file icon theme's file and folder icons, folders first then by name). Roots are labelled with the configured path, plus the folder name when two roots share a path (worktree and main checkout).
- Click or Enter opens a file as a **pinned** tab (never a preview) with `preserveFocus`, so the popup stays open; Cmd/Ctrl/Alt+click opens to the side. Folders expand in place.
- Closes on Escape, a click outside, focus moving elsewhere, or a second click on the status bar entry. A confirmation dialog does not close it.
- Delete confirms, then moves to the Trash through `IWorkingCopyFileService.delete` (folders recursively). Roots cannot be deleted.
- While open, each listed folder has a correlated non-recursive watcher; changes refresh the tree. Expanded folders and focus are kept in memory for the next open.

## How It Works

- `PlansPopupService` (`browser/plans/plansPopup.ts`) shows the popup with `IContextViewService.showContextView`, anchored `ABOVE` the status bar item, found with `getElementById(vsade.plans.statusEntry)` like upstream's `folderLocationStatusBar.ts`; without a visible entry it anchors at the bottom left. The tree is a `WorkbenchAsyncDataTree` built like the breadcrumbs file picker.
- `PlansRootResolver` (`browser/plans/plansRoots.ts`) turns the setting into existing root folders. Pure helpers (worktree `.git` parsing, root labels, setting reading) are in `common/plans/plans.ts`.

## Files

`common/plans/plans.ts`, `browser/plans/` (`plans.contribution.ts`, `plansPopup.ts`, `plansRoots.ts`, `media/plans.css`), test `test/common/plans/plans.test.ts`. No upstream patch points.
