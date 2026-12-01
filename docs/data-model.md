# 数据模型

所有跨 IPC 的结构体在 Rust 侧 `src-tauri/src/models.rs`，TS 侧 `src/api/types.ts`，两侧字段一一对应，统一 camelCase。
新增字段时两边都要改，并且注意 **Rust 侧 `#[serde(rename_all = "camelCase")]`** 已经处理命名转换。

## 映射总表

| Rust | TypeScript | 用途 |
| --- | --- | --- |
| `RepoInfo` | `RepoInfo` | 打开仓库/切换分支后的仓库概览 |
| `WorktreeInfo` | `WorktreeInfo` | 一个工作区 |
| `BranchInfo` / `BranchList` | 同名 | 本地/远程分支与标签 |
| `CommitNode` / `GraphLine` | 同名 | 提交历史行与连线 |
| `FileStatus` | `FileStatus` | 工作区/暂存区的一条改动 |
| `StashInfo` | `StashInfo` | 一条贮藏 |
| `FileDiff` / `DiffHunk` / `DiffLine` | 同名 | 结构化 Diff |
| `CommitFile` | `CommitFile` | 提交或贮藏里的文件条目 |
| `OperationState` / `SyncOutcome` | 同名 | 进行中的合并/变基 |
| `ConflictFile` / `ConflictChunk` | 同名 | 三栏合并数据 |
| `ProjectEntry` | `ProjectEntry` | 最近项目列表项 |
| `AppSettings` | `AppSettings` | 应用设置 |
| `OpenWithEntry` / `OpenWithOption` | 同名 | 打开目录的工具 |
| `AppError { code, message, detail }` | `AppErrorPayload` | 统一错误 |

## RepoInfo

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `rootPath` | string | 被打开目录所属**工作区**的绝对路径 |
| `name` | string | 仓库名，取主工作区目录名，不随 worktree 变 |
| `currentBranch` | string \| null | 当前分支；游离头为 null |
| `headShortHash` | string \| null | HEAD 短 sha；空仓库为 null |
| `isDetached` | bool | 是否游离头 |
| `isBare` | bool | 是否裸仓库 |

## WorktreeInfo

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `path` | string | 工作区绝对路径 |
| `head` / `shortHead` | string | HEAD 全/短 sha |
| `branch` | string \| null | 形如 `main`；游离头为 null |
| `isBare` / `isDetached` / `isLocked` | bool | 状态位 |
| `isMain` | bool | `git worktree list --porcelain` 的第一项即主工作区 |
| `createdAt` | number | 秒级时间戳；git 不记录创建时间，取 worktree 管理目录的 birthtime，失败退化 mtime；主工作区固定 0 |

排序规则在前端 `src/lib/worktree.ts` 的 `sortWorktrees()`：主工作区第一，其余按 `createdAt` 升序，同秒按路径兜底。

## BranchInfo / BranchList

| 字段 | 说明 |
| --- | --- |
| `name` | 短名，如 `main`、`origin/main` |
| `fullName` | `refs/heads/main` 这种全名 |
| `isHead` | 是否当前 HEAD |
| `target` | 指向的提交 sha |
| `upstream` | 跟踪的远程分支（可选） |

`BranchList { local, remote, tags }`，其中 `tags` 是 `string[]`（标签名），不是对象。

## CommitNode / GraphLine

| 字段 | 说明 |
| --- | --- |
| `hash` / `shortHash` | 提交 sha（短 hash 默认 7 位） |
| `parents` | 父提交 hash 数组，顺序即 git 的顺序（第一个是主线） |
| `author` | 作者名 |
| `timestamp` | Unix 秒 |
| `message` | 提交信息首行 |
| `refs` | 编码字符串：`branch:main`、`remote:origin/main`、`tag:v0.1.0`，已排序去重 |
| `laneIndex` | 该提交节点所在车道（0 起） |
| `laneColor` | 节点颜色（hex） |
| `lines` | 该行要画的连线 |

`GraphLine { fromLane, toLane, color }` 坐标是**车道号**，前端按 `laneWidth = 16` 换算像素。

## FileStatus

一个**改动**而不是一个文件：同一文件暂存后又修改，会出现 `staged=true` 与 `staged=false` 两条。

| 字段 | 取值 |
| --- | --- |
| `path` | 相对工作区根的路径 |
| `oldPath` | 重命名/复制时的旧路径（可选） |
| `status` | `added` / `modified` / `deleted` / `renamed` / `typechange` / `conflicted` / `untracked` |
| `staged` | true=索引（已暂存），false=工作区 |

## StashInfo

`index`（`stash@{index}` 的数字）、`message`、`timestamp`、`hash`。

## FileDiff / DiffHunk / DiffLine

| 结构 | 字段 |
| --- | --- |
| `FileDiff` | `path`、`oldPath?`、`hunks[]`、`isBinary`、`added`、`deleted`、`truncated` |
| `DiffHunk` | `header`（如 `@@ -12,7 +12,9 @@`）、`lines[]` |
| `DiffLine` | `kind`（`context` / `add` / `del`）、`oldNumber?`、`newNumber?`、`content` |

- 单侧行号在另一侧没有对应行时为 `null`。
- 二进制文件 `hunks` 为空且 `isBinary=true`。
- 超过 `MAX_DIFF_LINES = 4000` 行时截断并置 `truncated=true`（未跟踪文件也走同一上限）。
- 未跟踪文件的 diff 是「空树 → 工作区文件」的新增全文，`kind` 全是 `add`。

## CommitFile

`path`、`oldPath?`、`status`（同 FileStatus 的枚举）、`added`、`deleted`。

## OperationState

| 字段 | 说明 |
| --- | --- |
| `kind` | `none` / `merge` / `rebase` / `cherry-pick` / `revert` |
| `inProgress` | 是否有进行中的操作 |
| `branch` | 当前 HEAD 分支；游离头为 null |
| `upstream` | merge：被合入的分支或提交；rebase：onto 的简短描述 |
| `conflicted` | 未解决的冲突文件路径数组 |
| `canContinue` | 冲突清空后才为 true |
| `canAbort` | 进行中即 true |
| `canSkip` | 仅 rebase |
| `progress` | rebase 进度，如 `2/5` |
| `message` | MERGE_MSG 首行或当前重放的提交标题 |

`SyncOutcome { status, state }`，`status` 取 `clean`（已完成）或 `conflicts`（停在冲突态）。

`PullOutcome { status, ahead, behind }`：`status` 取 `up-to-date` / `fast-forwarded` / `merged` / `rebased` / `conflict`；`ahead` / `behind` 是拉取前相对上游的提交数。`conflict` 不是错误——合并/变基现场会保留，前端据此切到冲突界面。

## ConflictFile / ConflictChunk

`ConflictFile`：`path`、`isBinary`、三侧总行数 `oursTotal/theirsTotal/baseTotal`、`trailingNewline`、`truncated`、两侧语义标签 `oursLabel/theirsLabel`、`chunks[]`。

**标签是角色键，不是中文**：merge → `current` / `incoming`；rebase → `upstream` / `replay`。前端 `MergeEditor` 的 `sideLabel()` 负责翻译。
原因：rebase 时 git 的 ours 是上游、theirs 是待重放的提交，与 merge 直觉相反，必须由后端统一给出语义。

`ConflictChunk`：`kind`（`same` / `ours` / `theirs` / `both` / `conflict`）、三侧起始行号、三侧行内容数组。

## ProjectEntry

`path`（主工作区绝对路径，唯一标识）、`name`（目录名）、`lastOpenedAt`（Unix 秒，列表按它倒序）。

## AppSettings

| 字段 | 默认 | 范围 |
| --- | --- | --- |
| `splitRatio` | 0.4 | 0.2 ~ 0.7（文件状态/贮藏左右分栏） |
| `commitDetailRatio` | 0.7 | 0.2 ~ 0.85（提交详情浮层高度） |
| `openWith` | 按平台内置（macOS：Terminal/VSCode/Zed/Cursor；Windows：wt/code/cursor；Linux：gnome-terminal/code/cursor） | 「打开目录」工具列表；空数组回落到平台默认 |
| `pullStrategy` | `merge` | `merge` / `rebase` / `ff-only`；非法值回落到 `merge` |

两个比例字段都带 `#[serde(default = "...")]`：旧版本写下的 `settings.json` 缺字段时不会解析失败、不会把用户已有比例重置。

## OpenWithEntry / OpenWithOption

| 字段 | 说明 |
| --- | --- |
| `id` | 稳定标识（默认项用 `terminal` / `vscode` / `zed` / `cursor`） |
| `label` | 展示名，菜单文案 `用{label}打开` |
| `kind` | `terminal` / `app` / `command` |
| `target` | 应用名（`open -a` 用）或命令名 |
| `args` | 传给命令的参数数组；`app` 类型忽略 |
| `installed` | 仅 `OpenWithOption` 有：后端检测结果，前端据此隐藏未安装项 |

## AppError

```ts
interface AppErrorPayload {
  code: string;
  message: string;
  detail?: string | null;
}
```

`code` 用于前端分支判断（例如 `WORKTREE_DIRTY` 触发强制删除二次确认），`message` 给人看，`detail` 放原始 stderr / libgit2 信息。
完整错误码见 [ipc-contract.md](ipc-contract.md#错误码)。

## 时间与路径约定

- 所有时间戳是 **Unix 秒**，前端用 `src/lib/time.ts` 的 `formatRelativeTime` / `formatDateTime` 展示。
- 所有仓库/工作区路径是**绝对路径**；Rust 侧尽量 canonicalize，前端比较路径时不要做字符串前缀判断。
- `refs` 编码用冒号分隔，解析用 `src/lib/gitRefs.ts`，不要在组件里手写 `startsWith('origin/')`。
