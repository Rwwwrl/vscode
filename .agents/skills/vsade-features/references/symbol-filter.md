# Symbol Picker Kind Filter

`vsade.symbols.useOutlineFilter` makes Go to Symbol in Editor (`workbench.action.gotoSymbol`, the owner's `space l s`) and Go to Symbol in Workspace (`workbench.action.showAllSymbols`, `space l S`) hide the symbol kinds that the Outline hides, so the `outline.show*` settings are the only list to maintain.

Paths below are relative to `src/vs/workbench/contrib/vsade/`.

## Setting

| Id | Default | Effect |
|---|---|---|
| `vsade.symbols.useOutlineFilter` | `false` | On: a kind whose `outline.show*` setting is off is left out of both pickers. Off: upstream behavior. |

## Behavior

- The same providers serve symbols in Go to File (`file@symbol`, `search.quickOpen.includeSymbols`) and the symbol search of chat attachments, so those are filtered too.
- The pickers are flat: a function inside a hidden variable is still listed, while the Outline hides it with its parent.
- `outline.show*` values set for one language (`[python]`) apply to Go to Symbol in Editor only; workspace symbols carry no language.
- Language servers decide the kind: a module-level variable reported as a constant follows `outline.showConstants`.
- The symbol lists of chats and editors without a text editor are not filtered.

## Files

- `browser/symbolFilter/symbolFilter.ts`: the setting id, `isSymbolKindHiddenByOutline` and `filterDocumentSymbolsByOutline`. The kind to setting name map is upstream's `DocumentSymbolFilter.kindToConfigName`.
- `browser/symbolFilter/symbolFilter.contribution.ts`: the setting.

## Upstream Patch Points

- `contrib/search/browser/symbolsQuickAccess.ts`: `doGetSymbolPicks` skips hidden kinds (import + one condition).
- `contrib/codeEditor/browser/quickaccess/gotoSymbolQuickAccess.ts`: an override of `getDocumentSymbols` filters the document's symbols (import + one method).

## Tests

`test/browser/symbolFilter/symbolFilter.test.ts`.
