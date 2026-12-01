# Merge, Rebase, Stash, and Sync

## State detection

Command `get_operation_state(worktreePath)` → `src-tauri/src/git/operation.rs::state`.

Detection basis (all paths are resolved through `git rev-parse --git-path <file>`):

| File/directory | kind |
| --- | --- |
| `MERGE_HEAD` | `merge` |
| `rebase-merge/` | `rebase` (interactive rebase) |
| `rebase-apply/` | `rebase` (am-style) |
| `CHERRY_PICK_HEAD` | `cherry-pick` |
| `REVERT_HEAD` | `revert` |
| None of the above | `none` |

> A worktree's `.git` is a **file** (containing `gitdir: …`), so you cannot append `.git/MERGE_HEAD`. You must go through `--git-path`; this is a pitfall we hit.

Other fields:

- `conflicted`: conflict entries such as `U*` / `AA` / `DD` in `git status --porcelain`.
- `progress`: reads `rebase-merge/{msgnum,end}` or `rebase-apply/{next,last}`, formatted as `2/5`.
- `upstream`: for merge, reverse-look up the local branch name from `MERGE_HEAD` (`git for-each-ref --points-at <hash> --format=%(refname:short) refs/heads`), falling back to the short hash; for rebase, reads `rebase-merge/onto`.
- `canContinue = conflicted.is_empty()`; `canSkip = kind === 'rebase'`; `canAbort = inProgress`.

## Starting

`sync.rs`:

```rust
pub fn merge(worktree_path: &str, branch: &str, no_ff: bool) -> AppResult<SyncOutcome>
pub fn rebase(worktree_path: &str, upstream: &str) -> AppResult<SyncOutcome>
```

Preconditions:

1. `ensure_clean`: a non-empty `git status --porcelain` → `DIRTY_WORKTREE` (merging/rebasing with changes is not allowed).
2. `ensure_no_operation`: an operation is already in progress → `OPERATION_IN_PROGRESS`.
3. The target branch/upstream must resolve → otherwise `INVALID_REF`.
4. Merge always uses `git merge --no-ff <branch>` (the frontend also always passes `noFf: true`); rebase uses `git rebase <upstream>`.

Returns `SyncOutcome { status, state }`: `clean` means it completed directly; `conflicts` means it stopped in a conflicted state, and the frontend should automatically switch to the 「冲突」 (Conflicts) group in the workspace view.

## Conflict resolution

### Three-pane data

`get_conflict_file(worktreePath, path)` → `merge.rs::conflict_file`:

1. Read the stage 1/2/3 blobs from the index (base / ours / theirs).
2. Align the three versions line by line, producing `chunks`:
   - `same`: identical in all three
   - `ours` / `theirs`: only one side changed
   - `both`: both sides changed in the same way
   - `conflict`: a real conflict
3. Each chunk carries the starting line number and content for all three sides; beyond the line limit, `truncated=true` is set.
4. `oursLabel` / `theirsLabel` are **role keys** (`current` / `incoming` / `upstream` / `replay`), not Chinese.

Role semantics:

| kind | ours role | theirs role |
| --- | --- | --- |
| merge | `current` (current branch) | `incoming` (the branch being merged in) |
| rebase | `upstream` (upstream) | `replay` (the commit to be replayed) |

During rebase, ours/theirs are counter-intuitive, so the labels must come from the backend and the frontend must not infer them.

### Saving and taking a whole side

| Command | Behavior |
| --- | --- |
| `save_conflict_resolution(worktreePath, path, content)` | Write the file → `git add` (mark as resolved) |
| `resolve_conflict_side(worktreePath, path, side)` | `git checkout --ours/--theirs -- <path>` then `git add` |

Frontend `MergeEditor`:

- Each conflict block offers 「用我方」 (use ours) / 「用对方」 (use theirs) / 「两者都要」 (keep both); the header offers 「全部用 {ours}」 (use ours for all) / 「全部用 {theirs}」 (use theirs for all).
- The result column assembles `linesFor()` in real time; the save button is disabled while any block is still unresolved.
- Binary or `truncated` degrades to choosing a side for the whole file.
- After a successful save, the workspace is written back and file status is refreshed, and the conflict count drops; the group header's 「继续」 (Continue) only becomes available once all conflicts are resolved.

### Continue / skip / abort

| Command | Semantics | Restriction |
| --- | --- | --- |
| `continue_operation` | `git merge --continue` / `git rebase --continue` | Conflicts still present → `UNRESOLVED_CONFLICTS` |
| `skip_operation` | `git rebase --skip` | Rebase only |
| `abort_operation` | `git merge --abort` / `git rebase --abort` | Discards resolved conflicts and returns to the pre-operation state |

`GIT_EDITOR=true` (injected centrally in `git/cli.rs`) ensures `--continue` cannot hang the IPC by spawning an editor.

## Stash

`actions.rs`:

| Command | Underlying | Edge case |
| --- | --- | --- |
| `stash_save` | `git stash push --include-untracked [-m msg]` | On a clean worktree git returns 0 but stdout says "No local changes to save" → `STASH_EMPTY` |
| `stash_apply` | `git stash apply stash@{n}` | On conflict it returns the raw git error and leaves the worktree in the conflicted state |
| `stash_pop` | `git stash pop stash@{n}` | The stash is deleted only on success |
| `stash_drop` | `git stash drop stash@{n}` | Irreversible |

Batch deletion is handled by `StashManagerModal`: after selecting, the frontend calls `stash_drop` **in descending index order**; deleting `#0` first would shift `#1` down and drop the wrong entry. The entry point is the manage icon on the right of the 「贮藏」 (Stashes) group in the sidebar.

When reading stash contents, remember that **untracked files are in the third parent**: `stash_files` additionally compares "empty tree → index tree" to add an `untracked` entry; `stash_file_diff` falls back to `stash@{n}^3` when the first-parent diff is empty.

## Network operations

| Command | Implementation | Main error codes |
| --- | --- | --- |
| `fetch` | `git fetch --all --prune` | `REMOTE_NOT_FOUND`, `NETWORK_UNREACHABLE`, `AUTH_REQUIRED` |
| `pull` | `git fetch --all --prune`, then `git merge --no-edit @{u}` / `git rebase @{u}` / `git merge --ff-only @{u}` depending on the strategy | `NO_UPSTREAM`, `DIRTY_WORKTREE`, `PULL_NOT_FAST_FORWARD` (ff-only only) |
| `push` | `git push` | `PUSH_NO_UPSTREAM`, `AUTH_REQUIRED` |
| `pull_remote_branch` | `git fetch --prune <remote> <branch>`, then merge / rebase / ff-only against `FETCH_HEAD` | Detached HEAD or an explicitly chosen remote branch |
| `push_new_branch` | Validate the name → `git switch -c <branch>` → `git push -u <remote> <branch>` | `BRANCH_ALREADY_EXISTS` |

Error mapping lives in `actions.rs::map_network_error`: it matches on stderr keywords and puts the raw output in `detail`.

### Pull strategies

Both `pull` and `pull_remote_branch` accept a `strategy`: `merge` (default) / `rebase` / `ff-only`, taken from the `pullStrategy` setting. The implementation fetches first and then merges/rebases, so ahead/behind counts are accurate and a repo's `pull.rebase` config cannot silently change the behaviour.

The result is `PullOutcome { status, ahead, behind }`:

| status | Meaning |
| --- | --- |
| `up-to-date` | Nothing new on the remote |
| `fast-forwarded` | No divergence, moved forward directly |
| `merged` | Divergence resolved with a merge commit (`--no-edit`, Git's default message) |
| `rebased` | Local commits replayed on top of the remote |
| `conflict` | Conflicts produced; **not an error** — the merge/rebase state is kept and the UI switches to Files so the conflict banner takes over |

`NO_UPSTREAM` means the branch has no upstream; `DIRTY_WORKTREE` means uncommitted changes blocked the merge.
Fetch/Pull/Push in the frontend TopNav each have their own loading state (`netBusy`); on success they refresh branches, worktrees, and operation state.

### Detached-HEAD worktrees

- Pull: opens `DetachedSyncModal` to choose a remote + remote branch → `pull_remote_branch`.
- Push: only "create a new branch → push → set upstream" is allowed, with the default name `detached-xxxxx`; a red Alert explains that pushing directly to an existing remote branch is not allowed.
- Fetch is unrestricted.

## Integration points

- Changing the state machine: `operation.rs` (detection), `sync.rs` (transitions), `OperationState` fields, `ipc-contract.md`, and `MergeEditor` button availability.
- Changing the conflict alignment algorithm: chunk generation in `merge.rs` + `MergeEditor` rendering + the label assertion tests in `sync.rs`.
- Changing the network policy: `actions.rs::map_network_error`, the TopNav error hints, and the known limitations in the README.
- Changing stash behavior: stash reading in `status.rs` (don't break the `^3` logic), `StashView`, and the stash section of `ActionBar`.
