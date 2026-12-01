# Data Model

All structures that cross IPC live in `src-tauri/src/models.rs` on the Rust side and `src/api/types.ts` on the TS side; their fields correspond one-to-one and are uniformly camelCase.
When adding a field, change both sides, and note that **`#[serde(rename_all = "camelCase")]` on the Rust side** already handles the naming conversion.

## Mapping overview

| Rust | TypeScript | Purpose |
| --- | --- | --- |
| `RepoInfo` | `RepoInfo` | Repository overview after opening a repo / switching branches |
| `WorktreeInfo` | `WorktreeInfo` | A single worktree |
| `BranchInfo` / `BranchList` | same names | Local/remote branches and tags |
| `CommitNode` / `GraphLine` | same names | Commit history rows and edges |
| `FileStatus` | `FileStatus` | One change in the worktree / index |
| `StashInfo` | `StashInfo` | A single stash |
| `FileDiff` / `DiffHunk` / `DiffLine` | same names | Structured diff |
| `CommitFile` | `CommitFile` | File entry inside a commit or stash |
| `OperationState` / `SyncOutcome` | same names | In-progress merge/rebase |
| `ConflictFile` / `ConflictChunk` | same names | Three-pane merge data |
| `ProjectEntry` | `ProjectEntry` | Recent project list entry |
| `AppSettings` | `AppSettings` | Application settings |
| `OpenWithEntry` / `OpenWithOption` | same names | Tools for "open directory" |
| `AppError { code, message, detail }` | `AppErrorPayload` | Unified error |

## RepoInfo

| Field | Type | Description |
| --- | --- | --- |
| `rootPath` | string | Absolute path of the **worktree** that owns the opened directory |
| `name` | string | Repository name, taken from the main worktree's directory name; does not change with the worktree |
| `currentBranch` | string \| null | Current branch; null on a detached HEAD |
| `headShortHash` | string \| null | Short sha of HEAD; null for an empty repository |
| `isDetached` | bool | Whether HEAD is detached |
| `isBare` | bool | Whether the repository is bare |

## WorktreeInfo

| Field | Type | Description |
| --- | --- | --- |
| `path` | string | Absolute path of the worktree |
| `head` / `shortHead` | string | Full/short sha of HEAD |
| `branch` | string \| null | Of the form `main`; null on a detached HEAD |
| `isBare` / `isDetached` / `isLocked` | bool | Status flags |
| `isMain` | bool | The first entry of `git worktree list --porcelain` is the main worktree |
| `createdAt` | number | Second-level timestamp; git does not record creation time, so this takes the birthtime of the worktree admin directory and falls back to mtime on failure; the main worktree is fixed at 0 |

The sorting rule lives in `sortWorktrees()` in `src/lib/worktree.ts`: the main worktree comes first, the rest are sorted by ascending `createdAt`, with the path as a tiebreaker within the same second.

## BranchInfo / BranchList

| Field | Description |
| --- | --- |
| `name` | Short name, e.g. `main`, `origin/main` |
| `fullName` | Fully qualified name such as `refs/heads/main` |
| `isHead` | Whether this is the current HEAD |
| `target` | Sha of the commit it points to |
| `upstream` | Tracked remote branch (optional) |

`BranchList { local, remote, tags }`, where `tags` is a `string[]` (tag names), not an array of objects.

## CommitNode / GraphLine

| Field | Description |
| --- | --- |
| `hash` / `shortHash` | Commit sha (short hash is 7 characters by default) |
| `parents` | Array of parent commit hashes, in git's order (the first is the mainline) |
| `author` | Author name |
| `timestamp` | Unix seconds |
| `message` | First line of the commit message |
| `refs` | Encoded strings: `branch:main`, `remote:origin/main`, `tag:v0.1.0`, sorted and de-duplicated |
| `laneIndex` | Lane of this commit's node (0-based) |
| `laneColor` | Node color (hex) |
| `lines` | Edges to draw on this row |

`GraphLine { fromLane, toLane, color }` coordinates are **lane numbers**; the frontend converts them to pixels with `laneWidth = 16`.

## FileStatus

A **change**, not a file: if the same file is staged and then modified again, two entries appear, `staged=true` and `staged=false`.

| Field | Values |
| --- | --- |
| `path` | Path relative to the worktree root |
| `oldPath` | Old path for a rename/copy (optional) |
| `status` | `added` / `modified` / `deleted` / `renamed` / `typechange` / `conflicted` / `untracked` |
| `staged` | true = index (staged), false = worktree |

## StashInfo

`index` (the number in `stash@{index}`), `message`, `timestamp`, `hash`.

## FileDiff / DiffHunk / DiffLine

| Structure | Fields |
| --- | --- |
| `FileDiff` | `path`, `oldPath?`, `hunks[]`, `isBinary`, `added`, `deleted`, `truncated` |
| `DiffHunk` | `header` (e.g. `@@ -12,7 +12,9 @@`), `lines[]` |
| `DiffLine` | `kind` (`context` / `add` / `del`), `oldNumber?`, `newNumber?`, `content` |

- A line number on one side is `null` when there is no corresponding line on the other side.
- For binary files, `hunks` is empty and `isBinary=true`.
- Diffs over `MAX_DIFF_LINES = 4000` lines are truncated and `truncated=true` is set (untracked files go through the same limit).
- The diff of an untracked file is the full added content of "empty tree → worktree file", with every `kind` equal to `add`.

## CommitFile

`path`, `oldPath?`, `status` (same enum as FileStatus), `added`, `deleted`.

## OperationState

| Field | Description |
| --- | --- |
| `kind` | `none` / `merge` / `rebase` / `cherry-pick` / `revert` |
| `inProgress` | Whether an operation is in progress |
| `branch` | Current HEAD branch; null on a detached HEAD |
| `upstream` | merge: the branch or commit being merged in; rebase: a short description of the onto |
| `conflicted` | Array of unresolved conflict file paths |
| `canContinue` | true only once conflicts are cleared |
| `canAbort` | true while an operation is in progress |
| `canSkip` | rebase only |
| `progress` | Rebase progress, e.g. `2/5` |
| `message` | First line of MERGE_MSG, or the title of the commit currently being replayed |

`SyncOutcome { status, state }`, where `status` is either `clean` (completed) or `conflicts` (stopped in a conflicted state).

`PullOutcome { status, ahead, behind }`: `status` is one of `up-to-date` / `fast-forwarded` / `merged` / `rebased` / `conflict`; `ahead` / `behind` are the commit counts relative to the upstream before the pull. `conflict` is not an error — the merge/rebase state is preserved and the frontend switches to the conflict UI.

## ConflictFile / ConflictChunk

`ConflictFile`: `path`, `isBinary`, per-side total line counts `oursTotal/theirsTotal/baseTotal`, `trailingNewline`, `truncated`, per-side semantic labels `oursLabel/theirsLabel`, `chunks[]`.

**The labels are role keys, not Chinese**: merge → `current` / `incoming`; rebase → `upstream` / `replay`. `sideLabel()` in the frontend `MergeEditor` does the translation.
Reason: during a rebase, git's ours is the upstream and theirs is the commit being replayed, which is the opposite of the merge intuition, so the backend must supply the semantics uniformly.

`ConflictChunk`: `kind` (`same` / `ours` / `theirs` / `both` / `conflict`), per-side start line numbers, per-side arrays of line content.

## ProjectEntry

`path` (absolute path of the main worktree, the unique identifier), `name` (directory name), `lastOpenedAt` (Unix seconds; the list is sorted by it descending).

## AppSettings

| Field | Default | Range |
| --- | --- | --- |
| `splitRatio` | 0.4 | 0.2 ~ 0.7 (files/stash left-right split) |
| `commitDetailRatio` | 0.7 | 0.2 ~ 0.85 (commit detail overlay height) |
| `openWith` | built per platform (macOS: Terminal/VSCode/Zed/Cursor; Windows: wt/code/cursor; Linux: gnome-terminal/code/cursor) | "Open directory" tool list; an empty array falls back to the platform defaults |
| `pullStrategy` | `merge` | `merge` / `rebase` / `ff-only`; invalid values fall back to `merge` |

Both ratio fields carry `#[serde(default = "...")]`: a `settings.json` written by an older version that lacks the field will neither fail to parse nor reset the user's existing ratios.

## OpenWithEntry / OpenWithOption

| Field | Description |
| --- | --- |
| `id` | Stable identifier (default entries use `terminal` / `vscode` / `zed` / `cursor`) |
| `label` | Display name; the menu copy is `用{label}打开` (Open with {label}) |
| `kind` | `terminal` / `app` / `command` |
| `target` | Application name (used by `open -a`) or command name |
| `args` | Array of arguments passed to the command; ignored for the `app` kind |
| `installed` | Only on `OpenWithOption`: backend detection result; the frontend hides uninstalled entries based on it |

## AppError

```ts
interface AppErrorPayload {
  code: string;
  message: string;
  detail?: string | null;
}
```

`code` is used for frontend branch decisions (for example, `WORKTREE_DIRTY` triggers a second confirmation before a forced delete), `message` is for humans, and `detail` holds the raw stderr / libgit2 information.
The full list of error codes is in [ipc-contract.md](ipc-contract.md#error-codes).

## Time and path conventions

- All timestamps are **Unix seconds**; the frontend displays them with `formatRelativeTime` / `formatDateTime` from `src/lib/time.ts`.
- All repository/worktree paths are **absolute paths**; the Rust side canonicalizes where possible, and the frontend must not use string-prefix checks when comparing paths.
- `refs` encoding uses colons and is parsed by `src/lib/gitRefs.ts`; do not hand-write `startsWith('origin/')` in components.
