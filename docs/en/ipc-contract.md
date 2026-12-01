# IPC Contract

The frontend calls through the 7 wrapper groups in `src/api/git.ts`; underneath, all of them are `invoke('<command>', { ... })`.
Argument names are camelCase on the JS side, and Tauri maps them automatically to Rust's snake_case parameters.

> Convention: every command returns `AppResult<T>`, and on failure throws `{ code, message, detail }`.
> The frontend normalizes it into `AppErrorPayload` through `normalizeError()`.

## 1. Repository and history (`gitApi`)

| Command | Arguments | Returns | Description |
| --- | --- | --- | --- |
| `open_repo` | `path` | `RepoInfo` | Opens a directory; `rootPath` is the owning worktree, and `name` comes from the main worktree's name |
| `get_worktrees` | `repoPath` | `WorktreeInfo[]` | Parsed from porcelain; the first entry is the main worktree |
| `get_branches` | `worktreePath` | `BranchList` | Local/remote/tags; the current local branch is pinned to the top |
| `get_commit_graph` | `worktreePath`, `limit`, `offset`, `rev?` | `CommitNode[]` | `rev` looks like `refs/remotes/origin/main`; HEAD is used when omitted |
| `watch_worktree` | `path` | `()` | Starts (or replaces) the file watcher for the current worktree |

`limit` defaults to 200 and is capped at 1000 (clamped by the backend). Pagination uses `offset`; each page re-walks the graph from HEAD (or `rev`).

## 2. Worktrees

| Command | Arguments | Returns |
| --- | --- | --- |
| `create_worktree` | `repoPath`, `target`, `mode`, `branch?`, `newBranch?`, `startPoint?` | `WorktreeInfo` |
| `remove_worktree` | `repoPath`, `path`, `force` | `WorktreeInfo[]` |
| `checkout_branch` | `worktreePath`, `branch` | `RepoInfo` |

`mode`: `existing` (check out an existing branch) / `new` (`-b` a new branch) / `detached` (detached HEAD).

## 3. File status, diff, commit contents

| Command | Arguments | Returns |
| --- | --- | --- |
| `get_workspace_status` | `worktreePath` | `FileStatus[]` |
| `get_file_diff` | `worktreePath`, `filePath`, `staged` | `FileDiff` |
| `get_commit_files` | `worktreePath`, `hash` | `CommitFile[]` |
| `get_commit_file_diff` | `worktreePath`, `hash`, `filePath` | `FileDiff` |
| `get_stashes` | `worktreePath` | `StashInfo[]` |
| `get_stash_files` | `worktreePath`, `index` | `CommitFile[]` |
| `get_stash_file_diff` | `worktreePath`, `index`, `filePath` | `FileDiff` |

## 4. Stage, commit, discard, stash

| Command | Arguments | Description |
| --- | --- | --- |
| `stage_file` | `worktreePath`, `filePath` | `git add -- <path>` |
| `unstage_file` | `worktreePath`, `filePath` | `git restore --staged`, falling back to `git rm --cached` on an unborn HEAD |
| `stage_all` | `worktreePath` | `git add -A -- .` |
| `unstage_all` | `worktreePath` | `git restore --staged -- .` |
| `discard_file` | `worktreePath`, `filePath`, `untracked` | Restores tracked files; untracked files go through `git clean -fd` |
| `discard_all` | `worktreePath`, `includeUntracked` | Restores everything; optionally cleans untracked files |
| `commit` | `worktreePath`, `message` | Goes through stdin (`git commit -F -`); an empty message is rejected |
| `stash_save` | `worktreePath`, `message?` | `git stash push --include-untracked` |
| `stash_apply` / `stash_pop` / `stash_drop` | `worktreePath`, `index` | `stash@{index}` |

## 5. Merge / rebase / conflicts

| Command | Arguments | Returns |
| --- | --- | --- |
| `get_operation_state` | `worktreePath` | `OperationState` |
| `merge_branch` | `worktreePath`, `branch`, `noFf` | `SyncOutcome` |
| `rebase_onto` | `worktreePath`, `upstream` | `SyncOutcome` |
| `continue_operation` | `worktreePath` | `SyncOutcome` |
| `abort_operation` | `worktreePath` | `SyncOutcome` |
| `skip_operation` | `worktreePath` | `SyncOutcome` |
| `get_conflict_file` | `worktreePath`, `path` | `ConflictFile` |
| `save_conflict_resolution` | `worktreePath`, `path`, `content` | `()` (writes the file, then `git add`) |
| `resolve_conflict_side` | `worktreePath`, `path`, `side` | `()` (`ours` / `theirs`) |

The frontend always passes `noFf: true` to `merge_branch` (keeping the merge commit).

## 6. Projects and branches

| Command | Arguments | Returns |
| --- | --- | --- |
| `load_projects` | — | `ProjectEntry[]` |
| `touch_project` | `path` | `ProjectEntry[]` |
| `remove_project` | `path`, `deleteDisk` | `ProjectEntry[]` |
| `init_project` | `path` | `ProjectEntry` |
| `clone_project` | `url`, `target` | `ProjectEntry` |
| `create_branch` | `worktreePath`, `name`, `startPoint?` | `()` |
| `delete_branch` | `worktreePath`, `name`, `force` | `()` |
| `delete_branch_with_worktree` | `repoPath`, `branch`, `force` | `WorktreeInfo[]` |
| `rename_branch` | `worktreePath`, `oldName`, `newName` | `()` |
| `create_tag` | `worktreePath`, `name`, `message?`, `target?` | `()` |
| `checkout_remote` | `worktreePath`, `remoteRef`, `localName` | `RepoInfo` |

## 7. Sync and settings

| Command | Arguments | Returns |
| --- | --- | --- |
| `fetch` | `worktreePath` | `()` (`fetch --all --prune`) |
| `pull` | `worktreePath`, `strategy?` (`merge`/`rebase`/`ff-only`) | `PullOutcome` |
| `push` | `worktreePath` | `()` |
| `pull_remote_branch` | `worktreePath`, `remote`, `branch`, `strategy?` | `PullOutcome` (pull on a detached HEAD) |
| `push_new_branch` | `worktreePath`, `branch`, `remote` | `()` (push on a detached HEAD: create branch → push → set upstream) |
| `get_settings` | — | `AppSettings` |
| `save_split_ratio` | `ratio` | `AppSettings` |
| `save_commit_detail_ratio` | `ratio` | `AppSettings` |
| `save_pull_strategy` | `strategy` (`merge`/`rebase`/`ff-only`) | `AppSettings` |
| `get_open_with` | — | `OpenWithOption[]` (with `installed`) |
| `default_open_with` | — | `OpenWithEntry[]` |
| `save_open_with` | `entries` | `AppSettings` |
| `open_path_with` | `entry`, `path` | `()` |

## Events (backend → frontend)

The file watcher (`src-tauri/src/watcher.rs`, `notify` crate) emits two events:

| Event | Trigger | Frontend behavior |
| --- | --- | --- |
| `workspace://files-changed` | Files created/modified/deleted inside the worktree (ignores `node_modules`, `target`, `dist`, `.git` and editor temp files) | Debounced 250ms, then `useWorkspaceStore.refresh()` |
| `workspace://repo-changed` | `.git/HEAD` or `.git/refs` changed (external commit / checkout / reset) | Refreshes HEAD and branches and calls `notifyRepoChanged()` so the graph reloads; if a local branch is selected, it follows the new HEAD |

Regaining window focus triggers one extra status refresh as a fallback for missed watcher events.

## Error Codes

Error codes are used for frontend branch decisions; `detail` holds the raw stderr / libgit2 information, which can be displayed directly or collapsed.

| Group | Error codes |
| --- | --- |
| Repository/path | `NOT_A_REPOSITORY`, `BARE_REPOSITORY`, `PATH_NOT_FOUND`, `INVALID_ARGUMENT`, `IO_ERROR`, `GIT_LIB_ERROR` |
| CLI | `GIT_CLI_FAILED`, `GIT_CLI_UNAVAILABLE` |
| Worktree | `WORKTREE_PATH_EXISTS`, `WORKTREE_NOT_FOUND`, `WORKTREE_BRANCH_IN_USE`, `WORKTREE_IS_MAIN`, `WORKTREE_LOCKED`, `WORKTREE_DIRTY`, `WORKTREE_CANNOT_SWITCH` |
| Branch/tag | `BRANCH_REQUIRED`, `BRANCH_NOT_FOUND`, `BRANCH_ALREADY_EXISTS`, `BRANCH_NOT_MERGED`, `INVALID_BRANCH_NAME`, `TAG_ALREADY_EXISTS`, `REF_NOT_FOUND`, `INVALID_REF` |
| Commit/staging | `COMMIT_MESSAGE_EMPTY`, `NOTHING_TO_COMMIT`, `COMMIT_NOT_FOUND`, `INVALID_COMMIT_HASH`, `DISCARD_FAILED`, `STASH_EMPTY`, `STASH_NOT_FOUND` |
| Checkout | `CHECKOUT_CONFLICT`, `LOCAL_CHANGES_OVERWRITTEN` |
| Operation | `OPERATION_IN_PROGRESS`, `NO_OPERATION`, `UNRESOLVED_CONFLICTS`, `SYNC_CONFLICT`, `UNSUPPORTED_OPERATION`, `NOT_CONFLICTED` |
| Sync | `AUTH_REQUIRED`, `PUSH_NO_UPSTREAM`, `PULL_NOT_FAST_FORWARD`, `REMOTE_OUT_OF_DATE`, `REMOTE_NOT_FOUND`, `NETWORK_UNREACHABLE`, `NETWORK_FAILED` |
| Project/config | `PROJECT_NOT_FOUND`, `PROJECT_NOT_MAIN`, `TARGET_EXISTS`, `CLONE_FAILED`, `CONFIG_UNAVAILABLE`, `CONFIG_WRITE_FAILED`, `SETTINGS_SERIALIZE_FAILED` |
| Other | `OPEN_WITH_FAILED`, `DIRTY_WORKTREE` |

The frontend has branch logic for specific codes; search globally when changing them:

| Error code | Frontend behavior |
| --- | --- |
| `WORKTREE_DIRTY` / `WORKTREE_LOCKED` / `BRANCH_NOT_MERGED` | Shows a second confirmation for "force delete / force operation" |
| `UNRESOLVED_CONFLICTS` | Prompts to resolve conflicts first; the `continue` button is disabled |
| `PROJECT_NOT_MAIN` | Refuses to delete a project from a non-main worktree |
| `STASH_EMPTY` | Shows "没有可贮藏的改动" (nothing to stash) |

## Steps for adding a command

1. Implement a function returning `AppResult<T>` in `src-tauri/src/git/*` or the corresponding module.
2. Add a thin `#[tauri::command]` wrapper in `src-tauri/src/main.rs` and add it to `generate_handler![...]`.
3. Add it to the appropriate group object in `src/api/git.ts`, with camelCase arguments.
4. Add any new structs to both `models.rs` and `api/types.ts`.
5. Update the corresponding table in this document.
