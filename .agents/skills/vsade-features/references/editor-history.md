# Editor History Picker

The editor history (the list of `workbench.action.openPreviousEditorFromHistory`, which the owner runs with `space s r`) in a picker with a search input. Unlike Go to File it lists only the history, never the files of the workspace. It also lists the multibuffers, which Go to File leaves out (a `FORK:` hunk in `contrib/search/browser/anythingQuickAccess.ts`): the open ones, which switch to their tab with its cursor, and the closed ones, which run their search or reference lookup again.

Paths below are relative to `src/vs/workbench/contrib/vsade/`.

## Command

| Id | Title | Keys / menus |
|---|---|---|
| `vsade.editorHistory.open` | View: Open Editor from History | Command Palette; no default keybinding (the owner binds `space s r` to it in their own keybindings) |

## Behavior

- Empty input: the history, most recently active first, with the closed multibuffers inserted by when each was last active. The second entry is preselected while an editor is open, so Enter goes back to the previous editor.
- Typing: fuzzy match by the rules of the history part of Go to File: the name only, unless the query has a path separator; sorted by match unless `search.quickOpen.history.filterSortOrder` is `recency`.
- Enter opens; Alt+Enter or the split button opens to the side; Cmd+Enter keeps it pinned; the close button removes the entry from the history or forgets the closed multibuffer.
- A closed multibuffer whose source is open again (same query and flags, or same symbol position) is left out.

## Files

- `browser/editorHistory/editorHistory.contribution.ts`: the command, the recency service and the contribution that starts it after restore.
- `browser/editorHistory/editorHistoryPicker.ts`: the quick pick (own filtering: `matchOnLabel` and friends off, highlights set per item).
- `browser/editorHistory/editorRecencyService.ts`, `common/editorHistory/editorHistory.ts`: `IEditorRecencyService` (when each editor was last active this session; editors not active since the window started count as active at `sessionStart`) and `mergeByRecency`.
- Closed multibuffers: `IMultibufferService` ([multibuffer.md](multibuffer.md)).

## Upstream Patch Points

None. The stock `workbench.action.openPreviousEditorFromHistory` is unchanged.

## Tests

`test/common/editorHistory/editorHistory.test.ts` (merge by recency), `test/common/multibuffer/multibufferService.test.ts` (closed list). The picker itself has no test.
