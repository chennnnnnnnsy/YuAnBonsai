# YuAnBonsai 开发文档

这组文档描述**代码如何运转、改哪里会牵动什么**，主要给后续开发者与 AI 助手当上下文用。
安装与使用说明在仓库根目录的 `README.md`，这里不重复。

- 正文中文，代码标识符、命令、类型名保持英文原样。
- 所有路径都相对仓库根目录。
- 英文版在 [`docs/en/`](en/README.md)，两版结构一一对应。

## 建议阅读顺序

1. [architecture.md](architecture.md) —— 技术栈、进程模型、分层与目录树。先建立全局图。
2. [data-model.md](data-model.md) —— Rust 结构与 TS 类型的对应关系、字段语义。
3. [ipc-contract.md](ipc-contract.md) —— 57 条 Tauri 命令的签名、返回与错误码。
4. 按任务读功能篇：
   - [features/projects-worktrees.md](features/projects-worktrees.md)
   - [features/branches-tags.md](features/branches-tags.md)
   - [features/commit-graph.md](features/commit-graph.md)
   - [features/workspace-diff.md](features/workspace-diff.md)
   - [features/operations.md](features/operations.md)
5. [dev-guide.md](dev-guide.md) —— 构建、测试、调试、常见坑与已知限制。
6. [history.md](history.md) —— 每个阶段做了什么、为什么这样设计（排查「这功能哪来的」时读）。

## 文档地图

| 文件 | 回答的问题 | 什么时候读 |
| --- | --- | --- |
| `architecture.md` | 应用由哪些层组成？状态放在哪？一次操作的数据流怎么走？ | 第一次接触代码、要加新功能 |
| `data-model.md` | 某个字段是什么意思？Rust 和 TS 怎么对应？枚举有哪些取值？ | 改数据结构、加字段 |
| `ipc-contract.md` | 有哪些命令？参数和返回是什么？会抛哪些错误码？ | 加/改前端调用、排查错误提示 |
| `features/projects-worktrees.md` | 项目列表存哪？工作区怎么创建/删除？绑定规则是什么？ | 动项目、工作区、启动逻辑 |
| `features/branches-tags.md` | 分支名怎么校验？切换/合并/删除的边界？标签怎么建？ | 动分支操作、管理分支弹窗 |
| `features/commit-graph.md` | 车道怎么分配？颜色规则？分页与虚拟滚动怎么协作？ | 动提交历史、graph 渲染 |
| `features/workspace-diff.md` | 文件状态怎么分类？暂存/丢弃/预览怎么走？Diff 结构？ | 动文件状态、Diff 弹窗 |
| `features/operations.md` | merge/rebase 状态机？冲突三方怎么对齐？stash 与网络操作？ | 动操作条、冲突解决、同步 |
| `dev-guide.md` | 怎么跑起来？测试怎么写？有哪些坑？ | 每次开发前 |
| `history.md` | 某个能力是哪个阶段加的？当时的取舍是什么？ | 追溯设计、写发布说明 |

## 快速定位：改什么看哪里

| 需求 | 主要文件 |
| --- | --- |
| 顶栏按钮、项目管理入口 | `src/components/layout/TopNav.tsx`、`src/components/project/ProjectModals.tsx` |
| 左栏分组、折叠、工作区列表 | `src/components/layout/Sidebar.tsx` |
| 分支行、分支操作、打开目录 | `src/components/layout/ActionBar.tsx` |
| Tab 与内容路由 | `src/components/layout/RightPane.tsx` |
| 提交历史与详情 | `src/components/graph/*`、`src/hooks/useCommitGraph.ts` |
| 文件状态 / 贮藏 / Diff | `src/components/workspace/*` |
| 三栏冲突合并 | `src/components/merge/MergeEditor.tsx`、`src/components/workspace/MergeModal.tsx` |
| 全局状态 | `src/stores/*.ts` |
| IPC 封装与类型 | `src/api/git.ts`、`src/api/types.ts`、`src/api/errors.ts` |
| Git 读操作（git2） | `src-tauri/src/git/repo.rs`、`graph.rs`、`status.rs`、`merge.rs` |
| Git 写操作（CLI） | `src-tauri/src/git/actions.rs`、`sync.rs`、`branch_ops.rs`、`worktree.rs` |
| 项目/设置持久化 | `src-tauri/src/projects.rs`、`settings.rs`、`open_with.rs` |
| 命令注册 | `src-tauri/src/main.rs` |
| 主题与样式 | `src/themes/sereneTheme.ts`、`src/styles/global.css` |
| 文案 | `src/i18n/messages.ts` |

## 术语

| 术语 | 含义 |
| --- | --- |
| 项目（project） | 一个本地 Git 仓库，用**主工作区的绝对路径**做唯一标识 |
| 工作区（worktree） | `git worktree` 检出的目录；主工作区是仓库根目录 |
| 绑定 | 某个工作区当前检出的分支；一个本地分支最多被一个工作区绑定 |
| 操作（operation） | 进行中的 merge / rebase（底层也识别 cherry-pick / revert） |
| 三方 | 冲突文件的 base（共同祖先）/ ours（当前分支）/ theirs（被合入或待重放） |
| 角色键 | 后端不返回中文标签，而返回 `current` / `incoming` / `upstream` / `replay`，由前端翻译 |

## 维护约定

1. **改 IPC 命令**：同步 `ipc-contract.md`、`data-model.md`、`src/api/git.ts`、`src-tauri/src/main.rs` 四处。
2. **改 `CommitNode` 字段**：同步 Rust `models.rs`、TS `types.ts`、`graph.rs` 构造、`CommitRow` 渲染与 `graph.rs` 测试。
3. **改文件状态枚举**：同步 `status.rs` 的映射、`src/lib/fileStatus.ts`、`file-row` 样式与 i18n 键。
4. **新增用户可见文案**：必须同时补 `messages.ts` 的 `zh` 与 `en`，不要硬编码中文。
5. **新增命令**：在 `main.rs` 的 `generate_handler!` 注册，否则前端调用会得到 “command not found”。
6. **文档更新**：功能行为变化时改对应功能篇的「联动点」小节；纯重构不必改图。

最后核对：Phase 7（2026-11-29）。
