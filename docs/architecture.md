# 架构总览

## 技术栈

| 层 | 选型 |
| --- | --- |
| 桌面容器 | Tauri 2 |
| 后端 | Rust（`src-tauri/`），Git 读用 `git2`，写用系统 `git` CLI |
| 前端 | React 18 + TypeScript + Vite 6 |
| UI | Ant Design 6.7.2（`defaultAlgorithm` + `compactAlgorithm`） |
| 状态 | Zustand 5（多个按域拆分的 store） |
| 虚拟滚动 | `@tanstack/react-virtual` 3 |
| i18n | 自建轻量方案（`src/i18n/`，中英两份扁平键表） |

## 进程与线程模型

```
┌──────────────────────────── WebView（前端）────────────────────────────┐
│  React 组件 → Zustand stores → src/api/git.ts（invoke 封装）             │
└───────────────────────────────┬───────────────────────────────────────┘
                                │ Tauri IPC（JSON，camelCase 参数/返回）
┌───────────────────────────────▼───────────────────────────────────────┐
│ Rust 核心进程                                                          │
│  main.rs（57 条 #[tauri::command]，薄封装）                             │
│    ├── git/repo.rs graph.rs status.rs merge.rs   ← git2（只读）          │
│    ├── git/actions.rs sync.rs branch_ops.rs worktree.rs ← git CLI（写）  │
│    ├── projects.rs settings.rs open_with.rs      ← 配置与系统集成        │
│    ├── watcher.rs                                ← 文件监听（notify）    │
│    └── error.rs（AppError 统一错误）                                    │
└───────────────────────────────────────────────────────────────────────┘
```

- 命令是同步的，Tauri 会把它们放到线程池执行；前端不要假设顺序，靠 store 内的 generation/ref 丢弃过期响应。
- 没有后台常驻任务，也没有本地服务端口；唯一端口是 Vite 的 1420（仅开发期）。

## 读写分离（硬性约束）

| 操作 | 实现 | 原因 |
| --- | --- | --- |
| `open_repo`、`get_worktrees`、`get_branches`、`get_commit_graph` | `git2` | 只读，进程内快，不需要解析文本 |
| `get_workspace_status`、`get_file_diff`、`get_commit_files`、`get_stashes`、冲突三方内容 | `git2` | 结构化拿到 index / tree / blob，避免解析 diff 文本 |
| 暂存、提交、stash、fetch/pull/push、分支增删改、worktree、merge/rebase | 系统 `git` CLI | 与用户环境的 git 行为一致，钩子/签名/凭据都能正常工作 |

`git/cli.rs` 统一构造命令：`LC_ALL=C`、`LANG=C`、`GIT_TERMINAL_PROMPT=0`、`GIT_EDITOR=true`。
前三个保证错误信息是英文、不会卡在凭据输入；`GIT_EDITOR=true` 防止 `--continue` 拉起编辑器把 IPC 挂死。

## 目录树（只列关键）

```
src/
  main.tsx              # ConfigProvider(主题+locale) + AntdApp
  App.tsx               # 外壳：TopNav / Sidebar / RightPane + 错误提示
  api/
    types.ts            # 与 Rust models 一一对应的类型
    git.ts              # 7 组 invoke 封装：gitApi/workspaceApi/projectApi/branchApi/operationApi/openWithApi/settingsApi
    errors.ts           # normalizeError / formatErrorDetail
  stores/               # 按域拆分：project / repo / workspace / operation / nav / view / layout / i18n
  components/
    layout/             # TopNav Sidebar RightPane ActionBar SettingsModal DetachedSyncModal
    project/            # 新建/克隆/移除项目弹窗
    branch/             # 新建分支/标签、管理分支
    worktree/           # 新建工作区、管理工作区
    graph/              # CommitGraph / CommitRow / CommitDetail
    workspace/          # WorkspaceView / StashView / DiffView / DiffModal / MergeModal / SplitPane
    merge/              # MergeEditor / OperationBanner
  hooks/useCommitGraph.ts
  i18n/{index.ts,messages.ts}
  lib/{path,time,worktree,gitRefs,fileStatus}.ts
  themes/sereneTheme.ts
  styles/global.css
src-tauri/src/
  main.rs               # 命令注册 + generate_handler
  models.rs             # 全部 IPC 数据结构
  error.rs              # AppError { code, message, detail }
  projects.rs           # projects.json（appConfigDir）
  settings.rs           # settings.json（分栏比例、详情高度、打开目录列表）
  open_with.rs          # 外部编辑器/终端检测与启动
  watcher.rs            # 工作区文件监听，向前端发 files/repo 变更事件
  git/                  # 见上表
docs/                   # 本文档
```

## 状态归属

| Store | 负责 | 关键字段 |
| --- | --- | --- |
| `useProjectStore` | 项目列表、当前项目、启动引导 | `projects`、`currentProjectPath` |
| `useRepoStore` | 仓库/工作区/分支、HEAD | `currentRepoPath`、`currentWorktreePath`、`currentBranch`、`isDetached`、`worktrees`、`branches` |
| `useNavStore` | 左栏选中项 | `selection: NavSelection \| null` |
| `useViewStore` | 右栏 Tab 与选中项 | `mainView`、`selectedCommit`、`selectedFile` |
| `useWorkspaceStore` | 文件状态、贮藏、写操作 | `files`、`stashes`、`revision` |
| `useOperationStore` | 进行中的 merge/rebase | `state`、`busy` |
| `useLayoutStore` | 分栏比例、详情浮层高度 | `splitRatio`、`detailRatio` |
| `useI18nStore` | 语言 | `locale` |

跨 store 的联动是显式调用，不是事件总线：例如切换工作区后 `useWorkspaceStore.load()`、`useOperationStore.load()` 由 `RightPane` 的 effect 触发。

## 典型数据流

**打开项目**

```
TopNav「导入项目」→ dialog 插件选目录
  → useProjectStore.openProject(path)
    → gitApi.openRepo(path)            // 返回 RepoInfo（rootPath 为主工作区）
    → gitApi.getWorktrees(rootPath)
    → gitApi.getBranches(当前工作区)
    → projectApi.touchProject(path)    // 写 projects.json，刷新最近打开
    → 默认选中当前分支（游离头则清空选中）
```

**选中本地分支**

```
Sidebar 点击工作区 / ActionBar 下拉切换
  → useRepoStore.selectBranch(name)
    → 找到绑定该分支的 worktree；主工作区没有绑定则 checkout_branch
    → openRepo(worktree.path) 刷新 HEAD
  → useNavStore.select({ type: 'LOCAL_BRANCH', name })
  → RightPane 渲染 ActionBar + Tabs + WorkspaceView
```

**提交历史分页**

```
CommitGraph 挂载 → useCommitGraph(worktreePath, revision, rev)
  → gitApi.getCommitGraph(..., limit=200, offset=0)
  → 滚动到倒数第 12 行 → loadMore() 以当前长度作 offset 追加
  → useWorkspaceStore.revision 变化（提交/丢弃后）触发首屏重载
```

## 性能约束

- 提交历史**必须**用 `@tanstack/react-virtual` + 单行 SVG，禁止 DOM 循环或 Antd Table。
- 行高固定 40px、车道宽 16px，因此虚拟滚动可以按索引算位置，不需要测量。
- 一次最多 1000 条（`MAX_LIMIT`），前端每页 200。
- Diff 超过 4000 行截断并标记 `truncated`，避免大文件卡住渲染。

## 安全与边界

- 所有路径都要求绝对路径；worktree 目标目录的父目录必须存在。
- 只操作本地仓库，不内置账号体系；SSH/HTTPS 凭据交给系统 git。
- 打开外部编辑器由 `open_with.rs` 白名单式调用，不做 shell 拼接。
