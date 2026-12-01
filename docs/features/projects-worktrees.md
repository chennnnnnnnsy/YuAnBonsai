# 项目与工作区

## 项目

一个「项目」= 一个本地 Git 仓库，用**主工作区的绝对路径**标识（`ProjectEntry.path`）。
`name` 取目录名，用于展示；重命名目录会让列表出现两个条目，属已知限制。

### 持久化

- 位置：`appConfigDir()/projects.json`
  - macOS：`~/Library/Application Support/com.yuanbonsai.desktop/projects.json`
  - Linux：`~/.config/yuanbonsai/projects.json`
  - Windows：`%APPDATA%\yuanbonsai\projects.json`
- 读写：`src-tauri/src/projects.rs`
  - `read_projects(file)`：文件缺失或解析失败返回空列表，不抛错（避免坏文件卡死启动）。
  - `write_projects(file, projects)`：先写 `projects.json.tmp` 再 rename，避免写一半断电。
  - `touch_at(file, path)`：canonicalize 后 upsert，`lastOpenedAt` 取 `max(现有) + 1`，保证同秒内顺序稳定。
  - 列表始终按 `lastOpenedAt` 倒序返回。

### 启动引导

`src/stores/useProjectStore.ts` 的 `bootstrap()`：

1. `projectApi.loadProjects()` 填充列表。
2. 依次尝试：`localStorage['yuanbonsai:last-project']` → 列表第一项。
3. 调用 `openProject(path, { silent: true })`，失败**不弹错**、清掉 localStorage 键，回到欢迎页。
4. 成功后默认选中当前分支：
   - 有分支 → `useNavStore.select({ type: 'LOCAL_BRANCH', name })` + `setMainView('FILE_LIST')`
   - 游离头 → `reset()` + `setMainView('COMMIT_GRAPH')`

### 打开 / 新建 / 克隆 / 移除

| 动作 | 前端入口 | 命令 | 要点 |
| --- | --- | --- | --- |
| 导入 | `ProjectModals.NewProjectModal` | `open_repo` + `touch_project` | 目录选择用 dialog 插件 |
| 新建 | `NewProjectModal` | `init_project` | 目录必须不存在或为空，`git init -b main` |
| 克隆 | `CloneProjectModal` | `clone_project` | 目标已存在 → `TARGET_EXISTS`；失败 → `CLONE_FAILED` |
| 移除 | `RemoveProjectModal` | `remove_project(path, deleteDisk)` | 勾选「同时删除本地文件」才会删盘 |

移除的防呆（`projects.rs::remove_at`）：
- 传入路径必须是**主工作区**，否则 `PROJECT_NOT_MAIN`（避免从某个 worktree 删掉整个项目）。
- 删盘时先对每个非主工作区执行 `worktree::remove(..., force=true)`，再 `remove_dir_all` 主目录，最后从列表移除。
- 只从列表移除（`deleteDisk=false`）时不动磁盘。

## 工作区（worktree）

### 绑定规则

1. 一个本地分支**最多**被一个工作区检出（git 本身的约束）。
2. 主工作区特殊：它可以在未绑定时通过下拉切换到另一个未绑定分支（内部是 `checkout_branch`）。
3. 非主工作区不能切换分支 —— 后端 `worktree::checkout` 直接返回 `WORKTREE_CANNOT_SWITCH`，前端 `Sidebar.handleLocalBranch` 也会提前拦截并提示。
4. 游离头工作区没有绑定分支，`branch = null`、`isDetached = true`。

### 列表与排序

`git/worktree.rs::list()` 调 `git worktree list --porcelain`，解析出 `WorktreeInfo`。
`createdAt` 的算法（`creation_stamp`）：

1. 主工作区返回 0。
2. 其余用 `git rev-parse --absolute-git-dir` 拿到该 worktree 的管理目录（通常 `<repo>/.git/worktrees/<name>`）。
3. 取该目录 `metadata().created()`；拿不到（老文件系统）退化为 `modified()`。

前端 `src/lib/worktree.ts::sortWorktrees()`：主工作区固定第一，其余按 `createdAt` 升序，同秒按路径兜底。左栏工作区分组、管理弹窗都用这个顺序。

### 创建

命令：`create_worktree(repo_path, target, mode, branch?, newBranch?, startPoint?)`
实现：`src-tauri/src/git/worktree.rs::create`

| mode | git 参数 | 必填 |
| --- | --- | --- |
| `existing` | `worktree add <target> <branch>` | `branch` |
| `new` | `worktree add -b <newBranch> <target> <startPoint>` | `newBranch`，`startPoint` 可选（默认 HEAD） |
| `detached` | `worktree add --detach <target> <rev>` | `startPoint`（标签/分支/提交） |

校验顺序：
1. `target` 必须是绝对路径（`INVALID_ARGUMENT`）。
2. 父目录必须存在（`PATH_NOT_FOUND`），`target` 本身必须不存在（`WORKTREE_PATH_EXISTS`）。
3. `existing`：分支必须存在（`BRANCH_NOT_FOUND`）且未被其他工作区占用（`WORKTREE_BRANCH_IN_USE`）。
4. `new`：分支名合法（`INVALID_BRANCH_NAME`）、不重名（`BRANCH_ALREADY_EXISTS`）。
5. `detached`：rev 能被解析（`REF_NOT_FOUND`）。
6. 成功后重新 `list()`，返回新建的那一条。

前端路径推荐：
- 绑定分支：`deriveWorktreeTarget(repoPath, branch)` → 同级目录 `<repo>-<branch 转义>`（`/` 变 `-`）。
- 游离头：`deriveDetachedTarget(repoPath)` → `<repo>-<7 位小写字母数字>`。

### 删除

命令：`remove_worktree(repo_path, path, force)` → `src-tauri/src/git/worktree.rs::remove`
判定顺序（也是错误码顺序）：

1. 找不到该工作区 → `WORKTREE_NOT_FOUND`
2. 是主工作区 → `WORKTREE_IS_MAIN`
3. 目录已不存在（幽灵条目）→ 执行 `git worktree prune`，返回新列表（视为成功）
4. `isLocked && !force` → `WORKTREE_LOCKED`
5. `git status --porcelain` 非空且 `!force` → `WORKTREE_DIRTY`，`detail` 是前 20 行改动摘要 + `… 共 N 处改动`
6. 执行 `git worktree remove <path>`；`force` 时加 `--force`，被 lock 时再加一个 `--force`

前端 `WorktreeManagerModal` 的两步删除：
- 第一次 `force=false`；
- 若返回 `WORKTREE_DIRTY` 或 `WORKTREE_LOCKED`，弹确认框说明会丢弃改动，用户确认后 `force=true`。

### 删除分支时连带工作区

`delete_branch_with_worktree(repo_path, branch, force)`：
- 先找到绑定该分支的工作区，按上面的删除流程移除；
- 再 `git branch -d|-D`；
- 返回新的 `WorktreeInfo[]`。

用于「管理分支」弹窗里删除一个绑定了非主工作区的分支。

## 数据流：从工作区到右栏

```
Sidebar 点击工作区
  → useRepoStore.selectWorktree(path)   // openRepo(path)
  → useNavStore.select({ type: 'LOCAL_BRANCH', name: worktree.branch })
  → useViewStore.setMainView('FILE_LIST')
  → RightPane effect: useWorkspaceStore.load() + useOperationStore.load()
```

游离头工作区：`reset()` + `COMMIT_GRAPH`，因为文件状态 tab 只对本地分支展示。

## 联动点

- 改 `WorktreeInfo`：`models.rs`、`types.ts`、`worktree.rs::parse_porcelain`、`sortWorktrees`。
- 改工作区顺序规则：`src/lib/worktree.ts::sortWorktrees` + `Sidebar`、`WorktreeManagerModal`。
- 改绑定/切换规则：`worktree.rs::checkout`、`useRepoStore.selectBranch`、`Sidebar.handleLocalBranch`、`ActionBar` 的下拉选项过滤（只列未被其他工作区绑定的分支）。
- 删除项目（连带删盘）：`projects.rs::remove_at`，注意先删 worktree 再删主目录。

## 0.1.2 UI 调整（入口与弹窗）

- 「管理工作区」入口从顶栏移到左栏「工作区」分组标题右侧；顶栏只保留项目下拉与 `Fetch / Pull / Push`。
- 创建工作区弹窗的「目标目录」右侧新增「选择…」按钮，调用系统目录选择器，选中后自动拼接目录名（游离头仍用 `{项目名}-{7位随机}`）。
- 三种创建方式的起点都支持本地分支 / 远程分支 / 标签；「已有分支」只列出未被任何工作区占用、且**没有同名本地分支**的远程分支（选远程时会先创建同名本地分支，再用它创建工作区）。
- 管理工作区、管理分支、管理贮藏三个弹窗都支持顶部搜索过滤。
