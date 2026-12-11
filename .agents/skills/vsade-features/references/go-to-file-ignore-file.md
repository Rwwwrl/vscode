# Go to File Ignore File

`vsade.quickOpen.ignoreFile` makes the stock Go to File (`workbench.action.quickOpen`, the owner's `space s f`) filter files by one ignore file only, the way their `fd --hidden --no-ignore-vcs --exclude .git --ignore-file .fzfignore` command did in the `find-it-faster` extension it replaces.

Paths below are relative to `src/vs/workbench/contrib/vsade/`.

## Setting

| Id | Default | Effect |
|---|---|---|
| `vsade.quickOpen.ignoreFile` | `""` | Name of the ignore file, e.g. `.fzfignore`. Empty: Go to File filters as upstream does. |

## Behavior

- When set, the file search of Go to File drops `.gitignore`, `.ignore`, `.rgignore`, parent and global ignore files, `files.exclude` and `search.exclude`. Hidden files are listed. Only `.git` is always left out.
- Each workspace folder is filtered by the file of that name at its root, in `.gitignore` syntax, with anchored patterns (`/data/`) relative to the folder root. Nested files of that name are not read.
- A folder without the file lists every file (owner's choice), `node_modules` included.
- Only Go to File changes: the Search view, `#file` pickers and other file searches keep their filtering. Local folders and remote (SSH) folders work the same, because both run `ripgrepFileSearch.ts`.

## Files

- `common/quickOpenIgnoreFile/quickOpenIgnoreFile.ts`: the setting id and `applyQuickOpenIgnoreFile`, which rewrites a file query (no excludes but `**/.git`, all `disregard*IgnoreFiles` on, `vsadeIgnoreFile` on each folder query).
- `browser/quickOpenIgnoreFile/quickOpenQueryBuilder.ts`: `QuickOpenQueryBuilder`, a `QueryBuilder` whose `file()` applies the setting. Its constructor repeats `QueryBuilder`'s services; a type error there after a sync means upstream changed them.
- `browser/quickOpenIgnoreFile/quickOpenIgnoreFile.contribution.ts`: the setting.

## Upstream Patch Points

- `contrib/search/browser/anythingQuickAccess.ts`: Go to File creates a `QuickOpenQueryBuilder` instead of a `QueryBuilder` (import + one line).
- `services/search/common/search.ts`: `IFolderQuery.vsadeIgnoreFile`.
- `services/search/node/ripgrepFileSearch.ts`: `spawnRipgrepCmd` adds `--ignore-file <folder>/<name>` when that file exists (rg reports a missing ignore file on stderr). `--no-ignore` does not turn off `--ignore-file`.

## Tests

`test/common/quickOpenIgnoreFile/quickOpenIgnoreFile.test.ts` (query rewrite). The rg flag has no unit test.
