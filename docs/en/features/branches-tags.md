# Branches and Tags

## Branch name validation

The frontend `src/lib/worktree.ts::branchNameError(raw)` and the backend `src-tauri/src/git/branch_ops.rs::valid_branch_name` use the **same rule set** (aligned with `git check-ref-format --branch`):

Rejected:

| Case | Example |
| --- | --- |
| Empty, starts with `-` | `-x` |
| Spaces, `~ ^ : ? * [ \` | `a b`, `a^b` |
| `..`, `@{` | `a..b`, `a@{1}` |
| `/` at the start/end, doubled, or adjacent to `.` | `/a`, `a/`, `a//b`, `a/.b` |
| A segment starting with `.` or ending with `.lock` | `.a`, `a.lock` |
| Ending with `.` | `a.` |
| A lone `@` or `HEAD` | `@` |

Allowed: upper/lower case, Chinese characters, digits, `/`, `-`, `_`, `.` (outside the forbidden cases above).

> Historical bug: the old code wrote `!validateBranchName(...)`, treating "valid (returns null)" as invalid, so `hotfix/2202020` was rejected. The return type is now `BranchNameError | null`, which makes the semantics explicit.

The frontend returns an **i18n key** (`branch.nameError.*`), so the create-branch modal, the create-worktree modal, and rename all show localized errors.

## Switching

### Main worktree

The branch name in the right pane is a plain-text button; clicking it opens a popover:

1. A filter input at the top (`branch.filterPlaceholder`).
2. Below it, the local branches **not bound to another worktree**, with the current one checked.
3. Selecting one → `useRepoStore.selectBranch(name)`:
   - if the branch is already bound to a worktree → `openRepo(that worktree's path)` directly (no checkout);
   - otherwise → `checkout_branch(current worktree, name)`; on failure an error code is returned (e.g. `CHECKOUT_CONFLICT`).
4. On success → `useNavStore.select({ type: 'LOCAL_BRANCH', name })`.

### Non-main worktree

The branch name is read-only. Clicking another branch in the left sidebar:

- If that branch has a bound worktree → switch to it (allowed).
- If it has no binding and the current view is a worktree view → `Sidebar.handleLocalBranch` calls `message.warning(t('worktree.cannotSwitch'))` early and sends no request.
- Backend fallback: `worktree::checkout` returns `WORKTREE_CANNOT_SWITCH` for non-main worktrees.

## Checking out a remote branch

`branch_ops.rs::checkout_remote(worktree_path, remote_ref, local_name)`:
- a local branch with the same name already exists → `BRANCH_ALREADY_EXISTS`;
- otherwise `git checkout -b <local> --track <remote_ref>`, returning the new `RepoInfo`.

UI rule: when a remote branch is selected in the left sidebar, the 「检出为本地分支」 (Check out as local branch) button is always shown; **when a local branch with the same name already exists it is disabled, with the tooltip 「已有同名的本地分支。」 (a local branch with the same name already exists)** (the check lives in `src/lib/gitRefs.ts::hasLocalBranch`). The remote-branch view no longer renders the "can be checked out" subtitle, nor the 「打开目录」 (open directory) menu — the latter only appears for a local branch, which has a bound worktree.

## Create / rename / delete

| Operation | Frontend | Command | Notes |
| --- | --- | --- | --- |
| Create | `NewBranchModal` (the "+" in the left sidebar or the manage-branches modal) | `create_branch(worktreePath, name, startPoint?)` | The start point defaults to the current HEAD; a local branch / remote branch / tag can be selected |
| Rename | `BranchManagerModal`, inline | `rename_branch(worktreePath, oldName, newName)` | `git branch -m` |
| Delete | `BranchManagerModal`, inline / bulk | `delete_branch(worktreePath, name, force)` | `-d` fails (not merged) → `BRANCH_NOT_MERGED`; `force=true` uses `-D` |
| Delete (with worktree) | Same as above, when the branch is bound to a non-main worktree | `delete_branch_with_worktree(repoPath, branch, force)` | Remove the worktree first, then the branch |

### Manage-branches modal (`src/components/branch/BranchManagerModal.tsx`)

- List: all local branches, showing whether each one is HEAD, the bound worktree path (`boundTo`), or 「未绑定」 (unbound) (`unbound`).
- Multi-select: the current branch of the main worktree cannot be selected (hint `currentNoDelete`); the bulk delete button shows the number selected.
- Retry on failure: `FORCEABLE = new Set(['BRANCH_NOT_MERGED', 'WORKTREE_DIRTY', 'WORKTREE_LOCKED'])`; on a match, a second confirmation dialog appears, and the retry uses `force=true`.
- Branches bound to another worktree: before deleting, the hint `branch.deleteWithWorktree` appears (the worktree will be deleted as well).
- Bottom: create branch, delete selected, close.

### The "branch operations" menu for each worktree

`ActionBar`'s `分支操作` (Branch Operations) only applies to the **currently checked-out branch**:

| Item | Condition | Behavior |
| --- | --- | --- |
| Merge | Always | Modal to choose the source (local + remote, searchable), always `--no-ff` |
| Rebase | Always | Modal to choose the upstream, defaulting to `origin/<branch>` and otherwise `main`, with a red warning |
| Rename | Always | Modal to enter a new name |
| Delete | Shown only when the current worktree is **not the main worktree** (`isMainBranch` is false) | Deletes the branch together with its worktree; not offered for the main worktree, to avoid deleting the only checkout |

Branch deletion for the main worktree always goes through the 「管理分支」 (Manage Branches) modal.

## Tags

`create_tag(worktreePath, name, message?, target?)`:
- empty `message` → lightweight tag (`git tag name [target]`);
- with a message → annotated tag (`git tag -a name -m message [target]`);
- already exists → `TAG_ALREADY_EXISTS`.

Frontend: the "+" to the right of the 「标签」 (Tags) group in the left sidebar opens `NewTagModal` (name, optional message, optional target).
There is no separate tag detail view; selecting a tag shows the commit history it points to in the right pane (`rev = refs/tags/<name>`, computed by `RightPane`).

## Integration points

- Changing the validation rules: `branch_ops.rs::valid_branch_name` + `lib/worktree.ts::branchNameError` + the `branch.nameError.*` copy + tests on both sides (the backend already has `branch_name_rules_allow_normal_names_and_reject_invalid_ones`).
- Changing the "unbound branches" filter: `ActionBar`, `BranchManagerModal`, `useRepoStore.selectBranch`.
- Changing deletion semantics: `branch_ops.rs::delete_branch_with_worktree`, `BranchManagerModal`'s FORCEABLE set and confirmation copy.
- Changing tags: `branch_ops.rs::create_tag`, `NewTagModal`, the rev computation in `RightPane`.

## 0.1.2 UI update (sidebar groups and branch actions)

- The sidebar now has four groups: **Worktrees / Branches (with nested "Local branches" and "Remote branches") / Tags / Stashes**. The "Manage worktrees", "Manage branches" and "Manage stashes" actions sit on the right of each group header, followed by the "+" shortcut.
- The top action area is flat: after the branch name come `Merge / Rebase / Rename / Delete / Open folder` as plain buttons — the "Branch actions" dropdown is gone. `Delete` only appears for non-main worktrees.
- Remote branches: the button is now **Create local branch**, which calls `create_branch(shortName, remoteRef)` — it only creates a same-named local branch with upstream tracking and does **not** check it out. When a local branch with that name already exists the button is disabled with the hint "A local branch with the same name already exists.".
- Manage-branches modal: search box at the top; split into "Local branches" and "Remote branches". Remote rows have no checkbox — only a "Create local branch" button.
- The start-point picker in the new-branch modal now lists remote branches too; creating from a remote branch makes `git branch` set up tracking automatically.

## 0.1.3 UI update (sidebar cleanup and branch tracking)

- The sidebar's "Branches" group no longer lists local branches; only remote branches remain. Local branches are reached through the "Worktrees" list and the main worktree's branch dropdown.
- The "Worktrees" and "Branches" headers keep only the manage action (the same list icon); the "+" shortcuts are gone. Creating a worktree or branch happens from the footer of the respective manager modal.
- The branch name in the right pane now matches other branch names (13px / 500), and `Merge / Rebase / Rename / Open folder` sit right after it. The main worktree's branch dropdown only lists local branches that are **not bound to any worktree** (with an empty hint when there are none).
- New branches do **not** set upstream by default. When the start point is a remote branch, a "Track this remote branch (set upstream)" checkbox appears below the picker, unchecked by default. The backend decides between `--track` / `--no-track` via `create_branch(..., track: Option<bool>)`.
- Manage-branches modal: the hint text moved below the search box, remote rows no longer show a "Local" tag, and "New branch" is now a primary button.
- In the create-worktree modal, "Existing branch" skips remotes whose same-named local branch exists or is bound to another worktree; choosing a remote first creates the same-named local branch (tracking) and then the worktree.
