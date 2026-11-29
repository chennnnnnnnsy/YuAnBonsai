# BonsaiYuAn

跨平台 Git 桌面客户端，基于 **Tauri 2 + Rust + React 18 + Antd 6 + Zustand**。
彩色提交曲线、Worktree 集中管理、读写分离的 Git 调用策略 —— 目标是把"看历史"和"切分支"这两件事做得像翻一本书一样安静。

> 当前进度：**Phase 1–7 已完成**（骨架与 IPC、提交曲线、Worktree 生命周期、工作区与网络操作、合并 / 变基与冲突解决、项目模型重构与 i18n、交互重构与外置编辑器）。

文件状态（中文）：

![文件状态（中文）](docs/screenshots/phase6-workspace-zh.jpg)

Files tab（English）：

![Files tab (English)](docs/screenshots/phase6-workspace-en.jpg)

三栏冲突合并（中文）：

![三栏冲突合并（中文）](docs/screenshots/phase6-merge-zh.jpg)

Three-way merge (English)：

![Three-way merge (English)](docs/screenshots/phase6-merge-en.jpg)

提交历史：

![提交历史](docs/screenshots/phase2-commit-graph.jpg)

---

## 开发文档

给后续开发与 AI 助手用的代码说明（代码如何运转、改哪里会牵动什么）：

- 中文：[docs/README.md](docs/README.md)
- English: [docs/en/README.md](docs/en/README.md)

包含架构与读写分离、IPC 契约与错误码、数据模型、提交曲线车道算法、工作区/Diff、合并与冲突、项目与工作区、分支与标签、开发与调试指南。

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
cd src-tauri && cargo test   # Rust 测试（lane 算法、porcelain 解析、真实仓库场景）
```

### 已通过的验证

| 检查 | 结果 |
| --- | --- |
| `pnpm build`（tsc --noEmit + vite build） | 通过，无类型错误 |
| `cargo check --all-targets` | 通过，无 warning |
| `cargo test` | 75 个测试全部通过 |
| `pnpm tauri dev` | 真实仓库可打开；提交曲线（11 / 521 提交）与虚拟滚动正常；worktree 创建 / 切换 / 脏工作区拦截 / 强制删除、暂存 → 提交 → 历史刷新、贮藏（含未跟踪文件）、Fetch、`--no-ff` 合并、三栏冲突合并 + 继续、变基冲突 + 跳过、中止回滚均走通；项目 / 工作区下拉、文件状态分组操作、两栏 Diff 弹窗、三栏合并弹窗、中英切换均在 test_demo 上验证 |

Rust 侧测试在系统临时目录里用真实 `git` 建仓库，覆盖：仓库读取与分支列举、worktree porcelain 解析、三种创建模式、目标目录占用、分支占用、脏工作区与主工作区保护、幽灵 worktree 清理、分支切换限制；提交图的线性 / 二分叉 / octopus / 分页 / refs / 空仓库；工作区状态分组、Diff 行号与增删计数、未跟踪文件、提交文件清单、贮藏往返与贮藏中的未跟踪文件、暂存 / 取消暂存 / 丢弃 / 提交；网络错误归类；合并与变基的操作状态、`--no-ff` 双父提交、冲突识别、三方行对齐（same / ours / theirs / both / conflict）、保存方案后 `--continue`、`--skip`、`--abort`；分支新建 / 删除（未合并保护）/ 重命名 / 轻量与附注标签 / 远程分支检出、取消暂存全部、丢弃单个与全部（含未跟踪）；以及项目管理：新建仓库并登记、非空目录拒绝、最近打开排序、移除项目（保留或删除磁盘、连带删除所有 worktree、拒绝从非主工作区删除）。

> 国内网络下 cargo 拉取依赖可能超时。本机已在 `~/.cargo/config.toml` 配置清华 TUNA 稀疏索引镜像（`source.crates-io` → `tuna`），删除该文件即可切回官方源。

## Phase 6 已实现（项目模型重构）

| 能力 | 说明 |
| --- | --- |
| 项目 / 工作区分离 | 顶栏两个下拉：项目（导入、新建、克隆、最近列表、移除并可选删磁盘）、工作区（切换、新建、管理）；顶栏不再放分支 |
| 项目配置持久化 | `app_config_dir()/projects.json`（macOS `~/Library/Application Support/com.bonsaiyuan.desktop/`），原子写入、按最近打开排序，启动静默恢复 |
| 文件状态重构 | Tab 置顶且「文件状态」在前；默认跟随所选分支；冲突 / 已暂存 / 未暂存三组，组头带 Unstage All、Stage All、Discard All，行尾图标分别为暂存 / 取消暂存 / Diff |
| 整文件弹窗 | 未暂存与已暂存文件可开**两栏 Diff 弹窗**（左旧右新、行号对齐、未跟踪文件全文新增）；冲突文件开**三栏合并弹窗**（当前分支 / 合并结果 / 被合入分支，按块选边或两者都要） |
| 提交栏内嵌 | 提交信息、Commit、Stash 移入文件状态顶部；冲突时右侧直接给继续 / 跳过 / 中止 |
| 分支操作 | 本地分支「+」新建、重命名、删除（未合并时二次确认强制删除）；远程分支 Checkout as local（同名本地分支存在时隐藏） |
| 合并来源可选 | 对左栏选中的分支执行合并，来源下拉包含本地与远程分支，固定 `--no-ff` |
| 其他操作 | Rebase（仅当前分支可用）、Rename、Delete 收进右上「其他操作」下拉，变基前有红色风险提示 |
| 游离头 | 推荐路径 `{项目名}-{7位随机}`；Pull 需选远程分支，Push 只允许「新建分支 → 推送 → 绑定」 |
| 分支 / 工作区约束 | 除主工作区外，已绑定分支的工作区不能切换分支（前端禁用 + 后端 `WORKTREE_CANNOT_SWITCH` 双重拦截） |
| i18n | `src/i18n/` 中英双语文案，设置面板切换，Antd 组件 locale 同步切换 |
| 主题升级 | Antd 6.7.2，重新对齐 Serene 紧凑型主题（圆角、控件高度、阴影） |
| 丢弃语义 | Discard All 含未跟踪文件，二次确认并红字提示不可恢复 |

## Phase 7 已实现（交互重构）

| 能力 | 说明 |
| --- | --- |
| 左栏四组 | 工作区 → 远程分支 → 标签 → 贮藏；工作区按「主工作区固定第一、其余按创建时间升序」，行内显示绑定的分支名 |
| 左栏折叠 | 折叠为 56px 图标条，悬停分组图标弹出浮层（工作区浮层底部带「+ 新建工作区」）；折叠状态本地记忆 |
| 顶栏精简 | 去掉工作区下拉；按钮顺序 `Fetch → Pull → Push → 管理分支 → 管理工作区` |
| 管理分支 | 弹窗列出全部本地分支：多选批量删除、行内 Rename / Delete、新建分支；主工作区当前分支不可删，绑定了其他工作区的分支删除时连带删除该工作区 |
| 管理分支弹窗的新建 | 起点默认当前 HEAD，可选本地分支、远程分支或标签 |
| 右栏分支行 | 分支行固定最顶部：主工作区的分支名是纯文字（无边框），点开浮层后在浮层里筛选并切换（选项仅未绑定工作区的分支），其余工作区只读；「文件状态 / 提交历史」并到同一行最右且下划线贴合分隔线，非本地分支时隐藏 |
| 分支操作 | Merge、Rebase、Rename、Delete 收进「分支操作」下拉，紧跟分支名；Merge / Rebase 均为弹窗（Merge 来源含远程、Rebase 上游默认 `origin/<分支>` 否则 main，并保留红字警告） |
| 文件状态分栏 | 左列表右预览，40/60 可拖拽，比例写入 `app_config_dir()/settings.json`；点行看单栏 Diff，点行尾按钮开两栏对比弹窗 |
| 贮藏视图 | 与文件状态一致的左列表右预览；副标题展示 `On main: … · 时间`，行尾按钮开两栏对比 |
| 提交历史 | 列表顶部对齐（车道自 8px 起）且可滚动；选中提交后详情以浮层盖在**历史列表区域**（不越界到侧栏、不进入文件状态 Tab），默认 70%、可拖拽调高，高度写入 `settings.json`；远程分支与标签展示各自引用的历史；元信息为「作者 · 时间 · 相对时间 · 短 hash」，不再单列 PARENT |
| 分支名校验 | 与 `git check-ref-format --branch` 对齐（前后端同源规则），修掉了把合法名 `hotfix/2202020` 判为非法的布尔取反 bug |
| 侧栏底部 | 折叠按钮与设置入口移到侧栏底部；去掉顶部的 BONSAIYUAN 标题行 |
| 工作区行 | 主工作区左列固定显示 `main`，右列跟着该工作区实际检出的分支走 |
| 打开目录 | 分支操作右侧的「打开目录」下拉，默认含系统终端 / VSCode / Zed / Cursor；启动前逐项检测安装情况，未安装的不显示，全部未安装时按钮隐藏（macOS 走 LaunchServices + PATH 双通道） |
| 打开目录配置 | 设置里可增删改条目（名称 / 类型：终端·应用·命令 / 目标 / 参数），支持恢复默认；配置存 `settings.json` |

![Phase 7 文件状态分栏](docs/screenshots/phase7-workspace-split.jpg)

![Phase 7 提交历史与固定详情](docs/screenshots/phase7-commit-detail.jpg)

![Phase 7 合并弹窗与折叠侧栏](docs/screenshots/phase7-merge-modal.jpg)

![Phase 7 管理分支](docs/screenshots/phase7-branch-manager.jpg)

![Phase 7 分支行与浮层详情](docs/screenshots/phase7-detail-overlay.jpg)

![Phase 7 远程分支历史](docs/screenshots/phase7-remote-history.jpg)

![Phase 7 主工作区分支选择](docs/screenshots/phase7b-branch-picker.jpg)

![Phase 7 打开目录](docs/screenshots/phase7b-open-with-menu.jpg)

![Phase 7 打开目录配置](docs/screenshots/phase7b-open-with-settings.jpg)

## 历史阶段

| 阶段 | 能力 |
| --- | --- |
| Phase 1 | 应用骨架、Serene 主题、项目 / Worktree 读取、错误呈现 |
| Phase 2 | Rust lane 分配算法、彩色提交曲线、`@tanstack/react-virtual` 虚拟滚动、提交详情 |
| Phase 3 | worktree 创建（已有 / 新分支 / 游离头）、脏工作区拦截、强制删除、按钮接线 |
| Phase 4 | 工作区文件列表与 Diff、暂存 / 提交 / 贮藏、Fetch / Pull（仅快进）/ Push |
| Phase 5 | 操作状态读取、`--no-ff` 合并、变基、冲突三栏合并、继续 / 跳过 / 中止 |
| Phase 6 | 项目模型重构、文件状态弹窗化、分支 / 标签管理、i18n、Antd 6 紧凑主题 |
| Phase 7 | 左栏四组 + 折叠、文件状态与贮藏分栏预览、管理分支弹窗、提交详情固定底部 |

## 目录结构

```
src/
  api/            IPC 类型、invoke 封装（gitApi / workspaceApi / operationApi / projectApi / branchApi）
  components/
    branch/       新建分支、新建标签弹窗
    common/       跨组件小件
    graph/        提交曲线（虚拟滚动 + 单行 SVG）、提交详情
    layout/       顶栏、左栏、右栏、操作条、游离头同步弹窗
    merge/        操作横幅、三栏合并编辑器
    project/      新建 / 克隆 / 移除项目弹窗
    workspace/    文件状态、贮藏视图、可拖拽分栏、两栏 Diff / 三栏合并弹窗
    worktree/     新建与管理 worktree 弹窗
  hooks/          useCommitGraph 等
  i18n/           messages.ts（中英键表）、useT / useI18nStore
  lib/            路径、时间、引用、文件状态等纯函数
  stores/         project / repo / nav / view / workspace / operation / layout
  themes/         sereneTheme.ts
src-tauri/src/
  git/            cli、repo、worktree、branch_ops、graph、status、actions、merge、operation、sync、testkit
  models.rs       IPC 数据结构（全部 camelCase）
  projects.rs     项目列表持久化、init / clone
  main.rs         50 条 #[tauri::command]
```

## 关键设计决策

1. **读写分离**：读操作（提交图、状态、Diff）走 `git2`，写操作（staging、commit、worktree、merge/rebase、网络）走系统 `git` CLI，错误原文保留在 `detail` 里。
2. **提交曲线在 Rust 算**：lane 分配、颜色、跨行连线全部由 `git/graph.rs` 产出，前端只画；颜色绑线程不绑列，列优先复用。
3. **配置放应用配置目录**：项目列表用 `appConfigDir()/projects.json`，跨平台且不污染仓库；写入走临时文件 + rename。
4. **项目 / 工作区 / 分支三层模型**：一个项目 = 一个主工作区 + N 个附加工作区；一个分支最多绑定一个工作区；选中分支会自动切到它绑定的工作区。
5. **非主工作区禁止切分支**：前端禁用按钮，后端 `WORKTREE_CANNOT_SWITCH` 兜底，避免"看起来切了、其实没切"。
6. **冲突标签由后端定角色、前端翻译**：后端返回 `current / incoming / upstream / replay` 角色键，界面按 i18n 渲染，rebase 下 ours/theirs 反转不会说错。
7. **字符串不拼给用户看**：所有 IPC 错误码集中映射成文案，Diff 用结构化 hunk 而非统一 diff 文本。
8. **网络操作保守**：Pull 仅 `--ff-only`，不留半合并工作区；游离头 Push 只允许新建分支后推送。

## 已知限制

- `git commit` 的编辑器行为在 CLI 里被 `GIT_EDITOR=true` 兜底，暂不支持在应用内解决"commit message 模板/钩子"类交互。
- 提交历史分页以 offset 重走 HEAD，超大仓库翻到很深处会变慢。
- 合并 / 变基的冲突只支持文本三方合并；二进制文件退化为整文件选边。
- 推送使用系统 SSH 凭据，应用内暂不管理凭据与代理。

## 下一步（候选）

- 提交历史按分支 / 作者过滤与搜索
- 远程分支跟踪设置、标签推送
- 冲突解决后自动暂存与提交模板
- 多窗口 / 多项目并排
