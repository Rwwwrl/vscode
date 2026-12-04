# Reveal Git Documents in Explorer

Upstream `workbench.files.action.showActiveFileInExplorer` reveals the primary side of the active editor. For a staged file or a diff opened from Source Control that side is a `git:` document, which the Explorer does not contain, so nothing is revealed.

`vsade.revealActiveFileInExplorer` (Command Palette: "File: Reveal Active File in Explorer View (Including Git Documents)") does the same thing, but maps a `git:` resource to its working-tree file with `parseGitResource` (`common/gitResource.ts`) before running `revealInExplorer`. Any other resource is passed through unchanged, so it replaces the upstream command in a keybinding. The owner binds it to `space e r` in which-key.

- Code: `src/vs/workbench/contrib/vsade/browser/revealInExplorer/revealInExplorer.contribution.ts`
- No upstream files touched.
