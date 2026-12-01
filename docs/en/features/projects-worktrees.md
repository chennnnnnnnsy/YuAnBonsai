# Projects and Worktrees

## Projects

A "project" = one local Git repository, identified by the **absolute path of its main worktree** (`ProjectEntry.path`).
`name` is taken from the directory name and used for display; renaming the directory makes two entries appear in the list, which is a known limitation.

### Persistence

- Location: `appConfigDir()/projects.json`
  - macOS: `~/Library/Application Support/com.yuanbonsai.desktop/projects.json`
  - Linux: `~/.config/yuanbonsai/projects.json`
  - Windows: `%APPDATA%\yuanbonsai\projects.json`
- Reading/writing: `src-tauri/src/projects.rs`
  - `read_projects(file)`: returns an empty list if the file is missing or fails to parse; it never throws (so a bad file cannot hang startup).
  - `write_projects(file, projects)`: writes `projects.json.tmp` first, then renames it, avoiding a half-written file on power loss.
  - `touch_at(file, path)`: canonicalizes, then upserts; `lastOpenedAt` is `max(existing) + 1`, keeping the order stable within the same second.
  - The list is always returned sorted by `lastOpenedAt` descending.

### Startup bootstrap

`bootstrap()` in `src/stores/useProjectStore.ts`:

1. `projectApi.loadProjects()` fills the list.
2. It tries, in order: `localStorage['yuanbonsai:last-project']` → the first item in the list.
3. It calls `openProject(path, { silent: true })`; on failure it **shows no error**, clears the localStorage key, and returns to the welcome page.
4. On success it selects the current branch by default:
   - has a branch → `useNavStore.select({ type: 'LOCAL_BRANCH', name })` + `setMainView('FILE_LIST')`
   - detached HEAD → `reset()` + `setMainView('COMMIT_GRAPH')`

### Open / create / clone / remove

| Action | Frontend entry | Command | Notes |
| --- | --- | --- | --- |
| Import | `ProjectModals.NewProjectModal` | `open_repo` + `touch_project` | Directory selection uses the dialog plugin |
| Create | `NewProjectModal` | `init_project` | The directory must not exist or must be empty; `git init -b main` |
| Clone | `CloneProjectModal` | `clone_project` | Target already exists → `TARGET_EXISTS`; failure → `CLONE_FAILED` |
| Remove | `RemoveProjectModal` | `remove_project(path, deleteDisk)` | The disk is deleted only when 「同时删除本地文件」 (also delete local files) is checked |

Removal safeguards (`projects.rs::remove_at`):
- The path passed in must be the **main worktree**, otherwise `PROJECT_NOT_MAIN` (to avoid deleting an entire project from one of its worktrees).
- When deleting from disk, first run `worktree::remove(..., force=true)` for every non-main worktree, then `remove_dir_all` the main directory, and finally remove the entry from the list.
- Removing from the list only (`deleteDisk=false`) does not touch the disk.

## Worktrees

### Binding rules

1. A local branch is checked out by **at most** one worktree (a constraint of git itself).
2. The main worktree is special: while unbound, it can switch to another unbound branch via the dropdown (internally this is `checkout_branch`).
3. Non-main worktrees cannot switch branches — the backend `worktree::checkout` returns `WORKTREE_CANNOT_SWITCH` directly, and the frontend `Sidebar.handleLocalBranch` also blocks it early with a prompt.
4. A detached-HEAD worktree has no bound branch: `branch = null`, `isDetached = true`.

### Listing and ordering

`git/worktree.rs::list()` runs `git worktree list --porcelain` and parses the result into `WorktreeInfo`.
The `createdAt` algorithm (`creation_stamp`):

1. The main worktree returns 0.
2. For the rest, `git rev-parse --absolute-git-dir` yields that worktree's administrative directory (usually `<repo>/.git/worktrees/<name>`).
3. Take `metadata().created()` of that directory; when it is unavailable (older filesystems), fall back to `modified()`.

Frontend `src/lib/worktree.ts::sortWorktrees()`: the main worktree is always first, the rest are sorted by `createdAt` ascending, with the path as the tiebreaker within the same second. The worktree group in the left sidebar and the management modal both use this order.

### Create

Command: `create_worktree(repo_path, target, mode, branch?, newBranch?, startPoint?)`
Implementation: `src-tauri/src/git/worktree.rs::create`

| mode | git arguments | Required |
| --- | --- | --- |
| `existing` | `worktree add <target> <branch>` | `branch` |
| `new` | `worktree add -b <newBranch> <target> <startPoint>` | `newBranch`; `startPoint` is optional (defaults to HEAD) |
| `detached` | `worktree add --detach <target> <rev>` | `startPoint` (tag/branch/commit) |

Validation order:
1. `target` must be an absolute path (`INVALID_ARGUMENT`).
2. The parent directory must exist (`PATH_NOT_FOUND`), and `target` itself must not exist (`WORKTREE_PATH_EXISTS`).
3. `existing`: the branch must exist (`BRANCH_NOT_FOUND`) and must not be occupied by another worktree (`WORKTREE_BRANCH_IN_USE`).
4. `new`: the branch name must be valid (`INVALID_BRANCH_NAME`) and not already taken (`BRANCH_ALREADY_EXISTS`).
5. `detached`: the rev must resolve (`REF_NOT_FOUND`).
6. On success, call `list()` again and return the newly created entry.

Frontend path recommendations:
- Bound branch: `deriveWorktreeTarget(repoPath, branch)` → sibling directory `<repo>-<escaped branch>` (`/` becomes `-`).
- Detached HEAD: `deriveDetachedTarget(repoPath)` → `<repo>-<7 lowercase alphanumeric characters>`.

### Delete

Command: `remove_worktree(repo_path, path, force)` → `src-tauri/src/git/worktree.rs::remove`
Decision order (also the error-code order):

1. Worktree not found → `WORKTREE_NOT_FOUND`
2. It is the main worktree → `WORKTREE_IS_MAIN`
3. The directory no longer exists (ghost entry) → run `git worktree prune` and return the new list (treated as success)
4. `isLocked && !force` → `WORKTREE_LOCKED`
5. `git status --porcelain` is non-empty and `!force` → `WORKTREE_DIRTY`; `detail` is a summary of the first 20 changed lines + `… 共 N 处改动` (N changes in total)
6. Run `git worktree remove <path>`; add `--force` when `force` is set, and another `--force` when the worktree is locked

The two-step deletion in the frontend `WorktreeManagerModal`:
- the first attempt uses `force=false`;
- if `WORKTREE_DIRTY` or `WORKTREE_LOCKED` comes back, show a confirmation dialog explaining that changes will be discarded, and retry with `force=true` once the user confirms.

### Deleting a branch together with its worktree

`delete_branch_with_worktree(repo_path, branch, force)`:
- first find the worktree bound to the branch and remove it using the deletion flow above;
- then run `git branch -d|-D`;
- return the new `WorktreeInfo[]`.

Used by the 「管理分支」 (Manage Branches) modal to delete a branch bound to a non-main worktree.

## Data flow: from worktree to right pane

```
Sidebar click on a worktree
  → useRepoStore.selectWorktree(path)   // openRepo(path)
  → useNavStore.select({ type: 'LOCAL_BRANCH', name: worktree.branch })
  → useViewStore.setMainView('FILE_LIST')
  → RightPane effect: useWorkspaceStore.load() + useOperationStore.load()
```

Detached-HEAD worktree: `reset()` + `COMMIT_GRAPH`, because the file status tab is only shown for local branches.

## Integration points

- Changing `WorktreeInfo`: `models.rs`, `types.ts`, `worktree.rs::parse_porcelain`, `sortWorktrees`.
- Changing the worktree ordering rules: `src/lib/worktree.ts::sortWorktrees` + `Sidebar`, `WorktreeManagerModal`.
- Changing binding/switching rules: `worktree.rs::checkout`, `useRepoStore.selectBranch`, `Sidebar.handleLocalBranch`, and the dropdown option filtering in `ActionBar` (it lists only branches not bound to another worktree).
- Deleting a project (including disk deletion): `projects.rs::remove_at`; note that worktrees must be removed before the main directory.

## 0.1.2 UI update (entry points and dialogs)

- "Manage worktrees" moved from the top bar to the right of the "Worktrees" group header in the sidebar; the top bar keeps only the project dropdown and `Fetch / Pull / Push`.
- The create-worktree dialog now has a "Browse…" button next to the target path that opens the system folder picker and appends a directory name (detached worktrees still use `{project}-{7 random chars}`).
- All three creation modes accept local branches, remote branches and tags as start points. "Existing branch" only lists remote branches that are not checked out anywhere and have **no same-named local branch** (picking one first creates the local branch, then the worktree).
- The manage-worktrees, manage-branches and manage-stashes dialogs all have a search box.
