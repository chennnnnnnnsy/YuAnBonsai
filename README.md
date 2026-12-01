# YuAnBonsai

跨平台 Git 桌面客户端，以 **Worktree 为一等公民**。
用 Tauri 2 + Rust + React 18 + Antd 6 构建：彩色提交曲线、按分支隔离的工作区、把「切分支」变成窗口顶部的一次选择。

**中文** ｜ [English](README.en.md)

![文件状态与分栏预览](docs/screenshots/phase7-workspace-split.jpg)

---

## 概述

多分支并行开发时，传统客户端让你反复 `stash` → 切分支 → `stash pop`。YuAnBonsai 换了个模型：**一个项目 = 一个主工作区 + N 个附加工作区**，每个工作区分到独立目录、绑定一个分支，切分支等于切窗口。

### 核心能力

- **项目 / 工作区模型**：项目列表持久化，主工作区与附加工作区一屏管理；分支与工作区绑定关系明确到「一个分支最多一个工作区」。
- **彩色提交曲线**：lane 分配、颜色与跨行连线全部在 Rust 侧计算，前端用 `@tanstack/react-virtual` + 单行 SVG 渲染，五千条提交也只画可见行。
- **行级三栏冲突合并**：merge / rebase 冲突在独立弹窗里按块选择「我方 / 对方 / 两者都要」，rebase 下 ours/theirs 的语义反转由后端标注角色、前端翻译。
- **文件状态与 Diff**：冲突 / 已暂存 / 未暂存三组，组头批量操作；单栏预览、两栏对比、三栏合并三种视图各就各位。
- **分支与标签管理**：新建 / 重命名 / 删除 / 批量删除、远程分支检出为本地、标签（轻量 / 附注）、来源可选的 `--no-ff` 合并。
- **双语文档与界面**：中英文案集中管理，设置里切换，Antd 组件 locale 同步；`docs/` 下另有供开发与 AI 助手使用的架构文档。

### 设计取舍

1. **读写分离**：读（提交图、状态、Diff）走 `git2`，写（staging、commit、worktree、merge/rebase、网络）调用系统 Git CLI —— 性能与「和命令行行为一致」之间选了后者兜底。
2. **结构化优先**：Diff 以 hunk/行返回而不是统一 diff 文本，错误以错误码返回而不是拼接文案，前端负责翻译与呈现。
3. **明确的写操作**：Pull 默认按 `merge` 拉取，可在设置里改成 `rebase` 或 `ff-only`；游离头 Push 只允许「新建分支 → 推送 → 绑定」。
4. **不做隐式魔法**：非主工作区不允许切分支，配置写入应用配置目录而不是仓库，所有破坏性操作都有明确的二次确认。

当前代码版本 **0.1.2**（开发中；最近发布 v0.1.1），开发过程见 [docs/history.md](docs/history.md)。

## 安装

### 系统要求

- macOS 10.13+（Intel 与 Apple Silicon 分别提供安装包）
- Windows 10/11 x64
- Linux x64（deb / AppImage，需要 WebKitGTK 4.1）
- 系统需已安装 **Git 2.30+**（读写分离：读用 git2，写调用 `git` 命令）

### 下载安装包

到 [Releases](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/latest) 按平台下载：

| 平台 | 产物 |
| --- | --- |
| macOS Intel | [`YuAnBonsai_0.1.0_x64.dmg`](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/download/v0.1.0/YuAnBonsai_0.1.0_x64.dmg) |
| macOS Apple Silicon | [`YuAnBonsai_0.1.0_aarch64.dmg`](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/download/v0.1.0/YuAnBonsai_0.1.0_aarch64.dmg) |
| Windows x64 | [`YuAnBonsai_0.1.0_x64-setup.exe`](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/download/v0.1.0/YuAnBonsai_0.1.0_x64-setup.exe)（推荐）或 [`YuAnBonsai_0.1.0_x64_en-US.msi`](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/download/v0.1.0/YuAnBonsai_0.1.0_x64_en-US.msi) |
| Linux x64 | [`YuAnBonsai_0.1.0_amd64.deb`](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/download/v0.1.0/YuAnBonsai_0.1.0_amd64.deb) 或 [`YuAnBonsai_0.1.0_amd64.AppImage`](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/download/v0.1.0/YuAnBonsai_0.1.0_amd64.AppImage) |

> 安装包**未做代码签名与公证**：macOS 首次打开请右键 → 打开（或 `xattr -dr com.apple.quarantine /Applications/YuAnBonsai.app`）；Windows 可能提示 SmartScreen，选择「更多信息 → 仍要运行」。

### 从源码构建

前置：Node ≥ 20、pnpm ≥ 9、Rust stable、系统 Git。

```bash
pnpm install
pnpm tauri dev      # 开发模式（Vite + cargo，热更新）
pnpm tauri build    # 打包本平台安装包
```

产物在 `src-tauri/target/release/bundle/`。仅构建前端用 `pnpm build`（`tsc --noEmit && vite build`）。

维护者发布用 `release-config/release.mjs`（读 `release-config/release.json`，校验版本、构建 macOS 包、可选触发 CI 并核对资产），细节见 [开发指南](docs/dev-guide.md#发布)。

### 首次启动

应用会在系统配置目录写入两份文件（macOS 为 `~/Library/Application Support/com.yuanbonsai.desktop/`）：

- `projects.json`：最近打开的项目，启动时静默恢复；
- `settings.json`：分栏比例、详情浮层高度、「打开目录」工具列表。

删除这两个文件即可恢复默认行为。

## 使用

### 五分钟上手

1. **打开项目**：顶栏「项目」→ 导入本地仓库（或新建、克隆）。
2. **选工作区 / 分支**：左栏「工作区」列出主工作区与附加工作区；点击即切到该工作区，右栏落到它绑定分支的「文件状态」。
3. **处理改动**：文件状态里点行看单栏 Diff，行尾按钮开两栏对比；组头的 Stage All / Unstage All / Discard All 批量操作。
4. **提交**：顶部输入提交信息 → Commit；「提交历史」里看到新提交与曲线刷新。
5. **合并与冲突**：在「分支操作」里发起 Merge / Rebase；冲突时进入三栏合并弹窗，逐块选边后点「继续」。

### 界面分区

| 区域 | 内容 |
| --- | --- |
| 顶栏 | 项目下拉、Fetch / Pull / Push、管理分支、管理工作区、设置 |
| 左栏 | 工作区 → 远程分支 → 标签 → 贮藏；可折叠为图标条，悬停弹出浮层 |
| 右栏第一行 | 分支名（主工作区可点开浮层筛选切换）、分支操作、打开目录 |
| 右栏 Tabs | 文件状态 / 提交历史（仅本地分支显示） |

### 常用操作

| 想做什么 | 去哪里 |
| --- | --- |
| 新建工作区 | 左栏「工作区」右侧 `+`，或「管理工作区」弹窗底部「新建工作区」 |
| 切分支 | 主工作区：点分支名 → 浮层里筛选 → 选中即检出；其他工作区只读 |
| 新建 / 删除 / 改名分支 | 顶栏「管理分支」；批量删除时未合并分支会二次确认 |
| 合入其他分支 | 选中目标分支 →「分支操作」→ Merge → 选来源（本地或远程） |
| 同步远程 | 顶栏 Fetch / Pull / Push；Pull 的分叉处理方式（合并 / 变基 / 仅快进）在设置里选；游离头 Push 会要求先新建分支 |
| 暂存改动 | 文件状态「未暂存」组 → 行尾暂存按钮，或组头 Stage All |
| 贮藏 | 提交栏 Stash；左栏「贮藏」查看、Apply / Pop / Drop |
| 用外部编辑器打开 | 分支行「打开目录」→ 选已安装的工具（终端 / VSCode / Cursor / Zed，按平台检测） |
| 切换语言 / 配置打开目录 | 左栏底部「设置」 |

### 设置

- **语言**：中文 / English，Antd 组件文案同步切换。
- **打开目录**：增删改工具条目（名称 / 类型：终端·应用·命令 / 目标 / 参数），支持恢复默认；只会显示检测到已安装的工具。
- **拉取方式**：合并（默认）/ 变基 / 仅快进；合并与变基都按 Git 标准行为处理分叉，冲突会停在合并或变基状态。
- **分栏比例**：文件状态与贮藏的左右分栏、提交详情浮层高度，拖拽后自动记忆。

## 常见问题

**macOS 提示「无法验证开发者」**
未公证导致。右键应用 → 打开；或执行 `xattr -dr com.apple.quarantine /Applications/YuAnBonsai.app`。

**`Error: Port 1420 is already in use`**
上一次 `pnpm tauri dev` 的 Vite 没退干净。`lsof -nP -iTCP:1420 -sTCP:LISTEN` 找到 PID 后结束，再启动。

**为什么非主工作区不能切分支？**
工作区与分支是一对一绑定的，切分支应该新建一个工作区，否则会出现「界面显示的分支」与「目录实际内容」不一致。

**Pull 遇到「本地与远端已分叉」怎么办？**
默认是「合并」策略：会生成一个合并提交（与命令行 `git pull` 一致）；也可以在设置里改成「变基」或「仅快进」。选「仅快进」时，本地有未推送提交就会被拒绝——这是快进的语义，不是 bug。

**冲突没解决完，「继续」是灰的**
需要先把所有冲突文件都保存并标记为已解决。

## 开发与文档

技术栈：Tauri 2 · Rust（git2 + 系统 Git CLI）· React 18 · Antd 6 · Zustand · Vite。

```bash
pnpm tauri dev              # 开发
pnpm build                  # 前端类型检查 + 构建
pnpm tauri build            # 打包
cd src-tauri && cargo test  # Rust 测试（真实 git 临时仓库）
```

代码结构与各功能逻辑写在 `docs/`（中英各一套）：

- 中文：[docs/README.md](docs/README.md)
- English: [docs/en/README.md](docs/en/README.md)

包括架构与读写分离、IPC 契约与错误码、数据模型、提交曲线车道算法、工作区与 Diff、合并与冲突、项目与工作区、分支与标签、开发与调试指南，以及 [开发历史](docs/history.md)。
