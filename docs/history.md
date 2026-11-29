# 开发历史与阶段能力

这份文档记录 BonsaiYuAn 从 Phase 1 到 0.1.0 的能力演进，用于回答「某个功能是哪一阶段做的」「为什么当时这样设计」。当前版本的能力与用法请看根目录 [README](../README.md)。

## 阶段总览

| 阶段 | 主题 | 关键能力 |
| --- | --- | --- |
| Phase 1 | 骨架与 IPC | 应用骨架、Serene 主题、项目 / Worktree 读取、错误呈现 |
| Phase 2 | 提交曲线 | Rust lane 分配算法、彩色曲线、`@tanstack/react-virtual` 虚拟滚动、提交详情 |
| Phase 3 | Worktree 生命周期 | 创建（已有 / 新分支 / 游离头）、脏工作区拦截、强制删除、按钮接线 |
| Phase 4 | 工作区与网络 | 文件列表与 Diff、暂存 / 提交 / 贮藏、Fetch / Pull（仅快进）/ Push |
| Phase 5 | 合并与变基 | 操作状态读取、`--no-ff` 合并、变基、三栏冲突合并、继续 / 跳过 / 中止 |
| Phase 6 | 项目模型重构 | 项目 / 工作区分离、文件状态弹窗化、分支 / 标签管理、i18n、Antd 6 紧凑主题 |
| Phase 7 | 交互重构 | 左栏四组 + 折叠、分栏预览、管理分支、详情浮层、打开目录 |
| 0.1.0 | 首个发布 | 跨平台安装包（macOS / Windows / Linux）、跨平台「打开目录」、README 与文档定型 |

## Phase 6：项目模型重构

| 能力 | 说明 |
| --- | --- |
| 项目 / 工作区分离 | 顶栏两个下拉：项目（导入、新建、克隆、最近列表、移除并可选删磁盘）、工作区（切换、新建、管理）；顶栏不再放分支 |
| 项目配置持久化 | `app_config_dir()/projects.json`（macOS `~/Library/Application Support/com.bonsaiyuan.desktop/`），原子写入、按最近打开排序，启动静默恢复 |
| 文件状态重构 | Tab 置顶且「文件状态」在前；默认跟随所选分支；冲突 / 已暂存 / 未暂存三组，组头带 Unstage All、Stage All、Discard All，行尾图标分别为暂存 / 取消暂存 / Diff |
| 整文件弹窗 | 未暂存与已暂存文件可开两栏 Diff 弹窗（左旧右新、行号对齐、未跟踪文件全文新增）；冲突文件开三栏合并弹窗 |
| 提交栏内嵌 | 提交信息、Commit、Stash 移入文件状态顶部；冲突时右侧直接给继续 / 跳过 / 中止 |
| 分支操作 | 本地分支「+」新建、重命名、删除（未合并时二次确认强制删除）；远程分支检出为本地分支 |
| 合并来源可选 | 对左栏选中的分支执行合并，来源下拉包含本地与远程分支，固定 `--no-ff` |
| 其他操作 | Rebase（仅当前分支可用）、Rename、Delete 收进下拉，变基前有红色风险提示 |
| 游离头 | 推荐路径 `{项目名}-{7位随机}`；Pull 需选远程分支，Push 只允许「新建分支 → 推送 → 绑定」 |
| 分支 / 工作区约束 | 除主工作区外，已绑定分支的工作区不能切换分支（前端禁用 + 后端 `WORKTREE_CANNOT_SWITCH` 双重拦截） |
| i18n | `src/i18n/` 中英双语文案，设置面板切换，Antd 组件 locale 同步切换 |
| 主题升级 | Antd 6.7.2，重新对齐 Serene 紧凑型主题（圆角、控件高度、阴影） |
| 丢弃语义 | Discard All 含未跟踪文件，二次确认并红字提示不可恢复 |

## Phase 7：交互重构

| 能力 | 说明 |
| --- | --- |
| 左栏四组 | 工作区 → 远程分支 → 标签 → 贮藏；工作区按「主工作区固定第一、其余按创建时间升序」，行内显示绑定的分支名 |
| 左栏折叠 | 折叠为 56px 图标条，悬停分组图标弹出浮层；折叠状态本地记忆 |
| 顶栏精简 | 去掉工作区下拉；按钮顺序 `Fetch → Pull → Push → 管理分支 → 管理工作区` |
| 管理分支 | 弹窗列出全部本地分支：多选批量删除、行内 Rename / Delete、新建分支；主工作区当前分支不可删，绑定了其他工作区的分支删除时连带删除该工作区 |
| 右栏分支行 | 分支行固定最顶部：主工作区的分支名是纯文字，点开浮层后在浮层里筛选并切换（选项仅未绑定工作区的分支），其余工作区只读；「文件状态 / 提交历史」并到同一行最右 |
| 分支操作 | Merge、Rebase、Rename、Delete 收进「分支操作」下拉；Merge / Rebase 均为弹窗 |
| 文件状态分栏 | 左列表右预览，40/60 可拖拽，比例写入 `settings.json`；点行看单栏 Diff，点行尾按钮开两栏对比弹窗 |
| 贮藏视图 | 与文件状态一致的左列表右预览；副标题展示 `On main: … · 时间` |
| 提交历史 | 列表顶部对齐（车道自 8px 起）且可滚动；选中提交后详情以浮层盖在历史列表区域，默认 70%、可拖拽调高，高度写入 `settings.json`；远程分支与标签展示各自引用的历史 |
| 分支名校验 | 与 `git check-ref-format --branch` 对齐（前后端同源规则） |
| 侧栏底部 | 折叠按钮与设置入口移到侧栏底部 |
| 打开目录 | 分支行右侧的下拉，默认含各平台常见终端与编辑器；启动前逐项检测，未安装的不显示，全部未安装时按钮隐藏 |
| 打开目录配置 | 设置里可增删改条目（名称 / 类型 / 目标 / 参数），支持恢复默认 |

## 0.1.0：首个发布

- 平台：macOS（Intel / Apple Silicon）、Windows x64、Linux x64（deb / AppImage）。
- 「打开目录」补齐三平台：macOS `open -Ra` + `Terminal.app`；Windows `where` + 常见安装路径，终端默认 `wt`；Linux `which` + `/usr/bin`、`/snap/bin`，终端默认 `gnome-terminal`。
- 远程分支视图精简：去掉「可检出为本地分支」提示与「打开目录」；同名本地分支存在时「检出为本地分支」置灰并提示。
- 发布流程：推送 `v*` tag 触发 GitHub Actions 四平台构建，资产自动挂到 Release。

## 截图

| | |
| --- | --- |
| ![Phase 7 文件状态分栏](screenshots/phase7-workspace-split.jpg) | ![Phase 7 提交历史与浮层详情](screenshots/phase7-detail-overlay.jpg) |
| ![Phase 7 合并弹窗](screenshots/phase7-merge-modal.jpg) | ![Phase 7 管理分支](screenshots/phase7-branch-manager.jpg) |
| ![Phase 7 远程分支历史](screenshots/phase7-remote-history.jpg) | ![Phase 7 分支选择浮层](screenshots/phase7b-branch-picker.jpg) |
| ![Phase 7 打开目录](screenshots/phase7b-open-with-menu.jpg) | ![Phase 7 打开目录配置](screenshots/phase7b-open-with-settings.jpg) |

更早阶段的截图（Phase 2–5）保留在 `docs/screenshots/` 中，文件名以对应阶段开头。
