# Source Control Repositories

Three changes to the repository headers of the Source Control view, for windows with several repositories (a superproject with nested submodules and repositories, each one possibly a git worktree):

- **Repository order**: `vsade.scm.repositories.order` lists repository names; the Source Control and Repositories views show only those, in that order. Empty list, or no open repository in it: upstream behaviour (all repositories, upstream order), so a list left in user settings never empties an unrelated project.
- **Worktree repository name**: a git worktree opened as the workspace folder is named after its repository (`app.cvat.ai`) instead of the worktree folder (`add-transfer-ownership-action-item`). The order list matches this name.
- **Compact header**: a git repository header shows the branch name right after the repository name (click to check out), with no repository icon, no branch icon and no sync status (`1↓ 1↑`); the rest of the toolbar (menu actions, `...`) stays.

## Settings

| Setting | Default | Effect |
|---|---|---|
| `vsade.scm.repositories.order` | `[]` | Names of the repositories to show, in order. Live. |
| `vsade.scm.repositories.worktreeRepositoryName` | `true` | Worktree name rule above. Live. |
| `vsade.scm.repositories.compactHeader` | `true` | Compact header in the Source Control view (not the Repositories view). Needs a window reload. |

## How It Works

- `VsadeSCMViewService` (`browser/scmRepositories/vsadeScmViewService.ts`) subclasses upstream `SCMViewService` and replaces it through `registerSingleton` (last wins). It hands `super` a `VsadeFilteredSCMService` instead of the real `ISCMService`, so the upstream model only ever sees listed repositories and its selection, focus and persisted state stay consistent. It sorts `repositories`/`visibleRepositories` by list position and calls `toggleSortKey(<current key>)` when only the order changed, to make the views refresh.
- `VsadeFilteredSCMService` (`filteredScmService.ts`) wraps the real service and fires add/remove as the list changes and as names resolve: the git extension sends a worktree's repository name (`provider.activeRepositoryName`) after registering the repository.
- Name rule: `activeRepositoryName` only for a repository whose root is a workspace folder, otherwise `provider.name` (the folder name). Upstream's `activeRepositoryName` is the parent folder of the git common dir, which is `modules` for a worktree of a submodule, so it is not used for nested repositories. A submodule worktree opened directly as the window root would be named `modules` (known limit).
- Compact header: `renderVsadeRepositoryHeader` (`repositoryHeader.ts`) inserts `.vsade-scm-branch` after the label of the `.scm-provider` header, an `ActionBar` holding the first status bar command of a `git` provider (the branch) with its `$(icon)` stripped from the title; `getVsadeToolbarStatusBarCommands` drops all status bar commands (branch and sync) from the toolbar; CSS hides the repository icon and lets the branch truncate before the name. The on/off flag lives in `common/scmRepositories/scmRepositories.ts`, set once by the view service.
- The new name shows in the Source Control and Repositories views only, not in the repository quick pick or the Graph view picker.

## Files

`src/vs/workbench/contrib/vsade/common/scmRepositories/scmRepositories.ts`, `src/vs/workbench/contrib/vsade/browser/scmRepositories/` (`scmRepositories.contribution.ts`, `vsadeScmViewService.ts`, `filteredScmService.ts`, `repositoryHeader.ts`, `media/scmRepositories.css`).

## Upstream Patch Points

- `src/vs/workbench/contrib/scm/browser/scmRepositoryRenderer.ts`: import, the `renderVsadeRepositoryHeader` call after `setLabel`, and the `commands` line of the status bar autorun; one `FORK:` hunk each.

## Tests

`src/vs/workbench/contrib/vsade/test/common/scmRepositories/scmRepositories.test.ts` (ranking, no-match guard) and `test/browser/scmRepositories/filteredScmService.test.ts` (admission as repositories, names and the setting change).
