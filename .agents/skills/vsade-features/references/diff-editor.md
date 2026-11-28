# Diff Editor Width

Changes that give the code of a diff editor tab more width: a new file is shown in one column, and the gutter columns can be turned off for diffs only.

## Single Column for an Empty Original

`vsade.diffEditor.inlineWhenOriginalEmpty` (boolean, default `true`). While the original side of a diff tab is empty and the modified side is not, the diff is shown in one column (`renderSideBySide: false`) without the original side's line-number strip (`hideOriginalLineNumbers: true`). This is the normal case for an untracked file ([untracked-file-diff.md](untracked-file-diff.md)).

- Once the original gets content, for example after Stage Selected Ranges on a new file, the configured `diffEditor.renderSideBySide` and `diffEditor.hideOriginalLineNumbers` return. The git extension fires the change of the index document about a second later, and only while the window is focused, so the switch is not instant.
- Only the diff editor of a file tab (`TextDiffEditor` pane) is affected. Multi-file diff, chat, notebook and other embedded diff editors are left alone.
- The decision is made when a model is set and when the original's content changes. While the tab switches between two new files the layout is kept, so it does not flash to two columns.
- Toggle Inline View still works; the next file opened in the tab applies the rule again.
- Code: `browser/diffEditor/diffEditor.contribution.ts` (setting, `registerDiffEditorContribution` `vsade.diffEditor.width`), `common/diffEditor/diffEditor.ts` (`getInlineWhenOriginalEmptyAction`), test `test/common/diffEditor/diffEditor.test.ts`.

## Compact Gutter (Hard-coded)

The same contribution applies `compactGutterOptions` to every diff tab whenever its model changes, with no setting:

| Option | Effect |
|---|---|
| `glyphMargin: false` | No glyph margin (breakpoints, lightbulb lane) on either side; the original side needs the patch below |
| `renderMarginRevertIcon: false` | No revert arrows (they show when `diffEditor.renderGutterMenu` is `false`) |
| `lineNumbersMinChars: 1` | Line numbers only as wide as the file's line count needs (workbench editors reserve 3 digits) |

They stick because `TextDiffEditor` pushes the full configured options only on the first input and later only the keys whose configured value changed. Breakpoints cannot be set inside a diff tab.

Patch point: `src/vs/editor/browser/widget/diffEditor/components/diffEditorEditors.ts`, `_adjustOptionsForLeftHandSide`. Upstream forces the original side's glyph margin on in side-by-side view on every option update; the `FORK:` hunk keeps it off when the caller passes `glyphMargin: false`. With `glyphMargin` unset or `true` it is upstream behaviour. Side effect: the "Fold Unchanged Region" glyph is not drawn on the original side.

## Font Size for Diffs Only

`TextDiffEditor.computeConfiguration` (`src/vs/workbench/browser/parts/editor/textDiffEditor.ts`) copies the whole `diffEditor` settings object over the editor options, so any editor option written as `diffEditor.<option>` applies to diff tabs only. The owner uses `diffEditor.fontSize` (in `~/.vsade/settings.overrides.json`). The key is not registered, so `settings.json` marks it as unknown.
