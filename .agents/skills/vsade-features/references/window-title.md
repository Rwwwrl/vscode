# Window Title Variable

`${vsadeProject}`, a variable for upstream's `window.title` setting. With `window.nativeTabs` on, the label of a macOS window tab is the window title, so it makes the tabs tell projects, worktrees and branches apart.

| Window | `${vsadeProject}` |
|---|---|
| Folder is a git worktree | `<repository>/<worktree folder>`, e.g. `acme-app/ui-ux`. The branch is left out on purpose: the worktree is enough to tell windows apart. |
| Any other git checkout | `<folder>/<branch>`, e.g. `acme-app/main` |
| Folder without git | The folder name |
| Multi-root or empty window | The workspace label |

The fork adds no setting and does not change the default title. The intended format is `"window.title": "${vsadeProject}"`.

## How It Works

- `VsadeWindowTitleContribution` binds the context key `vsade.windowTitle.project` and registers it with `ITitleService.registerVariables`, the seam upstream uses for `${activeRepositoryName}`.
- Upstream's `${activeRepositoryName}` and `${activeRepositoryBranchName}` are not used because they follow the active editor: opening a file of a submodule would rename the tab.
- The repository is the one with the deepest root that is the window's folder or contains it. It is looked up in the real `ISCMService`, so `vsade.scm.repositories.order` cannot hide it.
- The repository name of a worktree is `provider.activeRepositoryName`, which the git extension sets only for worktrees. For a worktree of a submodule it is `modules` (same limit as in [scm-repositories.md](scm-repositories.md)).

## Limits

- The git extension reads the repository again only while its window is focused, so the branch of a normal checkout switched from outside (a terminal, an agent) shows on a background tab once that tab is opened.
- An older build that does not know the variable shows only the app name with this format.
- No project icons: Electron has no API for an image in a native window tab. They would need a tab strip drawn by the fork or a native module.

## Files

`src/vs/workbench/contrib/vsade/common/windowTitle/windowTitle.ts`, `src/vs/workbench/contrib/vsade/browser/windowTitle/windowTitle.contribution.ts`.

## Upstream Patch Points

None.

## Tests

`src/vs/workbench/contrib/vsade/test/common/windowTitle/windowTitle.test.ts` (project label).
