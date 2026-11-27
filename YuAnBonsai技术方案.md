# 跨平台 Git 桌面客户端技术方案与开发指南

## 1. 项目概述
本项目旨在开发一款基于 Rust + Tauri 2 的跨平台（优先桌面端 Win/Mac/Linux）专业 Git 客户端。核心诉求为：提供类似 GitLens 的高性能彩色 Commit 曲线、SourceTree 式的专业信息架构，以及极度易用的 **Git Worktree** 管理能力。

## 2. 技术栈选型
*   **核心底层**：Rust (1.75+)
*   **桌面框架**：Tauri 2.x
*   **前端框架**：React 18+ (TypeScript)
*   **组件库**：Ant Design (v5) + 自定义 `sereneTheme.ts` 主题
*   **状态管理**：Zustand (轻量、无样板代码)
*   **图形渲染**：SVG + `@tanstack/react-virtual` (虚拟列表)
*   **Git 通信方式**：**读写分离**。读操作（如 `log`, `status`）优先使用 `git2` (libgit2) 提升性能；写操作（如 `commit`, `push`, `worktree add`）使用 `std::process::Command` 调用系统 Git CLI，确保行为 100% 与终端一致。

---

## 3. 界面设计与交互草图

### 3.1 界面草图 (ASCII)
界面采用 **“顶部上下文导航 + 左栏资源导航 + 右栏上下分层”** 的两栏现代布局。

```text
+---------------------------------------------------------------------------------------------------------+
|                                                                                                         |
|  [📁 warranty-car2 ▼]  ⤴ [main]  /  [⑂ dev ▼]            [ Fetch ] [ Pull ] [ Push ] [ ⚙️ 设置 ]     |
|  ^^^^^ 项目/Worktree 切换 ^^ ^基线^   ^当前分支^           ^^^^^^^ 仓库/工作区级别全局操作 ^^^^^^^     |
|                                                                                                         |
+------------------------------------+--------------------------------------------------------------------+
| 左栏 (占比 20%)                    | 右栏 (占比 80%)                                                    |
| 资源导航 (当前工作区上下文)        |                                                                    |
|------------------------------------|--------------------------------------------------------------------|
|                                    |  [ 分支级别操作区 ] (动态工具栏)                                   |
|  [ 📝 工作区状态 ] (未提交 3)      |  [ Commit (3) ]  [ Stash ]  [ Merge ]  [ Rebase ]                  |
|                                    |  ---------------------------------------------------------------   |
|  ▼ 🌿 本地分支 (Local)             |                                                                    |
|    🌟 main                         |  [ 提交历史 ]   [ 文件状态 ]   <-- 视图切换 Tab                     |
|    ⑂ dev  *当前*                   |                                                                    |
|    ⑂ feature-login                 |   [ 主内容区: 提交历史 DAG 曲线 或 文件列表 ]                      |
|                                    |   o  commit a1b2c3d  [main] [dev]                                  |
|  ▼ ☁️ 远程分支 (Remote)            |   |  feat: add user login                                          |
|    origin/main                     |   |                                                                |
|    origin/dev                      |   o  commit e4f5g6h                                                |
|                                    |   |  fix: typo in readme                                           |
|  ▶ 🏷️ 标签 (Tags)                  |   |                                                                |
|                                    |   ---------------------------------------------------------------  |
|  ▶ 📦 贮藏 (Stashes)               |                                                                    |
|                                    |   [ 详情面板: 选中 commit 的 Diff 或工作区文件的 Diff ]            |
|                                    |   📝 Files changed in a1b2c3d (3)                                  |
|                                    |   M  src/components/Login.tsx                                      |
+------------------------------------+--------------------------------------------------------------------+
```

### 3.2 核心交互逻辑
1.  **顶部导航区**：
    *   **项目下拉**：列出最近打开的仓库及其关联的所有 Worktrees。选择 Worktree 即切换整个应用上下文。
    *   **分支下拉**：支持搜索并直接 Checkout 分支。
    *   **右侧操作**：永远是全局操作，如 Fetch/Pull/Push 以及打开设置。
2.  **左栏资源区**：点击不同的节点（如“本地分支 main”、“工作区状态”、“某个 Stash”），**联动**右栏上下两部分。
3.  **右栏上半部（动态操作区）**：
    *   如果在左栏选中“工作区状态”，这里显示 Commit Message 输入框、Commit 按钮、Stash 按钮。
    *   如果在左栏选中“分支”，这里显示 Merge/Rebase 等操作。
    *   如果在左栏选中“Stash”，这里显示 Apply/Pop/Drop。
4.  **右栏下半部（视图区）**：固定分为上方的列表/曲线区，以及下方的详情/Diff 区。

---

## 4. 核心模块详细设计

### 模块 A：Git 提交历史解析与 DAG 渲染
**目标**：在大型仓库中实现丝滑的 GitLens 风格彩色曲线。

#### 4.1 Rust 端数据准备 (Lane 分配算法)
Rust 端读取 `git log --all --date-order --pretty=format:"%H|%P|%an|%at|%s|%D"` 后，需遍历计算 Lane。

**输出给前端的数据结构**：
```typescript
interface CommitNode {
  hash: string;
  shortHash: string;
  parents: string[]; // 父节点 hash 列表
  author: string;
  timestamp: number;
  message: string;
  refs: string[]; // 分支或标签名
  laneIndex: number; // 当前节点在第几列 (0, 1, 2...)
  laneColor: string; // 当前节点的颜色
  lines: LineConnection[]; // 连线数据
}

interface LineConnection {
  fromLane: number; // 起点列
  toLane: number;   // 终点列
  color: string;    // 线条颜色
}
```

**Lane 分配算法逻辑（供 Rust 实现参考）**：
1.  维护一个 `active_lanes` 数组，记录当前每列“等待”的父节点 hash。
2.  遍历 Commit：
    *   查找当前 Commit hash 是否在 `active_lanes` 中。如果在，将其作为当前 `laneIndex`，并清空该位置。
    *   如果不在，说明是新分支起点，分配一个最近的空闲列或新建一列。
    *   处理父节点（`parents`）：
        *   第一个父节点：占据当前 Commit 腾出的 `laneIndex`，并记录连线 `{from: current, to: current}`。
        *   其他父节点（代表合并）：在 `active_lanes` 中找空闲位置填入，并记录跨越的连线 `{from: current, to: new_lane}`。
3.  为了美观，前端的颜色可以根据 `laneIndex` 固定映射到一个色板数组（利用主题色生成的 8 种颜色）。

#### 4.2 React 端渲染
*   **虚拟列表**：使用 `@tanstack/react-virtual`，固定行高 40px。
*   **SVG 渲染**：每一行左侧放一个固定宽度的 `div`，内嵌 SVG。
    *   宽度 = `总最大 lane 数 * 16px`。
    *   连线使用 `path` 绘制贝塞尔曲线（`M startX 0 C startX 20, endX 20, endX 40`）。
    *   节点使用 `circle`。合并节点使用白色填充 + 彩色描边，普通节点实心。

---

### 模块 B：Worktree 完整生命周期管理（重点）
**目标**：让用户无需敲命令，以极低心智负担管理多个并行工作区。

#### 4.2.1 Rust 端 `WorktreeService`
*   **读取**：执行 `git worktree list --porcelain`，解析为结构体 `WorktreeInfo { path, head, branch, is_bare, is_detached }`。
*   **创建 (三种模式)**：
    *   *模式一：检出已有分支* -> `git worktree add <path> <branch>`
    *   *模式二：创建新分支并检出* -> `git worktree add -b <new_branch> <path> <start_point>`
    *   *模式三：游离头* -> `git worktree add --detach <path> <commit_hash>`
*   **删除防呆**：执行 `git worktree remove <path>` 前，先用 `git -C <path> status --porcelain` 检查是否有脏文件。如果有，向前端抛出特定错误，由前端弹窗确认是否强制删除（`git worktree remove -f`）。
*   **锁定/解锁**：支持 `git worktree lock/unlock`。

#### 4.2.2 React 端联动
*   顶部项目下拉菜单中，包含一个“+ 新建 Worktree”按钮。
*   点击弹出 Antd Modal，包含：
    *   Worktree 路径选择器（结合 Tauri 的文件对话框插件）。
    *   模式单选（如上述三种）。
    *   分支搜索下拉框。
*   创建成功后，刷新 `useRepoStore`，顶部下拉自动增加新项，当前上下文自动切换到新工作区。

---

### 模块 C：核心交互状态流转设计
**目标**：利用 Zustand 管理复杂联动，避免组件间 Props 地狱。

#### 4.3.1 Store 设计
```typescript
// 仓库全局状态
interface RepoState {
  currentRepoPath: string | null;
  currentWorktreePath: string | null;
  currentBranch: string | null;
  baseBranch: string | null;
  worktrees: WorktreeInfo[];
  // actions...
}

// 左栏选中状态
type NavSelection = 
  | { type: 'WORKSPACE' }
  | { type: 'LOCAL_BRANCH'; name: string }
  | { type: 'REMOTE_BRANCH'; name: string }
  | { type: 'TAG'; name: string }
  | { type: 'STASH'; index: number };

// 右栏视图状态
interface ViewState {
  mainView: 'COMMIT_GRAPH' | 'FILE_LIST'; // 上半部主视图
  selectedCommit: string | null; // 选中的 commit hash
  selectedFile: string | null;   // 选中的文件路径
}
```

#### 4.3.2 动态渲染矩阵 (Action Matrix)
前端 React 组件根据 `useNavStore` 的选中项，通过 `switch/match` 决定右上操作区和右下主视图。

| 左栏选中项 (NavSelection) | 右上操作区 (Action Bar) | 右下主视图 (Main View) | 右下详情 (Detail View) |
| :--- | :--- | :--- | :--- |
| **WORKSPACE** | Message 输入框, Commit, Stash, Stage All | 文件列表 (Staged/Unstaged) | 选中文件的 Diff |
| **LOCAL_BRANCH** (非当前) | Checkout, Merge, Delete | 该分支的 Commit 曲线 | 选中 Commit 的 Diff |
| **LOCAL_BRANCH** (当前) | Merge, Rebase, Rename | 当前分支的 Commit 曲线 | 选中 Commit 的 Diff |
| **STASH** | Apply, Pop, Drop | 该 Stash 的文件列表 | 选中文件的 Diff |

---

## 5. 前后端 IPC 契约 (Tauri Commands)

后端在 `src-tauri/src/main.rs` 或 `commands.rs` 中注册以下 Command，前端统一封装在 `src/api/git.ts` 中调用。

### 5.1 Repository & Worktree 级
*   `open_repo(path: string) -> RepoInfo`
*   `get_worktrees(repo_path: string) -> WorktreeInfo[]`
*   `create_worktree(repo_path: string, target_path: string, branch: string, mode: string, start_point?: string) -> Result<(), AppError>`
*   `remove_worktree(repo_path: string, worktree_path: string, force: boolean) -> Result<(), AppError>`
*   `checkout_branch(worktree_path: string, branch: string) -> Result<(), AppError>`

### 5.2 数据读取级 (可配合分页)
*   `get_commit_graph(worktree_path: string, limit: number, offset: number) -> CommitNode[]`
*   `get_workspace_status(worktree_path: string) -> FileStatus[]`
*   `get_stashes(worktree_path: string) -> StashInfo[]`
*   `get_branches(worktree_path: string) -> BranchList`

### 5.3 操作执行级
*   `stage_file(worktree_path: string, file_path: string) -> Result<(), AppError>`
*   `commit(worktree_path: string, message: string) -> Result<(), AppError>`
*   `fetch(worktree_path: string) -> Result<(), AppError>`
*   `pull(worktree_path: string) -> Result<(), AppError>`
*   `push(worktree_path: string) -> Result<(), AppError>`

*(注：所有 `Result` 如果失败，需包含人类可读的错误信息，前端利用 Antd 的 `notification.error` 弹出。)*

---

## 6. 项目工程结构建议

```text
git-manager/
├── src-tauri/                 # Rust 后端
│   ├── src/
│   │   ├── main.rs            # Tauri 入口，注册 Commands
│   │   ├── git/
│   │   │   ├── mod.rs
│   │   │   ├── cli.rs         # std::process::Command 封装
│   │   │   ├── graph.rs       # Lane 分配算法实现 (模块 A)
│   │   │   └── worktree.rs    # Worktree 生命周期管理 (模块 B)
│   │   ├── models.rs          # 与前端共享的数据结构 (serde)
│   │   └── error.rs           # 统一错误处理
│   └── Cargo.toml
├── src/                       # React 前端
│   ├── components/
│   │   ├── layout/            # 顶部导航、左右栏容器
│   │   ├── graph/             # 虚拟列表与 SVG 曲线渲染 (模块 A)
│   │   ├── worktree/          # Worktree 对话框 (模块 B)
│   │   └── common/            # 通用 UI 组件
│   ├── stores/                # Zustand 状态管理 (模块 C)
│   │   ├── useRepoStore.ts
│   │   ├── useNavStore.ts
│   │   └── useViewStore.ts
│   ├── api/                   # Tauri invoke 的封装
│   ├── themes/                # sereneTheme.ts
│   ├── App.tsx
│   └── main.tsx
└── package.json
```

---

## 7. 开发路线图 (供 AI 执行顺序)

1.  **Phase 1: 骨架与 IPC 打通**。初始化 Tauri 2 + React + Antd 主题。实现顶部导航栏 UI，打通 `open_repo` 和 `get_worktrees`，左侧能静态显示分支和 Worktree 列表。
2.  **Phase 2: DAG 曲线渲染**。完成 Rust 端的 Lane 分配算法；前端引入 `@tanstack/react-virtual` 和 SVG 渲染，实现历史曲线。
3.  **Phase 3: 状态流转与 Worktree**。实现 Zustand 联动的动态右侧操作区；完成 Worktree 的创建、删除对话框及完整逻辑。
4.  **Phase 4: 日常 Git 操作闭环**。完成工作区状态读取、文件暂存、Commit 提交、Fetch/Pull/Push，以及 Diff 面板展示。