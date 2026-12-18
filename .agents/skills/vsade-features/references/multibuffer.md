# Multibuffer

A Zed-style editor tab that stacks excerpts of real files: the lines around each match, with the rest hidden. Sources are a workspace text search, a text search of only the files changed on the branch, or Find All References. Excerpts are read-only views of the real text models, so language features and editor keybindings work inside them. Files near the viewport load ahead of scrolling.

Paths below are relative to `src/vs/workbench/contrib/vsade/`.

## UI Parts

| The owner says | What it is | Where |
|---|---|---|
| top search bar, multibuffer search input | `.vsade-multibuffer-header`: a `MenuWorkbenchToolBar` (`vsade.multibuffer.headerToolbar`: Show Only Matching Lines / Show Lines Around Matches, Refresh Results), a `ContextScopedFindInput` with Aa / ab / .* toggles, and the "N matches in M files" summary | `browser/multibuffer/multibufferEditor.ts` (`createEditor`, `createSearchInput`) |
| file filter, file search in the multibuffer | `.vsade-multibuffer-filter`: the second row of the top bar, a `FileFilterWidget` without a view ([file-filter.md](file-filter.md)), in every multibuffer. See File Filter below. | `browser/multibuffer/multibufferEditor.ts` (`createFilterInput`) |
| refresh, reload icon | Refresh Results in the top bar. See Refresh below. | `browser/multibuffer/multibufferEditor.ts` (`refresh`) |
| search icon | The Search icon of the activity bar (side or top) opens a new text search multibuffer on each click; `vsade.multibuffer.searchIconOpensMultibuffer` off, or a window without a folder, gives the Search view back. Commands and keys of the Search view still open it. | `browser/multibuffer/multibufferSearchIcon.ts`, `src/vs/platform/vsade/common/viewContainerClick.ts` |
| file header | `.vsade-multibuffer-file-header`: collapse chevron, file icon, file name and its dimmed workspace-relative folder, as Go to File lists files (`ResourceLabel` name + description; multi-root `folder • path`, outside the workspace `~/...`), "N matches", Open File / Open File to the Side (`vsade.multibuffer.fileToolbar`). Draggable like an editor tab. | `browser/multibuffer/multibufferFileTemplate.ts` (`renderLabel`, `createBinding`) |
| excerpt | The `CodeEditorWidget` of one file with hidden areas outside its excerpts. Its gutter matches the editor of the file: folding is off, but `lineDecorationsWidth` keeps the 16px of the folding controls, and `lineNumbersMinChars` is 3 as in `textEditor.ts` | `browser/multibuffer/multibufferFileTemplate.ts`, `common/multibuffer/multibufferExcerpts.ts` |
| hidden lines row, "N hidden lines" | The separator view zone between excerpts, with expand up/down | `browser/multibuffer/multibufferFileTemplate.ts` (`.vsade-multibuffer-separator`) |
| multibuffer Cmd+F, find widget | A `SimpleFindWidget` subclass that finds in the shown lines of all files; replaces the stock editor find, which is removed from the excerpts' contributions. Follows `editor.find.cursorMoveOnType`: when it is `false`, typing only highlights ("? of N") and Enter or the arrows move. | `browser/multibuffer/multibufferFindWidget.ts`, `common/multibuffer/multibufferFind.ts` |
| git diff indicators, gutter indicators | The added / changed / removed bars in the gutter of each excerpt, the same as in the editor of the file (the quick diff: uncommitted changes, staged ones dimmer). Upstream only decorates the editors of editor tabs, so `MultibufferQuickDiffDecorator` puts them on an excerpt editor while its file is on screen (the `QuickDiffModel` itself is kept with the text model, see Loading Files, so they show in the first frame when a file scrolls back), with upstream's `dirty-diff-*` classes; follows `scm.diffDecorations` (`all` or `gutter`), `scm.diffDecorationsGutterPattern`, width and visibility. Clicking one opens upstream's diff peek (its editor contribution is in the excerpts). | `browser/multibuffer/multibufferQuickDiff.ts`, `common/multibuffer/multibufferQuickDiff.ts` |
| match highlight | Decoration `vsade-multibuffer-match` on the search or reference matches; green by default so it differs from the Cmd+F matches, which use upstream's find decorations | `browser/multibuffer/multibufferColors.ts` |

## Commands

| Id | Title | Keys / menus |
|---|---|---|
| `vsade.multibuffer.search` | Multibuffer: Search in Multibuffer | Command Palette; optional string argument is the pattern. The owner binds `space s t` to it in which-key. |
| `vsade.multibuffer.searchBranchChanges` | Multibuffer: Search Branch Changes in Multibuffer | Command Palette; optional string argument is the pattern. The owner binds `space g t` to it in which-key. See Search Scope below. |
| `vsade.multibuffer.findReferences` | Multibuffer: Find All References in Multibuffer | Editor context menu (`navigation`, 1.46) |
| `vsade.multibuffer.find` / `findNext` / `findPrevious` / `closeFind` | Find in Multibuffer, ... | Cmd+F, Cmd+G / F3, Shift+Cmd+G / Shift+F3, Escape, inside a multibuffer |
| `vsade.multibuffer.openFile` / `openFileToSide` | Open File, Open File to the Side | File header toolbar, editor context menu in a multibuffer |
| `vsade.multibuffer.expandExcerptUp` / `expandExcerptDown` | Expand Excerpt Up/Down | Hidden lines row |
| `vsade.multibuffer.refresh` | Refresh Results | Top bar toolbar, Command Palette |
| `vsade.multibuffer.showMatchLinesOnly` / `showExcerpts` | Show Only Matching Lines / Show Lines Around Matches | Top bar toolbar |

## Settings, Colours, Context Keys

- `vsade.multibuffer.contextLines` (6), `vsade.multibuffer.expandLines` (20), `vsade.multibuffer.maxResults` (5000), `vsade.multibuffer.doubleClickBehaviour` (`openFile` default, `selectWord`, `openFileToSide`), `vsade.multibuffer.searchIconOpensMultibuffer` (`true`).
- Colours (applied by a theming participant, because fork colours cannot be used from CSS without patching `vscode-known-variables.json`): `vsade.multibuffer.matchHighlightBackground` (translucent green `#2EA04366` dark, `#2EA04355` light), `vsade.multibuffer.matchHighlightBorder` (high-contrast border).
- Context keys: `vsade.multibuffer`, `vsade.multibuffer.findVisible`, `vsade.multibuffer.findFocused`, `vsade.multibuffer.matchLinesOnly`.
- Editor id `vsade.multibuffer.editor`, input type `vsade.multibuffer.input`.
- Storage key `vsade.multibuffer.closed` (workspace, machine): the closed multibuffers, at most 20.

## Search Scope

A text search multibuffer has an optional `MultibufferSearchScope` (`common/multibuffer/multibuffer.ts`), part of its source. `branchChanges` searches only the files of the whole branch of every repository the Branch Changes view shows ([branch-changes.md](branch-changes.md); all of them by default, submodule folders left out): committed, staged, unstaged and untracked, deleted files left out, whatever commits are selected in its History pane. The whole working tree content of those files is searched, not only the changed lines. `MultibufferTextSearch.getScopeFiles` reads the list again on each search (`BranchChangesModel.readAllChanges` of each of `IBranchChangesService.shownModels`) and passes it as `changedFileUris` to upstream's `QueryBuilder.text`, which limits the folder queries to those files. Without a git repository, without a base or without changed files the summary says so and nothing is searched. Tab title `Search Branch Changes: {query}`, input placeholder "Search the files changed on the branch".

## File Filter

The syntax and templates of the file filter of the views; the state belongs to the input of the multibuffer (`MultibufferEditorInput.fileFilter`), not to a view or the workspace, and `vsade.fileFilter.enabled` does not hide it. `createMultibufferFileFilter` (`multibufferFileFilter.ts`) compiles it for each run.

- Workspace search: each change searches again. Excluded terms go to the search as globs (`getFileFilterExcludeGlobs`); the rest filters the results as they stream in (`MultibufferTextSearch.searchFiltered`), because globs a search includes bring back files that `.gitignore` leaves out. `maxResults` counts only the matches shown; the search goes through at most 100,000 matches in all (`MAX_UNFILTERED_RESULTS`).
- Branch changes: filters the list of changed files before the search.
- References: `MultibufferReferences` (`multibufferReferences.ts`) filters the files it looked up, without another lookup.

## Refresh

Runs the search with what is typed, or looks up the references again; the old results stay until the new ones come. Files whose matches did not change keep their editor, model and expanded lines, and collapsed files stay collapsed (`MultibufferModel.setFiles`). The symbol of a references multibuffer may have moved with edits: `locateSymbol` (`multibufferSources.ts`) takes the occurrence of its word nearest to the old line.

## Closed Multibuffers

`IMultibufferService` (`common/multibuffer/multibufferService.ts`, `browser/multibuffer/multibufferService.ts`) opens every multibuffer (the commands call `openTextSearch` / `openReferences`) and tracks it. When a multibuffer closes, and for every open one when the window shuts down or reloads (a multibuffer input has no serializer), it remembers its source: the query with its Aa / ab / .* flags and its search scope, or the file, position and word of the symbol of a references multibuffer, and the file filter of either. `reopen` runs the search or the reference lookup again; nothing of the cursor or scroll is kept. A text search without a query is not remembered. The editor history picker lists them ([editor-history.md](editor-history.md)).

## Loading Files

A file loads its text model when it comes within 1.5 viewports of the viewport (`MultibufferWidget.preload`, at most 40 files off screen per pass), and its editor shows it once it scrolls into view. The `MultibufferModel` keeps every model that loaded, with its quick diff (`keepLoaded`; the quick diff recomputes on changes of its repository meanwhile), until the multibuffer no longer has the file with the same matches (`setFiles`, a new search) or its tab closes: scrolling away or switching to another tab releases nothing, so a file shown once shows again at once with its colours. As in Zed, nothing loads up front; unlike Zed, a loaded model is an open document for extensions and language servers, so the files scrolled past stay open for them while the tab is open.

## Switching Back to a Multibuffer

The view state of the input (`IMultibufferViewState`) keeps the scroll and the file that had the focus (`activeItem`). `MultibufferEditor.setInput` gives the files no height until that scroll is restored, so only the files at it bind, not those at the top first. An excerpt editor calls `handleInitialized()` once it has its model, so its shown lines are coloured in its first frame. On return the multibuffer holds the focus until that file's editor loaded its model, then hands it the focus (`MultibufferWidget.pendingFocus`); when that file is scrolled out of view, the first file to load takes it. The cursor of each file is its `MultibufferFileItem.selections`, saved when its editor is unbound.

## Files

- `browser/multibuffer/multibuffer.contribution.ts`: editor pane and settings.
- `browser/multibuffer/multibufferActions.ts`: all commands.
- `browser/multibuffer/multibufferService.ts`: opens multibuffers, remembers and reopens the closed ones.
- `browser/multibuffer/multibufferEditor.ts`, `multibufferEditorInput.ts`: the pane with its top bar, and the input (tab title "{query} (N matches in M files)").
- `browser/multibuffer/multibufferWidget.ts`: virtualized list of file templates.
- `browser/multibuffer/multibufferFileTemplate.ts`: file header, excerpt editor, hidden lines rows, find decorations.
- `browser/multibuffer/multibufferQuickDiff.ts`: the git diff indicators of an excerpt editor; `common/multibuffer/multibufferQuickDiff.ts` picks the changes to show.
- `browser/multibuffer/multibufferModel.ts`, `multibufferSources.ts` (references grouped per file), `multibufferReferences.ts`, `multibufferFileFilter.ts`, `multibufferTextSearch.ts` (workspace folders as roots, or the files of a search scope).
- `common/multibuffer/`: ids, excerpt maths, find, search result mapping.
- `browser/multibuffer/media/multibuffer.css`.

## Upstream Patch Points

- `src/vs/workbench/browser/parts/paneCompositeBar.ts`: import and a call of `handleVsadeViewContainerClick` in `ViewContainerActivityAction.run`, for the Search icon.
- `contrib/search/browser/anythingQuickAccess.ts`: Go to File leaves multibuffers out of its editor history picks (`isMultibufferResource`, `common/multibuffer/multibuffer.ts`); the editor history picker lists them.

## Tests

`test/browser/multibuffer/multibufferWidget.test.ts` (shown/hidden lines, edits, expand, focus after switching back, dispose), `multibufferSources.test.ts`, `multibufferModel.test.ts` (files kept by a refresh), `multibufferTextSearch.test.ts` (file filter and limit), `test/common/multibuffer/multibufferExcerpts.test.ts`, `multibufferFind.test.ts`, `multibufferQuickDiff.test.ts`, `multibufferService.test.ts` (closed list and its storage). No test covers header text or colours.
