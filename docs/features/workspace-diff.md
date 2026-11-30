# 文件状态与 Diff

## 读：工作区状态

命令 `get_workspace_status(worktreePath)` → `src-tauri/src/git/status.rs::workspace_status`。

实现要点：

- 用 `repo.statuses()`，选项：`include_untracked`、`recurse_untracked_dirs`、`renames_head_to_index`、`renames_index_to_workdir`、`exclude_submodules`。
- 结果按**一条改动**建模：同一文件暂存后又修改，会产生两条（`staged=true` 与 `staged=false`）。
- 状态位映射：
  - 索引侧：`INDEX_NEW`→`added`、`INDEX_MODIFIED`→`modified`、`INDEX_DELETED`→`deleted`、`INDEX_RENAMED`→`renamed`、`INDEX_TYPECHANGE`→`typechange`
  - 工作区侧：`WT_NEW`→`untracked`、`WT_MODIFIED`→`modified`、`WT_DELETED`→`deleted`、`WT_RENAMED`→`renamed`、`WT_TYPECHANGE`→`typechange`
  - `CONFLICTED` 只在暂存侧记一条 `conflicted`，避免重复。
- 排序：暂存组在前，组内按 `path` 升序。
- 前端展示顺序是 **冲突 → 已暂存 → 未暂存**，由 `WorkspaceView` 重新分组，不依赖后端顺序。

## 读：Diff

命令与实现：

| 场景 | 命令 | 实现 |
| --- | --- | --- |
| 工作区/暂存区单文件 | `get_file_diff(worktreePath, filePath, staged)` | `status.rs::file_diff` |
| 提交里的文件 | `get_commit_file_diff(worktreePath, hash, filePath)` | `status.rs::commit_file_diff` |
| 贮藏里的文件 | `get_stash_file_diff(worktreePath, index, filePath)` | `status.rs::stash_file_diff` |

- `staged=true`：`diff_tree_to_index(head_tree, None)`；否则 `diff_index_to_workdir`，并开 `include_untracked` / `recurse_untracked_dirs` / `show_untracked_content`。
- 提交通常用 `diff_tree_to_tree(parent_tree, commit_tree)` + `find_similar()` 识别重命名；根提交按空树算。
- 贮藏：与第一个父提交 diff；**未跟踪文件在第三父提交**（`stash@{n}^3`），第一父为空时回落到第三父，并且 `stash_files` 会补一条 `untracked` 记录。
- 结构化输出：`hunks[]` → `lines[]`，每行带 `kind`（context/add/del）与两侧行号。
- `MAX_DIFF_LINES = 4000`：超过就置 `truncated=true` 并停止收集。
- 二进制：`is_binary=true`，`hunks` 为空，异常不抛。

## 界面结构

`WorkspaceView`（`src/components/workspace/WorkspaceView.tsx`）顶部是提交栏，下面是一个 `SplitPane`：

```
┌─────────────────────────────┬──────────────────────────┐
│ 冲突 (n)      [继续][跳过][中止] │                          │
│  ├ README.md               │   （点行后）单栏 Diff 预览   │
│ 已暂存 (n)         [Unstage All] │                          │
│  ├ src/config.ts  [−][⇔]   │                          │
│ 未暂存 (n)   [Stage All][Discard All] │                    │
│  ├ src/app.ts     [+][⇔]   │                          │
└─────────────────────────────┴──────────────────────────┘
```

规则：

| 位置 | 行为 |
| --- | --- |
| 行点击 | 右侧内嵌**单栏** `DiffView`（unified，`@@` 头 + 行号 + 符号） |
| 已暂存行尾 | 「取消暂存」按钮 + 「两栏对比」图标（打开 `DiffModal`） |
| 未暂存行尾 | 「暂存」按钮 + 「两栏对比」图标 + 红色「丢弃」图标（`modal.confirm` 二次确认，红字提示不可恢复） |
| 冲突行尾 / 行点击 | 打开三栏 `MergeModal`（`MergeEditor`，1280 宽） |
| 冲突组头右侧 | 继续 / 跳过（仅 rebase）/ 中止（Popconfirm 提示丢弃已解决冲突） |
| 已暂存组头 | Unstage All 图标 |
| 未暂存组头 | Stage All + Discard All 图标 |
| 工作区干净 | 只显示「工作区干净 · <branch>」，隐藏三个分组 |

冲突提示文案在组头：有冲突时显示「还有冲突文件未解决」（带数量），冲突清空但操作仍在进行时显示「逐个选中，用三栏合并挑选保留的行；全部解决后点右侧「继续」」。

## 写操作

`src-tauri/src/git/actions.rs`：

| 操作 | 实现 | 注意 |
| --- | --- | --- |
| 暂存 | `git add -- <path>` | 路径以 `--` 隔开，避免 `-` 开头被当参数 |
| 取消暂存 | `git restore --staged`；unborn HEAD 退回 `git rm --cached -r --quiet` | 空仓库没有 HEAD |
| 全部暂存 | `git add -A -- .` | |
| 全部取消暂存 | `git restore --staged -- .` | |
| 丢弃单个 | 已跟踪 `git restore --source=HEAD --staged --worktree -- <path>`；未跟踪 `git clean -fd -- <path>` | 空仓库还原失败 → `DISCARD_FAILED` |
| 全部丢弃 | 先 restore 全部，`includeUntracked` 时再 `git clean -fd` | 不可恢复 |
| 提交 | `git commit -F -`，信息走 stdin | 空信息本地拒绝（`COMMIT_MESSAGE_EMPTY`）；`nothing to commit` 与 `no changes added to commit` 都映射 `NOTHING_TO_COMMIT` |
| 贮藏 | `git stash push --include-untracked [-m msg]` | 干净工作区时 git 退出码 0 但输出 `No local changes to save` → 映射 `STASH_EMPTY` |

前端 `useWorkspaceStore` 的写操作都返回 `AppErrorPayload | null`，**不写全局 error**，由调用处就地展示（列表里的行内操作尤其需要）。
提交成功后 `revision += 1`，触发 `useCommitGraph` 重载。

## 分栏与比例

`SplitPane`（`src/components/workspace/SplitPane.tsx`）：

- 左列表 / 右预览，默认 40/60。
- 中间 5px 分隔条，`pointerdown` 开始拖拽，`pointermove` 更新比例，`pointerup` 调 `useLayoutStore.persist()` 写入 `settings.json`。
- 比例 clamp 到 0.2 ~ 0.7，避免一侧被拖到不可用。
- 文件状态与贮藏**共用**同一个比例。

`DiffModal`（两栏）：

- `buildRows(diff)` 把连续的 del/add 按行号对齐成左右两列，hunk 头单独一行。
- 未跟踪文件（`staged=false && status=untracked`）退化为单栏全文新增。
- 二进制 / 空 / 截断三态各有提示。

## 贮藏视图

`StashView`：

- 头部：`贮藏 · stash@N`，副标题 `On branch: message · 时间`（message 截断）。
- 主体：`SplitPane`，左侧文件清单、右侧单栏预览；行尾图标打开两栏 `DiffModal`（传 `stashIndex`）。
- Apply / Pop / Drop 在右栏 `ActionBar` 的贮藏分支里（Popconfirm 提示不可撤销）。

## 联动点

- 改状态枚举：`status.rs` 映射 + `src/lib/fileStatus.ts`（字母徽标/文案）+ `file-row` 样式 + i18n。
- 改分组或组头操作：`WorkspaceView` 的 `Group` 组件与 CSS `.file-group*`。
- 改 Diff 结构：`models.rs`、`types.ts`、`DiffView`（单栏）、`DiffModal`（两栏）、`MergeEditor`（三栏）与 `status.rs` 测试。
- 改比例范围：`settings.rs` 的 clamp、`useLayoutStore`、README 的说明三处一致。
