# IPC 契约

前端通过 `src/api/git.ts` 里的 7 组封装调用，底层都是 `invoke('<command>', { ... })`。
参数名在 JS 侧用 camelCase，Tauri 会自动映射到 Rust 的 snake_case 形参。

> 约定：所有命令返回 `AppResult<T>`，失败时抛出 `{ code, message, detail }`。
> 前端用 `normalizeError()` 统一成 `AppErrorPayload`。

## 1. 仓库与历史（`gitApi`）

| 命令 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `open_repo` | `path` | `RepoInfo` | 打开目录；`rootPath` 是所属工作区，`name` 取主工作区名 |
| `get_worktrees` | `repoPath` | `WorktreeInfo[]` | porcelain 解析，第一项是主工作区 |
| `get_branches` | `worktreePath` | `BranchList` | 本地/远程/标签；本地当前分支置顶 |
| `get_commit_graph` | `worktreePath`、`limit`、`offset`、`rev?` | `CommitNode[]` | `rev` 形如 `refs/remotes/origin/main`；不传则走 HEAD |
| `watch_worktree` | `path` | `()` | 启动/替换当前工作区的文件监听；重复调用会替换旧监听 |

`limit` 默认 200、最大 1000（后端 clamp）。分页用 `offset`，每次从 HEAD（或 `rev`）重新走图。

## 2. 工作区（worktree）

| 命令 | 参数 | 返回 |
| --- | --- | --- |
| `create_worktree` | `repoPath`、`target`、`mode`、`branch?`、`newBranch?`、`startPoint?` | `WorktreeInfo` |
| `remove_worktree` | `repoPath`、`path`、`force` | `WorktreeInfo[]` |
| `checkout_branch` | `worktreePath`、`branch` | `RepoInfo` |

`mode`：`existing`（检出现有分支）/ `new`（`-b` 新分支）/ `detached`（游离头）。

## 3. 文件状态、Diff、提交内容

| 命令 | 参数 | 返回 |
| --- | --- | --- |
| `get_workspace_status` | `worktreePath` | `FileStatus[]` |
| `get_file_diff` | `worktreePath`、`filePath`、`staged` | `FileDiff` |
| `get_commit_files` | `worktreePath`、`hash` | `CommitFile[]` |
| `get_commit_file_diff` | `worktreePath`、`hash`、`filePath` | `FileDiff` |
| `get_stashes` | `worktreePath` | `StashInfo[]` |
| `get_stash_files` | `worktreePath`、`index` | `CommitFile[]` |
| `get_stash_file_diff` | `worktreePath`、`index`、`filePath` | `FileDiff` |

## 4. 暂存、提交、丢弃、贮藏

| 命令 | 参数 | 说明 |
| --- | --- | --- |
| `stage_file` | `worktreePath`、`filePath` | `git add -- <path>` |
| `unstage_file` | `worktreePath`、`filePath` | `git restore --staged`，unborn HEAD 退回 `git rm --cached` |
| `stage_all` | `worktreePath` | `git add -A -- .` |
| `unstage_all` | `worktreePath` | `git restore --staged -- .` |
| `discard_file` | `worktreePath`、`filePath`、`untracked` | 已跟踪还原，未跟踪 `git clean -fd` |
| `discard_all` | `worktreePath`、`includeUntracked` | 全部还原；可选清掉未跟踪 |
| `commit` | `worktreePath`、`message` | 走 stdin（`git commit -F -`），空信息拒绝 |
| `stash_save` | `worktreePath`、`message?` | `git stash push --include-untracked` |
| `stash_apply` / `stash_pop` / `stash_drop` | `worktreePath`、`index` | `stash@{index}` |

## 5. 合并 / 变基 / 冲突

| 命令 | 参数 | 返回 |
| --- | --- | --- |
| `get_operation_state` | `worktreePath` | `OperationState` |
| `merge_branch` | `worktreePath`、`branch`、`noFf` | `SyncOutcome` |
| `rebase_onto` | `worktreePath`、`upstream` | `SyncOutcome` |
| `continue_operation` | `worktreePath` | `SyncOutcome` |
| `abort_operation` | `worktreePath` | `SyncOutcome` |
| `skip_operation` | `worktreePath` | `SyncOutcome` |
| `get_conflict_file` | `worktreePath`、`path` | `ConflictFile` |
| `save_conflict_resolution` | `worktreePath`、`path`、`content` | `()`（写文件后 `git add`） |
| `resolve_conflict_side` | `worktreePath`、`path`、`side` | `()`（`ours` / `theirs`） |

`merge_branch` 的前端固定传 `noFf: true`（保留合并提交）。

## 6. 项目与分支

| 命令 | 参数 | 返回 |
| --- | --- | --- |
| `load_projects` | — | `ProjectEntry[]` |
| `touch_project` | `path` | `ProjectEntry[]` |
| `remove_project` | `path`、`deleteDisk` | `ProjectEntry[]` |
| `init_project` | `path` | `ProjectEntry` |
| `clone_project` | `url`、`target` | `ProjectEntry` |
| `create_branch` | `worktreePath`、`name`、`startPoint?` | `()` |
| `delete_branch` | `worktreePath`、`name`、`force` | `()` |
| `delete_branch_with_worktree` | `repoPath`、`branch`、`force` | `WorktreeInfo[]` |
| `rename_branch` | `worktreePath`、`oldName`、`newName` | `()` |
| `create_tag` | `worktreePath`、`name`、`message?`、`target?` | `()` |
| `checkout_remote` | `worktreePath`、`remoteRef`、`localName` | `RepoInfo` |

## 7. 同步与设置

| 命令 | 参数 | 返回 |
| --- | --- | --- |
| `fetch` | `worktreePath` | `()`（`fetch --all --prune`） |
| `pull` | `worktreePath`、`strategy?`（`merge`/`rebase`/`ff-only`） | `PullOutcome` |
| `push` | `worktreePath` | `()` |
| `pull_remote_branch` | `worktreePath`、`remote`、`branch`、`strategy?` | `PullOutcome`（游离头 pull 用） |
| `push_new_branch` | `worktreePath`、`branch`、`remote` | `()`（游离头 push：新建分支 → 推送 → 绑定） |
| `get_settings` | — | `AppSettings` |
| `save_split_ratio` | `ratio` | `AppSettings` |
| `save_commit_detail_ratio` | `ratio` | `AppSettings` |
| `save_pull_strategy` | `strategy`（`merge`/`rebase`/`ff-only`） | `AppSettings` |
| `get_open_with` | — | `OpenWithOption[]`（带 `installed`） |
| `default_open_with` | — | `OpenWithEntry[]` |
| `save_open_with` | `entries` | `AppSettings` |
| `open_path_with` | `entry`、`path` | `()` |

## 事件（后端 → 前端）

文件监听（`src-tauri/src/watcher.rs`，`notify` crate）向前端发两个事件：

| 事件 | 触发 | 前端行为 |
| --- | --- | --- |
| `workspace://files-changed` | 工作区内文件新增/修改/删除（忽略 `node_modules`、`target`、`dist`、`.git`、编辑器临时文件） | 250ms 防抖后 `useWorkspaceStore.refresh()` |
| `workspace://repo-changed` | `.git/HEAD`、`.git/refs` 变化（外部 commit / checkout / reset） | 刷新 HEAD 与分支，并 `notifyRepoChanged()` 让提交历史重拉；若当前选中项是本地分支，跟随 HEAD 更新 |

窗口重新获得焦点时会额外刷新一次文件状态，作为 watcher 丢事件的兜底。

## 错误码

错误码用于前端分支判断，`detail` 里是原始 stderr / libgit2 信息，可直接展示或折叠。

| 分组 | 错误码 |
| --- | --- |
| 仓库/路径 | `NOT_A_REPOSITORY`、`BARE_REPOSITORY`、`PATH_NOT_FOUND`、`INVALID_ARGUMENT`、`IO_ERROR`、`GIT_LIB_ERROR` |
| CLI | `GIT_CLI_FAILED`、`GIT_CLI_UNAVAILABLE` |
| 工作区 | `WORKTREE_PATH_EXISTS`、`WORKTREE_NOT_FOUND`、`WORKTREE_BRANCH_IN_USE`、`WORKTREE_IS_MAIN`、`WORKTREE_LOCKED`、`WORKTREE_DIRTY`、`WORKTREE_CANNOT_SWITCH` |
| 分支/标签 | `BRANCH_REQUIRED`、`BRANCH_NOT_FOUND`、`BRANCH_ALREADY_EXISTS`、`BRANCH_NOT_MERGED`、`INVALID_BRANCH_NAME`、`TAG_ALREADY_EXISTS`、`REF_NOT_FOUND`、`INVALID_REF` |
| 提交/暂存 | `COMMIT_MESSAGE_EMPTY`、`NOTHING_TO_COMMIT`、`COMMIT_NOT_FOUND`、`INVALID_COMMIT_HASH`、`DISCARD_FAILED`、`STASH_EMPTY`、`STASH_NOT_FOUND` |
| 检出 | `CHECKOUT_CONFLICT`、`LOCAL_CHANGES_OVERWRITTEN` |
| 操作 | `OPERATION_IN_PROGRESS`、`NO_OPERATION`、`UNRESOLVED_CONFLICTS`、`SYNC_CONFLICT`、`UNSUPPORTED_OPERATION`、`NOT_CONFLICTED` |
| 同步 | `AUTH_REQUIRED`、`PUSH_NO_UPSTREAM`、`PULL_NOT_FAST_FORWARD`、`REMOTE_OUT_OF_DATE`、`REMOTE_NOT_FOUND`、`NETWORK_UNREACHABLE`、`NETWORK_FAILED` |
| 项目/配置 | `PROJECT_NOT_FOUND`、`PROJECT_NOT_MAIN`、`TARGET_EXISTS`、`CLONE_FAILED`、`CONFIG_UNAVAILABLE`、`CONFIG_WRITE_FAILED`、`SETTINGS_SERIALIZE_FAILED` |
| 其他 | `OPEN_WITH_FAILED`、`DIRTY_WORKTREE` |

前端对特定码有分支逻辑，改动时要全局搜索：

| 错误码 | 前端行为 |
| --- | --- |
| `WORKTREE_DIRTY` / `WORKTREE_LOCKED` / `BRANCH_NOT_MERGED` | 弹出“强制删除/强制操作”二次确认 |
| `UNRESOLVED_CONFLICTS` | 提示先解决冲突，`continue` 按钮处于禁用态 |
| `PROJECT_NOT_MAIN` | 拒绝从非主工作区删除项目 |
| `STASH_EMPTY` | 提示“没有可贮藏的改动” |

## 新增命令的步骤

1. 在 `src-tauri/src/git/*` 或对应模块实现返回 `AppResult<T>` 的函数。
2. `src-tauri/src/main.rs` 加 `#[tauri::command]` 薄封装，并加进 `generate_handler![...]`。
3. `src/api/git.ts` 加到合适的分组对象里，参数用 camelCase。
4. 新结构体同时加到 `models.rs` 与 `api/types.ts`。
5. 更新本文档的对应表格。
