# 开发指南

## 环境

| 依赖 | 版本/说明 |
| --- | --- |
| Node | ≥ 20（开发用 24.x） |
| pnpm | 12.x；`node_modules/.pnpm-store` 是该项目的 store |
| Rust | stable（开发用 1.100） |
| Xcode Command Line Tools | macOS 构建 Tauri 必需 |
| Git | 系统 git（写操作全部走它） |

## 常用命令

```bash
pnpm install                          # 装前端依赖
pnpm dev                              # 只起 Vite（1420）
pnpm tauri dev                        # 起桌面应用（会同时起 Vite）
pnpm build                            # tsc --noEmit + vite build
pnpm tauri build                      # 打包安装包

cd src-tauri
cargo test                            # 75 个测试
cargo check --all-targets             # 快速类型检查
cargo fmt && cargo clippy --all-targets
```

- Vite 端口固定 1420（`strictPort`）。启动前确认没被占用：`lsof -nP -iTCP:1420 -sTCP:LISTEN`。
- 杀掉残留进程时按二进制名找，不要只杀 pnpm 包装进程：`ps -axo pid,command | grep target/debug/yuanbonsai`。
- Rust 依赖写 `~/.cargo`。在沙箱/受限环境里跑 cargo 会静默卡住，报 `Operation not permitted (os error 1)`；用完整权限或先配好国内镜像（`~/.cargo/config.toml` 的 sparse 镜像）。

## 手动打包 macOS 安装包（旧脚本）

GitHub 托管的 macOS runner 在当前账号下不可用（`macos-14` 报 configuration not supported、`macos-13` 长时间排队），所以 macOS 产物在本地用脚本发布：

```bash
release-config/release-macos.sh          # 构建 x64 + arm64 并上传到最近一个 tag 的 Release
release-config/release-macos.sh v0.2.0   # 指定 tag
release-config/release-macos.sh --skip-upload   # 只构建 + 校验
release-config/release-macos.sh --targets x64   # 只出 Intel 包
```

脚本会：装缺失的 Rust target → 分别构建两个 DMG → 挂载校验架构 / Bundle Identifier / ad-hoc 签名 → `gh release upload --clobber`。前置是 `gh auth login` 且该 tag 的 Release 已存在（由 CI 的 Linux/Windows job 创建，或手动 `gh release create`）。

新的发布流程请用 [`release-config/release.mjs`](#发布)（读配置文件、校验三处版本、核对资产齐全），本脚本仅作为「只想补 macOS 包」的快捷方式保留。

## 测试策略

- 所有 Git 相关测试用 `src-tauri/src/git/testkit.rs`：`Sandbox` 建系统临时目录，`Drop` 时递归删除；`init_repo()` 配好 `user.name/email` 并初始化 `main`。
- 测试都跑真实 `git`，不 mock：worktree、merge、rebase、stash 的行为必须由真实 git 验证。
- 网络相关测试只验证错误映射，不发真实请求。
- 新增命令时至少补一个正常路径 + 一个错误路径。
- 前端目前没有单元测试；关键交互靠 `pnpm build` 的类型检查 + 实机截图验证。

## 调试 IPC

1. 前端出错时看 `normalizeError()` 的结果：`code` 决定分支逻辑，`detail` 通常是 git stderr。
2. 命令没注册会在浏览器控制台报 `command not found` —— 检查 `main.rs` 的 `generate_handler!`。
3. 想看 Rust 侧日志：在命令里 `eprintln!`，输出会进 `pnpm tauri dev` 的终端。
4. 参数名不一致会报 `invalid args`：JS 用 camelCase，Rust 形参用 snake_case。

## 实机验证（macOS）

- 窗口号：`swift /tmp/winid.swift`（自备脚本，遍历 `CGWindowListCopyWindowInfo`），再 `screencapture -l <id> -x out.png` 抓应用窗口。
- 屏幕锁定时 `screencapture` 只能抓到登录界面，先 `caffeinate -u -t 3`。
- 全屏截图用 `screencapture -x`；retina 下是 2x 像素。
- 测试仓库放在仓库外（例如 `~/codes/test_demo`），避免污染项目。

## 常见坑

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `cargo` 静默卡住 | 沙箱不能写 `~/.cargo` | 用完整权限运行，或配置镜像 |
| `Port 1420 is already in use` | 上一轮 Vite 没退 | 按端口找 pid 杀掉 |
| `--continue` 后界面无响应 | git 拉起了编辑器 | `cli.rs` 已注入 `GIT_EDITOR=true`，不要在别处覆盖 |
| 错误提示只有 `git commit --file -` | 失败信息在 **stdout** 而非 stderr | `cli.rs` 失败时合并 stdout+stderr 再取首行 |
| 冲突标签是“我们/他们”但方向反了 | rebase 的 ours/theirs 语义相反 | 后端返回角色键，前端 `sideLabel()` 翻译 |
| 浮层盖住整个窗口 | 父容器缺少 `position: relative` | `.commit-graph` 必须是定位上下文 |
| 旧 `settings.json` 读不出比例 | 新字段没有 serde 默认值 | 新增字段必须带 `#[serde(default = ...)]` |
| 幽灵 worktree 删不掉 | 目录已被手工删除 | `remove` 会先 `git worktree prune` |
| 路径比较失败 | `/var` 与 `/private/var` 是同一目录 | 用 canonicalize 后比较，不要字符串前缀判断 |
| 中文文案漏翻 | 只加了 `zh` 没加 `en` | `messages.ts` 两份都必须加 |

## 已知限制 / TODO

- 提交历史分页每次从 HEAD 重放车道状态，超大仓库翻到很后面会变慢；上限 1000 条。
- Diff 超过 4000 行截断，没有“展开全部”入口。
- merge 的提交信息使用 git 默认（`Merge branch 'x'`），没有自定义模板。
- 二进制冲突只能整文件选边，没有逐字节合并。
- 前端未做 code splitting，产物约 950 kB（gzip 约 303 kB）。
- 「打开目录」按平台实现：macOS 用 `open -Ra` + `Terminal.app`；Windows 用 `where` 和 `%LOCALAPPDATA%`/`%ProgramFiles%` 常见路径，终端默认 `wt`；Linux 用 `which` 和 `/usr/bin`、`/snap/bin`，终端默认 `gnome-terminal`。检测不到的工具不会出现在下拉里。
- 未实现：交互式 rebase（squash/reword）、cherry-pick/revert 的 UI（后端能识别状态）、多个远程的凭据管理、子模块。

## 发布

发布相关的脚本、模板与发布说明都放在 `release-config/`（见该目录的 `README.md`）。主脚本是 `release-config/release.mjs`，配置文件默认 `release-config/release.json`（`release-config/release.local.json` 已被 `.gitignore` 忽略）。

配置字段：

| 字段 | 说明 |
| --- | --- |
| `tag` | 形如 `v0.2.0`，必须与 `package.json`、`tauri.conf.json`、`Cargo.toml` 三处版本号一致 |
| `name` | Release 标题 |
| `draft` / `prerelease` | 是否草稿 / 预发布 |
| `notes.zh` / `notes.en` | 发布说明 Markdown 路径，建议放 `release-config/notes/zh-CN/<tag>.zh.md` 与 `release-config/notes/en-US/<tag>.en.md`；脚本按「中文 → `---` → English」拼接 |
| `build.<platform>` | `mode: local` 走本机 `pnpm tauri build`；`mode: ci` 由 GitHub Actions 产出 |
| `assets.<platform>` | 该平台必须出现在 Release 上的文件名（本地产物写相对路径，CI 产物写文件名） |

常用命令：

```bash
node release-config/release.mjs --dry-run          # 只校验配置、版本、notes 与产物，不改远端
node release-config/release.mjs --skip-build       # 复用已有产物，只更新 Release 与上传
node release-config/release.mjs --local-only       # 只处理 mode=local（macOS），不触发 CI
node release-config/release.mjs --ci               # 额外触发 release.yml 并等待四平台完成
pnpm release                                # 等价于 node release-config/release.mjs
```

版本号不一致时，先执行 `node release-config/release.mjs --sync-version`，它会按配置写回 `package.json`、`tauri.conf.json`、`Cargo.toml`；提交后再发布。

脚本行为：预检（工作区干净、`gh` 登录、三处版本一致、notes 非空）→ 本机构建并校验产物 → 可选触发 CI → 创建/更新 Release → 上传本地产物 → 核对远端资产是否齐全，缺任何一个都会非零退出。

注意：本仓库的 macOS 任务在 GitHub 托管 runner 上不可用（`macos-14` 报 `configuration not supported`，`macos-13` 长时间无 runner），所以 macOS 资产用 `--local-only` 本机出，Windows/Linux 由 CI 出；`release-config/release-macos.sh` 是早期只做 macOS 的版本，保留但新流程请用 `release-config/release.mjs`。

## 提交与文档约定

- 提交信息用 `feat:` / `fix:` / `docs:` / `test:` / `chore:` 前缀。
- 改动行为时同步更新：
  - 命令/参数/错误码 → `docs/ipc-contract.md`
  - 数据结构 → `docs/data-model.md`
  - 用户可见流程 → 对应 `docs/features/*.md`
  - 测试数、能力表 → 根 `README.md`
- 文档最后核对时间写在每篇末尾或 README。

## 命令执行线程

所有 `#[tauri::command]` 都标注为 `(async)`，由 Tauri 放到阻塞线程池执行。Git CLI（fetch/pull/push、worktree、merge 等）是同步阻塞调用，如果留在主线程会让窗口在命令返回前无法重绘——表现就是「点了按钮过一会儿才出现 loading」。新增命令时保持 `#[tauri::command(async)]`。
