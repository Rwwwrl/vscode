# Source Control Repositories

Changes to the repository headers of the Source Control view and to the Graph view (the commits panel), for windows with several repositories (a superproject with nested submodules and repositories, each one possibly a git worktree):

- **Repository order**: `vsade.scm.repositories.order` lists repository names; the Source Control and Repositories views show only those, in that order. Empty list, or no open repository in it: upstream behaviour (all repositories, upstream order), so a list left in user settings never empties an unrelated project.
- **Worktree repository name**: a git worktree opened as the workspace folder is named after its repository (`app.cvat.ai`) instead of the worktree folder (`add-transfer-ownership-action-item`). The order list matches this name.
- **Compact header**: a git repository header shows the branch name right after the repository name (click to check out), with no repository icon, no branch icon and no sync status (`1↓ 1↑`); the rest of the toolbar (menu actions, `...`) stays.
- **Graph repository name**: the Graph view's repository picker (button, tooltip and quick pick) uses the same name as the Source Control view.
- **Dim other commits**: the Graph view dims the subject, author and badges of every commit that is not on the current branch, so the branch's own commits stand out. A branch commit is reachable from the current branch or its remote and not from the base branch (`historyItemBaseRef`, e.g. `origin/develop`). With no base branch, or the base or branch tip not among the loaded commits, nothing is dimmed. Hover, selection and focus undim a row; graph lanes are never dimmed.
- **Graph toolbar icons** (Go to Current, Fetch, Pull, Push, Refresh) are hidden with upstream's right-click "Hide '…'" on the Graph toolbar, saved per profile; no fork code.

## Settings

| Setting | Default | Effect |
|---|---|---|
| `vsade.scm.repositories.order` | `[]` | Names of the repositories to show, in order. Live. |
| `vsade.scm.repositories.worktreeRepositoryName` | `true` | Worktree name rule above. Live. |
| `vsade.scm.repositories.compactHeader` | `true` | Compact header in the Source Control view (not the Repositories view). Needs a window reload. |
| `vsade.scm.graph.dimOtherCommits` | `true` | Dim other commits in the Graph view. Applies when the graph refreshes. |

## How It Works

- `VsadeSCMViewService` (`browser/scmRepositories/vsadeScmViewService.ts`) subclasses upstream `SCMViewService` and replaces it through `registerSingleton` (last wins). It hands `super` a `VsadeFilteredSCMService` instead of the real `ISCMService`, so the upstream model only ever sees listed repositories and its selection, focus and persisted state stay consistent. It sorts `repositories`/`visibleRepositories` by list position and calls `toggleSortKey(<current key>)` when only the order changed, to make the views refresh.
- `VsadeFilteredSCMService` (`filteredScmService.ts`) wraps the real service and fires add/remove as the list changes and as names resolve: the git extension sends a worktree's repository name (`provider.activeRepositoryName`) after registering the repository.
- Name rule: `activeRepositoryName` only for a repository whose root is a workspace folder, otherwise `provider.name` (the folder name). Upstream's `activeRepositoryName` is the parent folder of the git common dir, which is `modules` for a worktree of a submodule, so it is not used for nested repositories. A submodule worktree opened directly as the window root would be named `modules` (known limit).
- Compact header: `renderVsadeRepositoryHeader` (`repositoryHeader.ts`) inserts `.vsade-scm-branch` after the label of the `.scm-provider` header, an `ActionBar` holding the first status bar command of a `git` provider (the branch) with its `$(icon)` stripped from the title; `getVsadeToolbarStatusBarCommands` drops all status bar commands (branch and sync) from the toolbar; CSS hides the repository icon and lets the branch truncate before the name. The on/off flag lives in `common/scmRepositories/scmRepositories.ts`, set once by the view service.
- The new name shows in the Source Control and Repositories views and the Graph view picker (through `getVsadeRepositoryName`, a module-level resolver the view service registers), not in the repository quick pick. The Graph picker label is computed when the toolbar renders, so a name the git extension sends later shows after the next toolbar refresh.
- Dim other commits: `markVsadeBranchHistoryItems` (`common/scmGraph/scmGraph.ts`) runs over the whole list each time `SCMHistoryViewModel` builds it (Load More included), computes `computeVsadeBranchHistoryItemIds` (two parent walks over the loaded commits) and records the other commits in a `WeakSet`; the renderer toggles `.vsade-scm-graph-other` on the row, styled in `browser/scmGraph/media/scmGraph.css`.

## Files

`src/vs/workbench/contrib/vsade/common/scmRepositories/scmRepositories.ts`, `src/vs/workbench/contrib/vsade/browser/scmRepositories/` (`scmRepositories.contribution.ts`, `vsadeScmViewService.ts`, `filteredScmService.ts`, `repositoryHeader.ts`, `media/scmRepositories.css`), `src/vs/workbench/contrib/vsade/common/scmGraph/scmGraph.ts`, `src/vs/workbench/contrib/vsade/browser/scmGraph/` (`scmGraph.contribution.ts`, `media/scmGraph.css`).

## Upstream Patch Points

- `src/vs/workbench/contrib/scm/browser/scmRepositoryRenderer.ts`: import, the `renderVsadeRepositoryHeader` call after `setLabel`, and the `commands` line of the status bar autorun; one `FORK:` hunk each.
- `src/vs/workbench/contrib/scm/browser/scmHistoryViewPane.ts`: imports; the repository name in `SCMRepositoryActionViewItem` (label, tooltip) and `RepositoryPicker`; `markVsadeBranchHistoryItems` after the view models are built in `SCMHistoryViewModel`; the `.vsade-scm-graph-other` toggle in `HistoryItemRenderer.renderElement`.

## Tests

`src/vs/workbench/contrib/vsade/test/common/scmRepositories/scmRepositories.test.ts` (ranking, no-match guard) and `test/browser/scmRepositories/filteredScmService.test.ts` (admission as repositories, names and the setting change), `test/common/scmGraph/scmGraph.test.ts` (branch commit walk).
