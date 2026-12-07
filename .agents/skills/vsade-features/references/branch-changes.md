# Branch Changes

A side bar view container, **Branch Changes** (activity bar icon right after Source Control), that shows everything the current branch changed, like Zed's git panel:

- **Changes** pane (`Changes (N)`): every file changed on the branch, as one flat set like the Source Control Changes pane (list or tree, file icons, `A`/`M`/`D`/`R`/`U`/`!` badges, single click opens the diff, rows drag into the Agent Dock), with no staged/unstaged split and no stage, unstage or discard actions. The title description says what is shown: `vs <base>` for the whole branch, or the selected commit (`a1b2c3d4`) or range (`a1b2c3d4^..e5f6a7b8`). Right click: Open Changes, Open File.
- **History** pane (`History (N)`): the commits of the branch (HEAD down to, excluding, the merge base), newest first, two lines per row (subject; avatar, author, relative time, short hash), no graph lanes. Hover shows the commit like the Graph view. Right click: Open Changes, Copy Commit Hash. Rows drag into the Agent Dock as `commit: a1b2c3d4`, or `commits: 0f1e2d3c^..a1b2c3d4` for the range spanning the dragged (selected) commits; elsewhere they drop as that text.
- **Nothing selected**: Changes shows the changes from the merge base of the branch to the working tree: committed, staged, unstaged and untracked files, plus conflicts. Their diffs are `git:` file at the merge base ↔ the working tree file.
- **Commits selected**: Changes shows the changes of the selected commits only, diff from the parent of the oldest selected commit to the newest (both sides `git:` documents). A multi-selection is a contiguous range: selecting commits that are not next to each other selects every commit between them. The **All Branch Changes** row at the top of History (selected while no commit is), Escape, or **Show All Branch Changes** (History title) goes back to the whole branch. Enter or double-click opens all the changes of the selection in one multi-file diff tab.
- **Base**: the ref the branch is compared with. In order: the one picked with **Choose Base** for this branch (per repository and branch, workspace storage), the `vsade.branchChanges.base` setting, the base branch the git extension detects (`historyItemBaseRef`: git config `branch.<name>.vscode-merge-base`, then the reflog "Created from" branch's upstream, then the default branch of the default remote), then the branch's upstream (only unpushed work). With none of them, the Changes pane shows a **Choose Base** button. The git extension detects only remote branches, so a repository without remotes needs Choose Base.
- **Open All Changes** (Changes title): one multi-file diff tab of the shown changes that follows the commit selection live.
- **Dim committed lines**: in a diff of the whole branch (merge base ↔ working tree), lines changed by commits already on the branch are drawn with dimmer diff colors and lines changed by uncommitted edits keep the normal bright colors. Inline-mode deleted rows and the overview ruler are not dimmed per line.
- **Agent Dock commit references**: a file dragged from Changes, a diff tab dragged, or lines selected (badge, Insert Selection) in a diff of selected commits insert `commit: a1b2c3d4, file = path lines: 10-18` or `commits: 0f1e2d3c^..a1b2c3d4, file = path lines: 10-18` instead of a file reference; see [agent-dock.md](agent-dock.md). Whole-branch diffs insert plain file references, as their right side is the working tree file.

**Search Branch Changes in Multibuffer** (`vsade.multibuffer.searchBranchChanges`, the owner's `space g t`) text-searches only the files of the whole branch in a multibuffer, through `BranchChangesModel.readAllChanges()`; see the Search Scope of [multibuffer.md](multibuffer.md).

**Repository picker** (Choose Repository, `vsade.branchChanges.pickRepository`): with two or more git repositories (a superproject with submodules), both pane titles start with the name of the shown repository, like the Graph view's picker (and with its styles). Its quick pick lists **Auto** and then the git repositories of Source Control, in the order and under the names of `vsade.scm.repositories.order`. A picked repository stays shown, whatever is active in Source Control, and is remembered per workspace; Auto (the default) follows the active repository of Source Control (`ISCMViewService.activeRepository`), or the first git repository. A picked repository that is not open (submodules still being discovered, or left out of the order list) leaves the view on Auto until it opens. Everything that reads the active model follows the pick: both panes, the actions, Open All Changes and Search Branch Changes in Multibuffer.

## Commands

| Id | Title | Where |
|---|---|---|
| `vsade.branchChanges.pickBase` | Branch Changes: Choose Base... | both pane titles, welcome button |
| `vsade.branchChanges.refresh` | Branch Changes: Refresh | both pane titles |
| `vsade.branchChanges.setViewModeTree` / `.setViewModeList` | View as Tree / View as List | Changes title |
| `vsade.branchChanges.openAllChanges` | Open All Changes | Changes title |
| `vsade.branchChanges.clearCommitSelection` | Show All Branch Changes | History title, while commits are selected |
| `vsade.branchChanges.focusChanges` | Focus Branch Changes | palette |
| `vsade.branchChanges.pickRepository` | Branch Changes: Choose Repository... | both pane titles (repository name button, two or more repositories), palette |

## Settings, Context Keys, Storage

| Id | Kind | Meaning |
|---|---|---|
| `vsade.branchChanges.base` | setting, `''` | Base ref for every branch (`origin/main`, a branch, tag or commit); empty to detect. |
| `vsade.branchChanges.dimCommittedChanges` | setting, `true` | Dim committed lines in whole-branch diffs. |
| `vsade.branchChanges.viewMode` | context key + workspace storage | `list` or `tree`; the default comes from `scm.defaultViewMode`. |
| `vsade.branchChanges.hasCommitSelection` | context key | Commits are selected in History. |
| `vsade.branchChanges.state` | context key | `none`, `loading`, `noHistory`, `noBase`, `ready` (welcome content). |
| `vsade.branchChanges.repositoryCount` | context key | Git repositories the view can show; the picker shows above 1. |
| `vsade.branchChanges.repository` | workspace storage | Root URI of the picked repository; absent for Auto. |
| `vsade.branchChanges.baseOverrides` | workspace storage | `{ [repository root]: { [branch ref id]: base } }` from Choose Base. |

## How It Works

- **Shown repository** (`branchChangesService.ts`): `repositories` are the git repositories of `ISCMViewService.repositories` (filtered and ordered by the fork's view service); `activeModel` is the model of `resolveBranchChangesRepository` (`common/branchChanges/branchChanges.ts`: picked root, then the active repository, then the first). The picker button is `BranchChangesRepositoryActionViewItem` (`branchChangesRepositoryPicker.ts`), returned by `createActionViewItem` of both panes; it carries upstream's `scm-graph-repository-picker` class for its styles and names the repository with `getVsadeRepositoryName`.
- **Model** (`browser/branchChanges/branchChangesModel.ts`, one per git repository, owned by `IBranchChangesService` in `branchChangesService.ts`): observables `head`, `base`, `mergeBase`, `commits`, `selection`, `scope`, `changes`, `changesScope`, `state`, `isLoading`. It reads git only while `acquire()`d (visible panes, an open multi-diff editor) and catches up on the next acquire.
  - Branch: `historyProvider.resolveHistoryItemRefsCommonAncestor([headRev, base])` (git merge-base), then `provideHistoryItems({ historyItemRefs: [headRev], limit: { id: mergeBase } })` filtered by `getBranchCommits` (drops the merge base and what it merged, reusing `computeVsadeBranchHistoryItemIds` of the Graph dimming). Reloaded when the head, base or their revisions change.
  - Changes: through the workbench git service (`IGitService`, `browser/branchChanges/branchChangesGit.ts`, the only user): whole branch = `diffBetweenWithStats2(mergeBase)` (`git diff <mergeBase>`, renames) plus untracked and conflicted files from the repository state; commits = `diffBetweenWithStats(original, newest)` (three-dot, cached). Whole-branch changes reload 300 ms after `provider.onDidChangeResources`. `openRepository` of that service replaces the instance other callers hold, so an open repository is looked up first and no instance is kept.
- **Commit context in the URI**: `toGitResource(file, ref, context)` (`common/gitResource.ts`) adds a `vsade` key to the git extension's `git:` query (`{ path, ref, vsade: { kind, root, oldest? } }`), which the git extension ignores; `parseGitResource` returns it as `context`. `kind: 'commit'` on both sides of commit diffs (`oldest` on the newest side of a range), `kind: 'base'` on the merge-base side of whole-branch diffs. The Agent Dock and the dim colors read it, so they work in any editor showing those documents, also after a reload. A missing side of a diff (added or deleted file) is the file in the empty tree (empty document), so a new file shows as all added.
- **Changes pane** (`branchChangesChangesView.ts`): `WorkbenchCompressibleObjectTree` with `ResourceTree` in tree mode (`scm.compactFolders`), `ResourceLabels`; rows are labelled with `toBranchChangeLabelResource` (the file with `?vsade-branch-change=<status>`) so `BranchChangesDecorations` (`branchChangesDecorations.ts`) gives the branch status letter and color (the git extension's `gitDecoration.*` colors), not the working tree one. Drag: `fillEditorsDragData` with `getBranchChangeDragResource` (modified side, or original side of a deleted file), like `scmFolderDragAndDrop.ts`.
- **History pane** (`branchChangesHistoryView.ts`): `WorkbenchList<ISCMHistoryItem>`, selection synced both ways with `model.selection` (`resolveCommitSelection` widens), hover from upstream's `toHistoryItemHoverContent`; `CommitDragAndDrop` sets `AGENT_DOCK_COMMITS_DATA_TRANSFER` (`application/vnd.code.vsade.commits`, `{ newest, oldest? }`) and the text.
- **Multi-diff** (`branchChangesMultiDiff.ts`): an `IMultiDiffSourceResolver` for `vsade-branch-changes:` sources (one per repository root) with live `resources` and label.
- **Dim colors** (`branchChangesDiffDim.ts`, pure part `common/branchChanges/branchChangesDiffDim.ts`): a diff editor contribution (`vsade.branchChanges.diffDim`) active when the original is a `kind: 'base'` document and the modified one a `file:`. It diffs `git:` HEAD ↔ the file with the editor worker; `classifyBranchDiff` marks the uncommitted lines; the class `vsade-branch-changes-dim` on `.monaco-diff-editor` dims the stock `line-*`, `char-*`, `gutter-*` decorations of lines without the `vsade-branch-changes-bright` marker decoration (`:has()` selectors, `color-mix` at 40%).

## Files

`src/vs/workbench/contrib/vsade/common/gitResource.ts`, `src/vs/workbench/contrib/vsade/common/branchChanges/` (`branchChanges.ts`, `branchChangesDiffDim.ts`), `src/vs/workbench/contrib/vsade/browser/branchChanges/` (`branchChanges.contribution.ts`, `branchChangesActions.ts`, `branchChangesService.ts`, `branchChangesRepositoryPicker.ts`, `branchChangesModel.ts`, `branchChangesGit.ts`, `branchChangesOpen.ts`, `branchChangesChangesView.ts`, `branchChangesHistoryView.ts`, `branchChangesDecorations.ts`, `branchChangesMultiDiff.ts`, `branchChangesDiffDim.ts`, `media/*.css`).

## Upstream Patch Points

None.

## Tests

`src/vs/workbench/contrib/vsade/test/common/branchChanges/branchChanges.test.ts`, `branchChangesDiffDim.test.ts`, `test/browser/branchChanges/branchChangesModel.test.ts`, `test/common/gitResource.test.ts`, and the `Commits` suite of `test/common/agentDock/agentDockDrop.test.ts`.
