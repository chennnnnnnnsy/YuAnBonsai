# BonsaiYuAn

跨平台 Git 桌面客户端，基于 **Tauri 2 + Rust + React 18 + Antd v5 + Zustand**。
彩色提交曲线、Worktree 集中管理、读写分离的 Git 调用策略 —— 目标是把"看历史"和"切分支"这两件事做得像翻一本书一样安静。

> 当前进度：**Phase 1（骨架与 IPC）、Phase 2（提交曲线）、Phase 3（Worktree 生命周期与分支切换）、Phase 4（工作区、提交与网络操作）、Phase 5（合并 / 变基与冲突解决）已完成**。

![提交历史](docs/screenshots/phase2-commit-graph.jpg)

![工作区与 Diff](docs/screenshots/phase4-workspace.jpg)

---

## 快速开始

前置：Node ≥ 20、pnpm ≥ 9、Rust stable（含 cargo）、系统 Git ≥ 2.30。

```bash
pnpm install
pnpm tauri dev      # 开发模式（自动拉起 Vite + cargo）
```

其他常用命令：

```bash
pnpm dev            # 只跑前端（浏览器里没有 Tauri IPC，打开仓库会报错）
pnpm build          # tsc --noEmit + vite build，前端类型检查与产物构建
pnpm tauri build    # 打包桌面安装包
cd src-tauri && cargo test   # Rust 单元测试（lane 算法、porcelain 解析、真实仓库场景）
```

### 已通过的验证

| 检查 | 结果 |
| --- | --- |
| `pnpm build`（tsc --noEmit + vite build） | 通过，无类型错误 |
| `cargo check --all-targets` | 通过，无 warning |
| `cargo test` | 48 个测试全部通过 |
| `pnpm tauri dev` | 真实仓库可打开；11 / 521 提交仓库渲染正常；创建、切换、脏工作区拦截与强制删除均走通；暂存 → 提交 → 历史刷新、贮藏查看、Fetch 按钮均走通；`--no-ff` 合并、冲突三栏合并 + 继续、变基冲突 + 跳过、中止回滚均走通 |

Rust 侧测试会在系统临时目录里用真实 `git` 建仓库，覆盖：正常仓库读取、CLI 创建 worktree 后的列表解析、空仓库 unborn HEAD、路径不存在、目录不在仓库内；Linear / 二分叉合并 / Octopus 合并 / 分页一致性 / refs 归属 / 空仓库提交图六种提交拓扑；以及三种 worktree 创建模式、目标目录占用、分支占用、脏工作区拦截与强制删除、主工作区保护、幽灵 worktree 清理、分支切换与 checkout 冲突；还有工作区状态分组、Diff 行号与增删计数、未跟踪文件、提交文件清单、贮藏往返与贮藏中的未跟踪文件、暂存/提交/取消暂存、空提交信息拒绝、网络错误归类；以及合并 / 变基的操作状态读取、`--no-ff` 合并提交、冲突文件识别、三方行对齐（same / ours / theirs / both / conflict）、保存解决方案后 `--continue`、脏工作区拒绝、进行中操作拒绝重复发起、变基冲突标签翻转与 `--skip`。测试自清理，不会污染环境。

> 国内网络下 cargo 拉取依赖可能超时。本机已在 `~/.cargo/config.toml` 配置清华 TUNA 稀疏索引镜像（`source.crates-io` → `tuna`），删除该文件即可切回官方源。

## Phase 1 已实现

| 能力 | 说明 |
| --- | --- |
| 应用骨架 | Tauri 2 窗口、Serene 主题（`ConfigProvider` 全局注入）、三栏自适应布局 |
| 顶部导航 | 项目 / Worktree 分组下拉、基线分支选择、当前分支展示、设置面板 |
| 左栏导航 | 工作区状态、Local / Remote / Tags 分组折叠、当前分支星标 |
| IPC | `open_repo`、`get_worktrees`、`get_branches` 三条命令打通前后端 |
| Worktree 读取 | 严格走 `git worktree list --porcelain`，解析主工作区/游离头/锁定状态 |
| 状态持久化 | 上次打开的仓库写入 `localStorage`，下次启动自动恢复（失败则静默降级） |
| 错误呈现 | Rust 侧统一 `AppError { code, message, detail }`，前端转成 Antd notification |

## Phase 2 已实现

| 能力 | 说明 |
| --- | --- |
| IPC | `get_commit_graph(worktree_path, limit, offset)`，默认每页 200、上限 1000 |
| Lane 分配 | Rust 端 DAG 遍历：活动车道表、列复用与回收、颜色绑线程、跨行连线 |
| 虚拟滚动 | `@tanstack/react-virtual` 只渲染可见行，每行一个单行 SVG；40px 行高 / 16px lane 宽 |
| 曲线 | 同列直通、汇入收于圆心、分叉从圆心出发，均为三次贝塞尔 |
| refs | 分支 / 标签 / 远程引用徽标，超过 3 个折叠为 `+N` |
| 分页 | 滚动到距末尾 12 行时预取下一页；切换 worktree 自动回到顶部 |
| 详情 | 选中行展示完整 hash、parents、作者与时间；文件级 Diff 在 Phase 4 接入 |

## Phase 3 已实现

| 能力 | 说明 |
| --- | --- |
| IPC | `create_worktree`（三种模式）、`remove_worktree`（返回刷新后的列表）、`checkout_branch`（返回最新 `RepoInfo`） |
| 创建模式 | 已有分支 / `-b` 新建分支（可指定起点）/ `--detach` 游离头；建完自动切入新工作区 |
| 路径推导 | 与仓库同级、`<repo>-<branch-slug>`；可手动修改，前端只做绝对路径等轻量校验 |
| 分支独占 | 同一分支已被别的工作区检出时直接拒绝，并在 UI 里标出占用者，而不是把 Git 英文报错甩给用户 |
| 删除防呆 | 先不带 `--force` 探路：脏工作区返回 `WORKTREE_DIRTY`（附前 20 行改动预览），锁定返回 `WORKTREE_LOCKED`，只有这两类才升级为强制删除确认；主工作区永远拒绝 |
| 幽灵 worktree | 目录被手工删掉但登记还在时，自动 `git worktree prune` 并返回清理后的列表 |
| 删除回退 | 删掉的正是当前工作区时，自动退回主工作区并刷新分支 / HEAD |
| 分支切换 | 顶部当前分支 chip 变为下拉；ActionBar 上的 Checkout 接线，冲突（本地改动会被覆盖）单独提示 |

![新建 Worktree](docs/screenshots/phase3-create-worktree.jpg)

![管理工作区](docs/screenshots/phase3-worktree-manager.jpg)

## Phase 4 已实现

| 能力 | 说明 |
| --- | --- |
| IPC | 新增 18 条命令：`get_workspace_status`、`get_file_diff`、`get_commit_files`、`get_commit_file_diff`、`get_stashes`、`get_stash_files`、`get_stash_file_diff`、`stage_file`、`unstage_file`、`stage_all`、`commit`、`stash_save`、`stash_apply`、`stash_pop`、`stash_drop`、`fetch`、`pull`、`push` |
| 工作区列表 | 「文件状态」Tab 按 已暂存 / 未暂存 分组，状态字母 A/M/D/R/U/! 与色调区分；行尾按钮一键暂存或取消暂存 |
| Diff | `git2` 结构化输出（hunk + 行号 + 增删行），前端只做布局，不做文本解析；二进制文件与超过 4000 行的超大 Diff 单独提示 |
| 提交 | 顶部输入框填写信息，`git commit --file -` 从 stdin 读取；提交成功后提交历史与左栏状态自动刷新 |
| 提交详情 | 选中提交后展示元信息 + 文件变更清单 + 单文件 Diff（根提交按空树比较） |
| 贮藏 | 左栏列出 `stash@{n}`，点击进入贮藏视图（文件清单 + Diff）；ActionBar 提供 Apply / Pop / Drop，Drop 有二次确认 |
| 网络 | Fetch（`--all --prune`）、Pull（`--ff-only`）、Push，按钮各自 loading；失败按 认证 / 无上游 / 非快进 / 远端不存在 / 网络不可达 归类展示 |
| 错误呈现 | 写操作不写全局 error，失败原因贴着按钮就地展示；CLI 原始输出保留在 `detail` 里供排查 |

![提交详情与文件 Diff](docs/screenshots/phase4-commit-detail.jpg)

## Phase 5 已实现

| 能力 | 说明 |
| --- | --- |
| IPC | `get_operation_state`、`merge_branch`、`rebase_onto`、`continue_operation`、`abort_operation`、`skip_operation`、`get_conflict_file`、`save_conflict_resolution`、`resolve_conflict_side` 共 9 条 |
| 合并 | 固定 `--no-ff`，始终生成合并提交；冲突时停在冲突态，不产生半成品提交 |
| 变基 | 变基到指定分支，冲突可「跳过」当前提交；进行中状态从工作区 gitdir 读取（`rebase-merge/`、`rebase-apply/` 两种后端都覆盖） |
| 状态横幅 | 顶部显示操作类型、上游、变基进度（如 `1/2`）与冲突数；「继续」由 Rust 判定 `can_continue`，冲突未清空时禁用 |
| 三栏合并 | 左「我方」/ 中「合并结果」/ 右「对方」逐行对齐；每个冲突块选「用我方 / 用对方 / 两者都要」，也可一键全部采用某一侧 |
| 语义标签 | merge 下 ours = 当前分支、theirs = 被合入分支；rebase 下 ours = 上游、theirs = 待重放的提交。标签由 Rust 统一给出，前端不做假设 |
| 二进制 / 超大文件 | 不做行级合并，改为整文件采用某一侧，或到外部编辑器处理后标记已解决 |
| 中止 | 二次确认后 `--abort`，工作区回到操作前；横幅隐藏、HEAD、分支、工作区状态一起刷新 |

![合并冲突的三栏解决](docs/screenshots/phase5-merge-conflict.jpg)

![变基冲突：标签自动翻转](docs/screenshots/phase5-rebase-conflict.jpg)

## 目录结构

```
src/
  api/            # IPC 类型、invoke 封装、错误归一化
  components/
    common/       # PhaseButton / PhaseTag 等占位控件
    graph/        # CommitGraph / CommitRow / CommitDetail（虚拟滚动 + 单行 SVG）
    workspace/    # WorkspaceView / StashView / DiffView（文件列表、贮藏与 Diff 渲染）
    merge/        # OperationBanner / MergeEditor（进行中横幅、行级三栏合并）
    layout/       # TopNav、Sidebar、ActionBar、RightPane
    worktree/     # CreateWorktreeModal、WorktreeManagerModal
  hooks/          # useOpenRepo（系统文件夹选择器）、useCommitGraph（分页与竞态处理）
  lib/            # 路径、时间、分支名与文件状态小工具
  stores/         # useRepoStore / useNavStore / useViewStore / useWorkspaceStore / useOperationStore（Zustand）
  themes/         # sereneTheme.ts —— 颜色、lane 调色板、图形几何常量
  styles/         # global.css
src-tauri/
  src/
    git/repo.rs     # open_repo / get_branches（git2，读路径）
    git/graph.rs    # Lane 分配算法与提交图（git2 revwalk）
    git/worktree.rs # worktree 列表与增删、分支切换（系统 Git CLI，porcelain 解析）
    git/status.rs   # 工作区状态、各类 Diff、贮藏与提交文件清单（git2：读）
    git/actions.rs  # 暂存 / 提交 / 贮藏 / fetch / pull / push（系统 Git CLI：写）
    git/operation.rs # 合并 / 变基的进行中状态（读 gitdir）
    git/sync.rs     # merge / rebase / continue / abort / skip（系统 Git CLI：写）
    git/merge.rs    # 冲突文件的三方对齐与保存解决方案
    git/testkit.rs  # 测试用临时仓库（仅 cfg(test)）
    git/cli.rs      # CLI 调用的唯一入口
    error.rs        # AppError 与 git2 / io 错误转换
    models.rs       # IPC 数据结构（serde camelCase）
scripts/gen-icon.mjs  # 纯 Node 生成 1024px 应用图标源图
docs/screenshots/     # 阶段验收截图
```

## 关键设计决策

- **读写分离**：`open_repo` / `get_branches` / `get_commit_graph` 这类只读操作走 `git2`（无进程开销）；worktree 及后续所有写操作走系统 Git CLI，行为与终端完全一致。`git2` 关闭默认特性并启用 `vendored-libgit2`，避免 OpenSSL 依赖。
- **Worktree 以 porcelain 为准**：不猜 `.git/worktrees` 目录结构，直接解析官方输出，字段与 CLI 语义对齐。
- **颜色绑线程，不绑列**：一条分支从出生到合并始终保持同色；列被回收后复用时换新色。这样并排的两条线不会同色，也不会出现"同一分支换个颜色"的割裂感。
- **列复用优先于新开列**：父提交若已在某条活动车道里就直接连过去（合并线），否则复用最左边的空闲列，只有全部占满才追加列。分支走完立即释放列，保证长期并行的仓库不会越画越宽。
- **分页用 offset 而非游标**：与契约 §5.2 保持一致，并由单测断言"分页窗口拼接结果 == 一次性读取同一区间"，避免翻页错位或重复。
- **Phase 1 提前实现 `get_branches`**：技术方案 §5.2 已定义该命令，左栏分支列表必须依赖它，否则只能展示假数据。属于契约内的小幅前置，不是范围蔓延。
- **引入 `tauri-plugin-dialog`**：没有它就无法选择仓库目录；Phase 3 创建 Worktree 时继续复用。
- **删除用"两步探路"**：第一次请求永远不带 `--force`，让 Git 自己回答"能不能删"。只有 `WORKTREE_DIRTY` / `WORKTREE_LOCKED` 才升级成强制删除确认，其余错误就地展示——避免用红色危险按钮诱导用户跳过检查。
- **路径比较先 canonicalize**：macOS 的 `/var` 与 `/private/var` 是同一路径的两种写法，porcelain 给的是后者、前端可能传前者。目标目录已消失时退而 canonicalize 父目录，否则"幽灵 worktree"会永远匹配不上。
- **分支独占前置判定**：Git 本身会拒绝"同一分支被两个工作区检出"，但它的报错不可操作。Rust 侧先查一遍并返回 `WORKTREE_BRANCH_IN_USE` + 占用者路径，UI 据此禁用下拉项、给出具体是谁占着。
- **Pull 只做快进**：`pull --ff-only`。界面里没有冲突解决器，与其把工作区留在半合并状态，不如直接失败并提示走命令行——"要么干净地快进，要么什么都不改"。
- **Diff 走结构化数据**：Rust 侧解析成 `{ hunks: [{ header, lines: [{ kind, oldNumber, newNumber, content }] }] }`，前端不解析统一 diff 文本；行号与增删计数由 git2 直接给出，避免正则渲染的经典坑。
- **提交信息走 stdin**：`git commit --file -` 从标准输入读，多行信息、引号、中文标点都不需要转义，也不受命令行长度限制。
- **CLI 失败要两路都看**：`git commit` 的 `nothing to commit` / `no changes added to commit` 打在 **stdout** 而不是 stderr。失败时合并两路再取首行，否则错误码映射会全部退化成 `GIT_CLI_FAILED`。
- **Stash 的未跟踪文件在第三个父提交**：`git stash push -u` 把未跟踪文件放进 `stash@{n}^3`，只和第一个父提交 diff 会漏掉它们；视图里对第三个父提交单独做一次「空树 → 索引树」比较。
- **合并固定 `--no-ff`**：界面没有"历史平铺"的强迫症，合并必须在图上留下一个明确的合流点；`--no-ff` 让快进也能看到"这里发生过一次集成"，回滚时只需 revert 一个提交。
- **操作状态必须问 Git 要路径**：worktree 的 `.git` 是一个文件而不是目录，直接拼 `<工作区>/.git/MERGE_HEAD` 在多工作区仓库里必然读错；统一用 `git rev-parse --git-path MERGE_HEAD` 之类的方式让 Git 回答。
- **`GIT_EDITOR=true`**：`merge --continue` / `rebase --continue` 默认会打开编辑器等输入，GUI 进程没有终端，IPC 会永久挂住。CLI 封装统一注入该环境变量，等价于"接受默认信息"。
- **ours / theirs 不写死**：rebase 的 ours 是上游，theirs 是被重放的提交，与 merge 完全相反。`get_conflict_file` 返回 `oursLabel` / `theirsLabel`，界面只用这两个字符串，避免用户按字面意思选反。
- **冲突按块而不是按行选**：三方对齐以"连续改动块"为单位，`both` 块（两侧都新增且位置相同）自动保留双方内容，只有真正冲突的块才要求用户决策——减少无意义的逐行点击。
- **中止前说清楚代价**：`--abort` 会丢弃已解决的冲突，横幅上的中止按钮因此走 Popconfirm，并明示"已解决的冲突会丢失"。

- **主题自拟**：方案要求应用 `sereneTheme.ts`，但未附带该文件。当前版本按"安静、低饱和、护眼"的方向自行实现（`src/themes/sereneTheme.ts`），并集中导出了 `lanePalette` / `graphGeometry`，提交曲线直接复用。如你有原版主题文件，替换该文件即可，无需改动其他代码。

## 下一步（Phase 6 候选）

- 分支 / 标签筛选：左栏选中分支或标签时，提交曲线只显示该引用的历史，而不是统一看 HEAD；
- 新建标签、从工作区创建贮藏的入口（当前贮藏只能查看、恢复与删除）；
- 交互式 rebase（pick / squash / drop）与 cherry-pick；
- 冲突解决的单行级选择（当前是"整块选边"，行级勾选可进一步降低误选）；
- 命令面板与快捷键（切分支、提交、Fetch），窗口尺寸与主题持久化；
- 打包与分发：codesign / notarize、自动更新通道。
