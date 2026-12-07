# File Filter

An input on top of three views that shows only the files whose path matches it, like the filter of nvim tree plugins (and Orca's explorer):

- **Explorer**: the whole workspace is searched, so files in folders never opened show too. Clearing the input brings back the tree as it was (expanded folders, scroll).
- **Source Control** (`workbench.scm`): resources, tree-mode folders and resource groups without a matching file are hidden; repository headers, the commit input and action buttons stay.
- **Branch Changes → Changes**: only matching changes of every shown repository (a rename matches by either path); a repository without matches loses its row; "No matching changes" when none do. The title count, Open All Changes and Search Branch Changes in Multibuffer still use every change.

## Matching

- The path is relative to the workspace folder that holds the file (else the repository root).
- Terms are separated by spaces and must all match, case-insensitive: `cvat/engine`, `billing settings`. A term starting with `!` excludes the paths that contain it: `cvat/engine !tests`. `\` and a leading `./` are normalized.
- Substring by default. The toggle in the input (`$(search-fuzzy)`, Fuzzy Match) makes included terms match fzf-style (characters in order with gaps, `fuzzyContains`); exclusions stay substrings.
- Text and toggle are remembered per view in workspace storage (`vsade.fileFilter.<view id>`).
- Keys in the input: Escape clears it (empty: focuses the tree), Enter or Down applies at once and focuses the tree.

## Folding

In all three views (tree mode), a filter opens only the folders it names and the folders on the way to them; every other folder that holds matches is shown collapsed (and opening it shows its subfolders collapsed). A folder is named when an included term, or the folder part of a term (`engine` of `engine/models`), is first contained in the path at that folder (`isFileFilterNamedFolder`): `cvat/engine` opens `cvat` and `cvat/engine`, `cvat/eng` too, `billing` opens every `billing` folder, and a term that only matches file names (`models.py`) opens nothing. Folders are set when the query changes; after that the user's folding stays (Source Control and Branch Changes) until the next query. Clearing the filter opens every folder again in Source Control and Branch Changes (their default).

## Settings, Commands, Context Keys

| Id | Kind | Meaning |
|---|---|---|
| `vsade.fileFilter.enabled` | setting, `true` | Shows the inputs; off gives the views their whole height back and filters nothing. |
| `vsade.fileFilter.focus` | command, Focus File Filter | The filter of the focused view, else opens the Explorer and focuses its filter. No default keybinding. |
| `vsade.fileFilter.clear` | command, Clear File Filter | Clears the filter of the focused view. |
| `vsade.fileFilter.inputFocus` | context key | The focus is in a filter input. |
| `vsade.fileFilter.view` / `vsade.fileFilter.active` | context keys (view scope) | The view has a filter input / the input has text. |

## How It Works

- `FileFilterWidget` (`browser/fileFilter/fileFilterWidget.ts`): `InputBox` with a `ToggleActionViewItem` and a clear action; exposes `query` (observable, `undefined` when nothing filters), debounced 150 ms. The toggle sets `checked` on its action without running it, so the widget listens to the action's `onDidChange`. A module-level set lets the commands find the widget of the focused view.
- Pure matching in `common/fileFilter/fileFilter.ts` (`parseFileFilter`, `matchesFileFilter`, `getFileFilterPath`, `getFileFilterSearchPattern`).
- **Explorer** (`vsadeExplorerView.ts`): `VsadeExplorerView extends ExplorerView` adds the widget and shrinks the tree. `ExplorerFileFilter` runs the **filter session of upstream's `ExplorerFindProvider`** (`findProvider.find(..., { findMode: Filter })` / `endSession()`), which adds phantom items for unloaded files, keeps ancestors and restores the view state. Its search is replaced for that one call through `registerVsadeExplorerFilterSearch(token, …)` / `getVsadeExplorerFilterResults` (`explorerFileFilterSearch.ts`): one `ISearchService.fileSearch` per root with the longest include term as fuzzy `filePattern`, `sortByScore` + a `cacheKey` (so typing more filters the cached file list), `search.exclude` and `explorer.excludeGitIgnore`, then `matchesFileFilter` and `FilesFilter.isIgnored`; at most 5000 files per root (warning on the input). It waits for the file search provider to register at startup (the find provider would otherwise leave the roots unfiltered), collapses (recursively) every result folder `getFileFilterExpandedFolders` does not open (the filter session itself opens all of them). It filters again 500 ms after matching files are added or deleted, after the tree's own find widget closes, and each time the tree gets its input (the view shows). On shutdown it stores the unfiltered tree view state in `workbench.explorer.treeViewState`.
- **Source Control**: `VsadeSCMViewPane extends SCMViewPane` adds the widget and passes a smaller height to `layoutBody`; `VsadeScmFileFilter` (`scmFileFilter.ts`) wraps upstream's `SCMTreeFilter` and walks the in-memory `ResourceTree` for folders, so collapsed folders are judged correctly; per-resource results are cached per query. The first time the filter sees a folder node under a query it queues `expand`/`collapse` on the tree (in a microtask, as the tree is mid-update), through the tree accessor the seam passes.
- **Branch Changes**: fork-owned; `renderChanges` filters each section of `IBranchChangesService.sections` (paths relative to the workspace folder, else that repository's root) and builds one `ResourceTree` per repository; new folders get `Expanded`/`Collapsed` when the query changed and `PreserveOr…` otherwise, and the rows the tree keeps are expanded or collapsed after `setChildren` (`setCollapsed`), as the tree ignores `collapsed` for kept nodes.

## Upstream Patch Points

- `src/vs/workbench/contrib/files/browser/explorerViewlet.ts`: imports `VsadeExplorerView as ExplorerView` (descriptor and `createView`).
- `src/vs/workbench/contrib/files/browser/views/explorerView.ts`: `findProvider` is `protected`.
- `src/vs/workbench/contrib/files/browser/views/explorerViewer.ts`: import; `ExplorerDataSource.getChildren` returns only `findProvider.isVisible` children during a filter session (the tree has no active find filter when the session was not started by the find widget); `ExplorerFindProvider.getSearchResults` returns `getVsadeExplorerFilterResults(...)` when set.
- `src/vs/workbench/contrib/scm/browser/scm.contribution.ts`: import and `ctorDescriptor: new SyncDescriptor(VsadeSCMViewPane)`.
- `src/vs/workbench/contrib/scm/browser/scmViewPane.ts`: import and `filter: wrapVsadeScmTreeFilter(new SCMTreeFilter(), this, () => this.tree, this.instantiationService)`.

## Known Limits

- Explorer: folders opened or collapsed by hand while filtering go back to the filter's folding when it re-applies (files added or deleted, view shown again).
- Explorer: the tree's own find (Cmd+Alt+F) shares the filter session; while it is open it replaces the filter.
- No match highlighting in rows.

## Tests

`src/vs/workbench/contrib/vsade/test/common/fileFilter/fileFilter.test.ts`, `test/browser/fileFilter/scmFileFilter.test.ts`.
