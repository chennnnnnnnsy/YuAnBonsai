# 分支与标签

## 分支名校验

前端 `src/lib/worktree.ts::branchNameError(raw)` 与后端 `src-tauri/src/git/branch_ops.rs::valid_branch_name` 使用**同一套规则**（对齐 `git check-ref-format --branch`）：

拒绝：

| 情况 | 例子 |
| --- | --- |
| 空、`-` 开头 | `-x` |
| 空格、`~ ^ : ? * [ \` | `a b`、`a^b` |
| `..`、`@{` | `a..b`、`a@{1}` |
| `/` 开头、结尾、连续、紧邻 `.` | `/a`、`a/`、`a//b`、`a/.b` |
| 段以 `.` 开头或 `.lock` 结尾 | `.a`、`a.lock` |
| 以 `.` 结尾 | `a.` |
| 单独的 `@`、`HEAD` | `@` |

允许：大小写、中文、数字、`/`、`-`、`_`、`.`（不在上述禁区）。

> 历史 bug：旧代码写的是 `!validateBranchName(...)`，把「合法（返回 null）」当成非法，导致 `hotfix/2202020` 被拒。现在返回结构是 `BranchNameError | null`，语义明确。

前端返回的是 **i18n key**（`branch.nameError.*`），所以新建分支弹窗、新建工作区弹窗、重命名都能显示本地化错误。

## 切换

### 主工作区

右栏分支名是纯文字按钮，点击弹出 Popover：

1. 顶部是筛选输入框（`branch.filterPlaceholder`）。
2. 下面列出**未被其他工作区绑定**的本地分支，当前项打勾。
3. 选中 → `useRepoStore.selectBranch(name)`：
   - 若该分支已被某个工作区绑定 → 直接 `openRepo(该工作区路径)`（不 checkout）；
   - 否则 → `checkout_branch(当前工作区, name)`，失败返回错误码（如 `CHECKOUT_CONFLICT`）。
4. 成功后 `useNavStore.select({ type: 'LOCAL_BRANCH', name })`。

### 非主工作区

分支名只读。左栏点击其它分支时：

- 若该分支有绑定工作区 → 切过去（允许）。
- 若没有绑定、且当前在工作区视图 → `Sidebar.handleLocalBranch` 提前 `message.warning(t('worktree.cannotSwitch'))`，不发请求。
- 后端兜底：`worktree::checkout` 对非主工作区返回 `WORKTREE_CANNOT_SWITCH`。

## 检出远程分支

`branch_ops.rs::checkout_remote(worktree_path, remote_ref, local_name)`：
- 本地同名分支已存在 → `BRANCH_ALREADY_EXISTS`；
- 否则 `git checkout -b <local> --track <remote_ref>`，返回新的 `RepoInfo`。

UI 规则：左栏选中远程分支时，右栏始终显示「检出为本地分支」按钮；**已有同名本地分支时按钮置灰并提示「已有同名的本地分支。」**（判断在 `src/lib/gitRefs.ts::hasLocalBranch`）。远程分支视图不再显示「可检出为本地分支」副标题，也不显示「打开目录」——后者只在选中本地分支（有绑定工作区）时出现。

## 创建 / 重命名 / 删除

| 操作 | 前端 | 命令 | 备注 |
| --- | --- | --- | --- |
| 新建 | `NewBranchModal`（左栏「+」或管理分支弹窗） | `create_branch(worktreePath, name, startPoint?)` | 起点默认当前 HEAD，可选本地分支 / 远程分支 / 标签 |
| 重命名 | `BranchManagerModal` 行内 | `rename_branch(worktreePath, oldName, newName)` | `git branch -m` |
| 删除 | `BranchManagerModal` 行内 / 批量 | `delete_branch(worktreePath, name, force)` | `-d` 失败（未合并）→ `BRANCH_NOT_MERGED`，`force=true` 用 `-D` |
| 删除（连带工作区） | 同上，分支绑定了非主工作区时 | `delete_branch_with_worktree(repoPath, branch, force)` | 先删工作区再删分支 |

### 管理分支弹窗（`src/components/branch/BranchManagerModal.tsx`）

- 列表：全部本地分支，显示是否 HEAD、绑定的工作区路径（`boundTo`）或「未绑定」（`unbound`）。
- 多选：主工作区当前分支不可选（提示 `currentNoDelete`）；批量删除按钮显示选中数。
- 失败重试：`FORCEABLE = new Set(['BRANCH_NOT_MERGED', 'WORKTREE_DIRTY', 'WORKTREE_LOCKED'])`，命中时弹二次确认，确认后以 `force=true` 重试。
- 绑定其他工作区的分支：删除前提示 `branch.deleteWithWorktree`（会连工作区一起删）。
- 底部：新建分支、删除所选、关闭。

### 各工作区的「分支操作」菜单

`ActionBar` 的 `分支操作` 只作用于**当前检出的分支**：

| 项 | 条件 | 行为 |
| --- | --- | --- |
| Merge | 总是 | 弹窗选来源（本地 + 远程，可搜索），固定 `--no-ff` |
| Rebase | 总是 | 弹窗选上游，默认 `origin/<branch>` 否则 `main`，红字警告 |
| Rename | 总是 | 弹窗输入新名 |
| Delete | 当前工作区不是主工作区时才显示（`isMainBranch` 为 false） | 删除分支并连带该工作区；主工作区不提供，避免误删唯一检出 |

主工作区的分支删除统一走「管理分支」弹窗。

## 标签

`create_tag(worktreePath, name, message?, target?)`：
- `message` 为空 → 轻量标签（`git tag name [target]`）；
- 有 message → 附注标签（`git tag -a name -m message [target]`）；
- 已存在 → `TAG_ALREADY_EXISTS`。

前端：左栏「标签」分组右侧「+」打开 `NewTagModal`（名称、message 选填、目标选填）。
标签详情不做单独视图；选中标签时右栏显示该标签指向的提交历史（`rev = refs/tags/<name>`，由 `RightPane` 计算）。

## 联动点

- 改校验规则：`branch_ops.rs::valid_branch_name` + `lib/worktree.ts::branchNameError` + `branch.nameError.*` 文案 + 两侧测试（后端已有 `branch_name_rules_allow_normal_names_and_reject_invalid_ones`）。
- 改「未绑定分支」过滤：`ActionBar`、`BranchManagerModal`、`useRepoStore.selectBranch`。
- 改删除语义：`branch_ops.rs::delete_branch_with_worktree`、`BranchManagerModal` 的 FORCEABLE 与确认文案。
- 改标签：`branch_ops.rs::create_tag`、`NewTagModal`、`RightPane` 的 rev 计算。

## 0.1.2 UI 调整（左栏分组与分支操作）

- 左栏改为四组：**工作区 / 分支（内含「本地分支」「远程分支」两个子分组）/ 标签 / 贮藏**；「管理工作区」「管理分支」「管理贮藏」入口都在对应分组标题右侧，新建按钮（+）紧随其后。
- 顶部操作区扁平化：分支名之后直接是 `Merge / Rebase / Rename / Delete / 打开目录` 五个按钮，不再有「分支操作」下拉；`Delete` 只在非主工作区出现。
- 远程分支：右栏按钮文案改为「**创建本地分支**」，行为是 `create_branch(shortName, remoteRef)` —— 只创建同名本地分支并自动设置 upstream，**不检出**；同名本地分支已存在时按钮置灰并提示「已有同名的本地分支。」。
- 管理分支弹窗：顶部搜索框；分「本地分支」「远程分支」两段。远程行没有复选框，行尾只有「创建本地分支」。
- 新建分支弹窗的起点下拉增加远程分支分组；从远程分支创建时 `git branch` 会自动建立跟踪关系。

## 0.1.3 UI 调整（左栏精简与分支跟踪）

- 左栏「分支」分组不再显示本地分支，只保留远程分支；本地分支通过「工作区」列表和主工作区的分支下拉访问。
- 「工作区」「分支」分组标题只保留管理入口（同一个列表图标），去掉了「+」；新建工作区 / 新建分支分别在各管理弹窗底部。
- 右栏分支名与其它分支名统一为 13px / 500；`Merge / Rebase / Rename / 打开目录` 紧贴分支名之后。主工作区的分支下拉只列**未被任何工作区绑定**的本地分支（为空时提示「没有可切换的分支」）。
- 新建分支默认**不**设置 upstream；起点选远程分支时，下方出现「与该远程分支绑定（设置 upstream）」复选框，默认不勾选。后端由 `create_branch(..., track: Option<bool>)` 决定是否附加 `--track` / `--no-track`。
- 管理分支弹窗：说明文案移到搜索框下方；远程行不再显示「本地」标签；「新建分支」改为主题色主按钮。
- 创建工作区的「已有分支」可跳过「同名本地分支已存在 / 已被其他工作区占用」的远程；选远程时先创建同名本地分支（带跟踪）再创建工作区。
