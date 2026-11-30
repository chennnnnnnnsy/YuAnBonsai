# Architecture Overview

## Tech stack

| Layer | Choice |
| --- | --- |
| Desktop container | Tauri 2 |
| Backend | Rust (`src-tauri/`); Git reads use `git2`, writes use the system `git` CLI |
| Frontend | React 18 + TypeScript + Vite 6 |
| UI | Ant Design 6.7.2 (`defaultAlgorithm` + `compactAlgorithm`) |
| State | Zustand 5 (several stores split by domain) |
| Virtual scrolling | `@tanstack/react-virtual` 3 |
| i18n | Home-grown lightweight solution (`src/i18n/`, two flat key tables, Chinese and English) |

## Process and thread model

```
┌─────────────────────────────── WebView (frontend) ───────────────────────────────┐
│  React components → Zustand stores → src/api/git.ts (invoke wrappers)            │
└────────────────────────────────┬─────────────────────────────────────────────────┘
                                 │ Tauri IPC (JSON, camelCase args/returns)
┌────────────────────────────────▼─────────────────────────────────────────────────┐
│  Rust core process                                                               │
│  main.rs (57 #[tauri::command], thin wrappers)                                   │
│    ├── git/repo.rs graph.rs status.rs merge.rs   ← git2 (read-only)              │
│    ├── git/actions.rs sync.rs branch_ops.rs worktree.rs ← git CLI (write)        │
│    ├── projects.rs settings.rs open_with.rs      ← config & system integration   │
│    ├── watcher.rs                                ← file watcher (notify)         │
│    └── error.rs (unified AppError)                                               │
└──────────────────────────────────────────────────────────────────────────────────┘
```

- Commands are synchronous; Tauri runs them on a thread pool, so the frontend must not assume ordering and instead relies on the generation/ref counters in stores to drop stale responses.
- There are no resident background tasks and no local service port; the only port is Vite's 1420 (development only).

## Read/write separation (hard constraint)

| Operation | Implementation | Reason |
| --- | --- | --- |
| `open_repo`, `get_worktrees`, `get_branches`, `get_commit_graph` | `git2` | Read-only, fast in-process, no text parsing needed |
| `get_workspace_status`, `get_file_diff`, `get_commit_files`, `get_stashes`, three-way conflict content | `git2` | Structured access to index / tree / blob avoids parsing diff text |
| staging, commit, stash, fetch/pull/push, branch create/delete/rename, worktree, merge/rebase | system `git` CLI | Matches the behavior of the user's git environment; hooks/signing/credentials all work |

`git/cli.rs` builds commands uniformly: `LC_ALL=C`, `LANG=C`, `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`.
The first three guarantee English error messages and no hang on credential input; `GIT_EDITOR=true` prevents `--continue` from launching an editor and hanging the IPC call.

## Directory tree (key entries only)

```
src/
  main.tsx              # ConfigProvider (theme + locale) + AntdApp
  App.tsx               # Shell: TopNav / Sidebar / RightPane + error toasts
  api/
    types.ts            # Types mirroring the Rust models one-to-one
    git.ts              # 7 groups of invoke wrappers: gitApi/workspaceApi/projectApi/branchApi/operationApi/openWithApi/settingsApi
    errors.ts           # normalizeError / formatErrorDetail
  stores/               # Split by domain: project / repo / workspace / operation / nav / view / layout / i18n
  components/
    layout/             # TopNav Sidebar RightPane ActionBar SettingsModal DetachedSyncModal
    project/            # New/clone/remove project modals
    branch/             # New branch/tag, manage branches
    worktree/           # New worktree, manage worktrees
    graph/              # CommitGraph / CommitRow / CommitDetail
    workspace/          # WorkspaceView / StashView / DiffView / DiffModal / MergeModal / SplitPane
    merge/              # MergeEditor / OperationBanner
  hooks/useCommitGraph.ts
  i18n/{index.ts,messages.ts}
  lib/{path,time,worktree,gitRefs,fileStatus}.ts
  themes/sereneTheme.ts
  styles/global.css
src-tauri/src/
  main.rs               # Command registration + generate_handler
  models.rs             # All IPC data structures
  error.rs              # AppError { code, message, detail }
  projects.rs           # projects.json (appConfigDir)
  settings.rs           # settings.json (split ratios, detail height, open-with list)
  open_with.rs          # External editor/terminal detection and launch
  watcher.rs            # Worktree watcher emitting files/repo change events
  git/                  # See the table above
docs/                   # This documentation
```

## State ownership

| Store | Responsible for | Key fields |
| --- | --- | --- |
| `useProjectStore` | Project list, current project, startup bootstrap | `projects`, `currentProjectPath` |
| `useRepoStore` | Repo/worktree/branches, HEAD | `currentRepoPath`, `currentWorktreePath`, `currentBranch`, `isDetached`, `worktrees`, `branches` |
| `useNavStore` | Sidebar selection | `selection: NavSelection \| null` |
| `useViewStore` | Right-pane tabs and selection | `mainView`, `selectedCommit`, `selectedFile` |
| `useWorkspaceStore` | File status, stashes, write operations | `files`, `stashes`, `revision` |
| `useOperationStore` | In-progress merge/rebase | `state`, `busy` |
| `useLayoutStore` | Split ratios, detail overlay height | `splitRatio`, `detailRatio` |
| `useI18nStore` | Language | `locale` |

Cross-store coordination is explicit calls, not an event bus: for example, after switching worktrees, `useWorkspaceStore.load()` and `useOperationStore.load()` are triggered by an effect in `RightPane`.

## Typical data flows

**Opening a project**

```
TopNav "导入项目" (Import project) → dialog plugin picks a directory
  → useProjectStore.openProject(path)
    → gitApi.openRepo(path)            // returns RepoInfo (rootPath is the main worktree)
    → gitApi.getWorktrees(rootPath)
    → gitApi.getBranches(current worktree)
    → projectApi.touchProject(path)    // writes projects.json, refreshes the recent list
    → selects the current branch by default (clears the selection on a detached HEAD)
```

**Selecting a local branch**

```
Sidebar clicks a worktree / ActionBar dropdown switch
  → useRepoStore.selectBranch(name)
    → find the worktree bound to that branch; if the main worktree has no binding, checkout_branch
    → openRepo(worktree.path) refreshes HEAD
  → useNavStore.select({ type: 'LOCAL_BRANCH', name })
  → RightPane renders ActionBar + Tabs + WorkspaceView
```

**Commit history pagination**

```
CommitGraph mounts → useCommitGraph(worktreePath, revision, rev)
  → gitApi.getCommitGraph(..., limit=200, offset=0)
  → scrolling to the 12th row from the bottom → loadMore() appends using the current length as offset
  → a change in useWorkspaceStore.revision (after commit/discard) triggers a first-screen reload
```

## Performance constraints

- Commit history **must** use `@tanstack/react-virtual` + single-line SVG; DOM loops and Antd Table are forbidden.
- Row height is fixed at 40px and lane width at 16px, so virtual scrolling can compute positions by index without measuring.
- At most 1000 entries per request (`MAX_LIMIT`); the frontend pages 200 at a time.
- Diffs over 4000 lines are truncated and marked `truncated`, so that large files do not stall rendering.

## Safety and boundaries

- All paths must be absolute; the parent directory of a worktree target must exist.
- Only local repositories are operated on; there is no built-in account system, and SSH/HTTPS credentials are delegated to the system git.
- External editors are opened through an allowlist-style call in `open_with.rs`, with no shell concatenation.
