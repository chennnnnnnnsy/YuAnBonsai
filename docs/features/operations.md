# 合并、变基、贮藏与同步

## 状态检测

命令 `get_operation_state(worktreePath)` → `src-tauri/src/git/operation.rs::state`。

判定依据（全部通过 `git rev-parse --git-path <file>` 解析出真实路径）：

| 文件/目录 | kind |
| --- | --- |
| `MERGE_HEAD` | `merge` |
| `rebase-merge/` | `rebase`（交互式变基） |
| `rebase-apply/` | `rebase`（am 风格） |
| `CHERRY_PICK_HEAD` | `cherry-pick` |
| `REVERT_HEAD` | `revert` |
| 都没有 | `none` |

> worktree 的 `.git` 是一个**文件**（内容 `gitdir: …`），不能拼 `.git/MERGE_HEAD`。必须走 `--git-path`，这是踩过的坑。

其他字段：

- `conflicted`：`git status --porcelain` 里 `U*` / `AA` / `DD` 等冲突条目。
- `progress`：读 `rebase-merge/{msgnum,end}` 或 `rebase-apply/{next,last}`，格式 `2/5`。
- `upstream`：merge 时用 `MERGE_HEAD` 反查本地分支名（`git for-each-ref --points-at <hash> --format=%(refname:short) refs/heads`），查不到退回短 hash；rebase 时读 `rebase-merge/onto`。
- `canContinue = conflicted.is_empty()`；`canSkip = kind === 'rebase'`；`canAbort = inProgress`。

## 发起

`sync.rs`：

```rust
pub fn merge(worktree_path: &str, branch: &str, no_ff: bool) -> AppResult<SyncOutcome>
pub fn rebase(worktree_path: &str, upstream: &str) -> AppResult<SyncOutcome>
```

前置检查：

1. `ensure_clean`：`git status --porcelain` 非空 → `DIRTY_WORKTREE`（不允许带着改动合并/变基）。
2. `ensure_no_operation`：已有操作 → `OPERATION_IN_PROGRESS`。
3. 目标分支/上游必须能解析 → 否则 `INVALID_REF`。
4. merge 固定 `git merge --no-ff <branch>`（前端也固定传 `noFf: true`）；rebase 用 `git rebase <upstream>`。

返回 `SyncOutcome { status, state }`：`clean` 表示直接完成；`conflicts` 表示停在冲突态，前端应自动切到工作区视图的「冲突」分组。

## 冲突解决

### 三栏数据

`get_conflict_file(worktreePath, path)` → `merge.rs::conflict_file`：

1. 从 index 读 stage 1/2/3 的 blob（base / ours / theirs）。
2. 按行做三方对齐，产出 `chunks`：
   - `same`：三方相同
   - `ours` / `theirs`：只有一侧改动
   - `both`：两侧改成一样
   - `conflict`：真冲突
3. 每个 chunk 带三侧的起始行号与行内容；超过行数上限置 `truncated=true`。
4. `oursLabel` / `theirsLabel` 是**角色键**（`current` / `incoming` / `upstream` / `replay`），不是中文。

角色语义：

| kind | ours 角色 | theirs 角色 |
| --- | --- | --- |
| merge | `current`（当前分支） | `incoming`（被合入） |
| rebase | `upstream`（上游） | `replay`（待重放的提交） |

rebase 的 ours/theirs 与直觉相反，所以标签必须由后端给，前端不推断。

### 保存与整侧采用

| 命令 | 行为 |
| --- | --- |
| `save_conflict_resolution(worktreePath, path, content)` | 写文件 → `git add`（标记已解决） |
| `resolve_conflict_side(worktreePath, path, side)` | `git checkout --ours/--theirs -- <path>` 再 `git add` |

前端 `MergeEditor`：

- 每块冲突有「用我方 / 用对方 / 两者都要」，头部有「全部用 {ours} / 全部用 {theirs}」。
- 结果列实时拼出 `linesFor()`；保存按钮在还有未选择块时禁用。
- 二进制或 `truncated` 退化为整文件选边。
- 保存成功后回写工作区并刷新文件状态，冲突数减少；全部解决后组头的「继续」才可用。

### 继续 / 跳过 / 中止

| 命令 | 语义 | 限制 |
| --- | --- | --- |
| `continue_operation` | `git merge --continue` / `git rebase --continue` | 仍有冲突 → `UNRESOLVED_CONFLICTS` |
| `skip_operation` | `git rebase --skip` | 仅 rebase |
| `abort_operation` | `git merge --abort` / `git rebase --abort` | 放弃已解决的冲突，回到操作前 |

`GIT_EDITOR=true`（在 `git/cli.rs` 统一注入）保证 `--continue` 不会因为拉起编辑器而把 IPC 挂死。

## 贮藏

`actions.rs`：

| 命令 | 底层 | 边界 |
| --- | --- | --- |
| `stash_save` | `git stash push --include-untracked [-m msg]` | 干净工作区时 git 返回 0 但 stdout 是 "No local changes to save" → `STASH_EMPTY` |
| `stash_apply` | `git stash apply stash@{n}` | 冲突时返回 git 原始错误，工作区保留冲突态 |
| `stash_pop` | `git stash pop stash@{n}` | 成功才会删除该贮藏 |
| `stash_drop` | `git stash drop stash@{n}` | 不可恢复 |

批量删除由 `StashManagerModal` 完成：勾选后前端按 **index 降序** 逐个调用 `stash_drop`，否则删掉 `#0` 之后 `#1` 会变成 `#0`、后续条目会删错。入口在左栏「贮藏」分组右侧的管理图标。

读取贮藏内容时注意 **未跟踪文件在第三父提交**：`stash_files` 会额外比较「空树 → 索引树」补一条 `untracked`；`stash_file_diff` 在第一父 diff 为空时回落到 `stash@{n}^3`。

## 网络操作

| 命令 | 实现 | 主要错误码 |
| --- | --- | --- |
| `fetch` | `git fetch --all --prune` | `REMOTE_NOT_FOUND`、`NETWORK_UNREACHABLE`、`AUTH_REQUIRED` |
| `pull` | 先 `git fetch --all --prune`，再按策略 `git merge --no-edit @{u}` / `git rebase @{u}` / `git merge --ff-only @{u}` | `NO_UPSTREAM`、`DIRTY_WORKTREE`、`PULL_NOT_FAST_FORWARD`（仅 `ff-only` 策略） |
| `push` | `git push` | `PUSH_NO_UPSTREAM`、`AUTH_REQUIRED` |
| `pull_remote_branch` | `git fetch --prune <remote> <branch>` 后对 `FETCH_HEAD` 执行 merge / rebase / ff-only | 游离头或显式指定远程分支时使用 |
| `push_new_branch` | 校验名 → `git switch -c <branch>` → `git push -u <remote> <branch>` | `BRANCH_ALREADY_EXISTS` |

错误映射在 `actions.rs::map_network_error`：按 stderr 关键字匹配，原始输出放 `detail`。

### 拉取策略

`pull` / `pull_remote_branch` 都接受 `strategy`：`merge`（默认）/ `rebase` / `ff-only`，来自设置里的 `pullStrategy`。实现上先 `fetch` 再 merge/rebase，好处是「领先 / 落后」数量准确，也不会被仓库的 `pull.rebase` 配置悄悄改变行为。

返回 `PullOutcome { status, ahead, behind }`：

| status | 含义 |
| --- | --- |
| `up-to-date` | 远端没有新提交 |
| `fast-forwarded` | 本地没有分叉，直接快进 |
| `merged` | 分叉后生成合并提交（`--no-edit`，使用 Git 默认合并信息） |
| `rebased` | 本地提交被重放到远端之上 |
| `conflict` | 产生冲突；**不算错误**，保留合并 / 变基现场，前端自动切到「文件状态」让冲突横幅接管 |

`NO_UPSTREAM` 表示当前分支没有上游，需要先设置跟踪分支；`DIRTY_WORKTREE` 表示未提交改动挡住了合并。
前端 TopNav 的 Fetch/Pull/Push 各自有 loading 状态（`netBusy`），成功后刷新分支、工作区与操作状态。

### 游离头工作区

- Pull：弹 `DetachedSyncModal`，选远程 + 远程分支 → `pull_remote_branch`。
- Push：只允许「新建分支 → 推送 → 绑定」，默认名 `detached-xxxxx`，红色 Alert 说明不允许直接推已有远程分支。
- Fetch 不受限制。

## 联动点

- 改状态机：`operation.rs`（检测）、`sync.rs`（流转）、`OperationState` 字段、`ipc-contract.md`、`MergeEditor` 的按钮可用性。
- 改冲突对齐算法：`merge.rs` 的 chunk 生成 + `MergeEditor` 渲染 + `sync.rs` 里的标签断言测试。
- 改网络策略：`actions.rs::map_network_error`、TopNav 的错误提示、README 的已知限制。
- 改贮藏行为：`status.rs` 的 stash 读取（别破坏 `^3` 逻辑）、`StashView`、`ActionBar` 的贮藏分支。
