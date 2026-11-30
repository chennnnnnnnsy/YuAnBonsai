# release-config

发布相关的一切都放在这里：脚本、配置模板、发布说明。CI workflow 仍留在 `.github/workflows/release.yml`（GitHub 只认那个位置）。

```
release-config/
├── README.md                 # 本文件
├── release.mjs               # 主发布脚本（Node，零依赖）
├── release-macos.sh          # 旧脚本：只补 macOS 两个 DMG
├── release.json              # 发布配置（入库，按需修改）
├── release.local.json        # 个人覆盖配置（已被 .gitignore 忽略）
└── notes/
    ├── zh-CN/<tag>.zh.md
    └── en-US/<tag>.en.md
```

## 快速开始

```bash
# 1. 改 release-config/release.json：tag / name / notes / assets
# 2. 同步版本号（写回 package.json、tauri.conf.json、Cargo.toml）
node release-config/release.mjs --sync-version
# 3. 写发布说明：release-config/notes/zh-CN/<tag>.zh.md 与 en-US/<tag>.en.md
# 4. 提交后先演练
pnpm release --dry-run
# 5. 正式发布
pnpm release --local-only     # 只本机构建 macOS 并上传
pnpm release --ci             # 或：本机构建 macOS + 触发 CI 出 Windows/Linux
```

## 配置字段

| 字段 | 说明 |
| --- | --- |
| `tag` | 形如 `v0.2.0`；必须与 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 三处版本号一致（去掉前缀 `v`） |
| `name` | Release 标题 |
| `version` | 可选，默认取 `tag` 去掉 `v`；`--sync-version` 会把它写回三处版本文件 |
| `draft` / `prerelease` | 草稿 / 预发布 |
| `target` | 可选，创建 tag 时指向的提交（默认当前 HEAD） |
| `notes.zh` / `notes.en` | 发布说明路径，脚本按「中文 → `---` → English」拼接；`draft: true` 时加草稿提示 |
| `build.<platform>` | `mode: "local"` 用本机 `pnpm tauri build`；`mode: "ci"` 由 GitHub Actions 产出；local 需给 `target`（如 `aarch64-apple-darwin`），可选 `bundles` |
| `assets.<platform>` | 该平台必须出现在 Release 上的文件。本地产物写相对仓库根的路径，CI 产物写文件名。核对阶段缺一个就非零退出 |

## 命令与开关

```bash
node release-config/release.mjs [--config <path>] [--dry-run] [--skip-build] [--local-only] [--ci] [--allow-dirty]
pnpm release                    # 等价于 node release-config/release.mjs
```

| 开关 | 作用 |
| --- | --- |
| `--config <path>` | 指定配置，默认 `release-config/release.json` |
| `--dry-run` | 只做预检、打印将执行的命令，不构建、不改远端 |
| `--skip-build` | 跳过构建，直接使用已有产物 |
| `--local-only` | 只处理 `mode: "local"` 的平台，不触发 CI |
| `--ci` | 触发 `release.yml` 并等待四个平台完成 |
| `--allow-dirty` | 允许工作区有未提交改动（不建议） |
| `--sync-version` | 按配置把版本号写回 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 后退出，提交后再发布 |

## 脚本行为

1. **预检**：git 仓库、工作区干净、`gh auth status`、三处版本号、notes 非空。版本不一致时会提示先运行 `--sync-version`。
2. **本机构建**：对每个 `mode: "local"` 的平台 `rustup target add` + `pnpm tauri build --target … --bundles …`，校验产物存在且非空。
3. **可选 CI**：`--ci` 时确保 tag 已推送，`gh workflow run release.yml --ref <tag>`，轮询并 `gh run watch`。
4. **创建/更新 Release**：不存在则 `gh release create`，存在则 `gh release edit`。
5. **上传**：本地产物 `gh release upload --clobber`。
6. **核对**：比对配置声明的资产与远端资产，打印每个资产的下载链接。

## 注意

- **macOS CI runner 在本仓库不可用**（`macos-14` 报 `configuration not supported`，`macos-13` 长时间排队），workflow 里的 macOS job 默认跳过（`if: matrix.platform != 'macos-13' || vars.ENABLE_MACOS == 'true'`），所以 macOS 资产用本机 `--local-only` 出，Windows/Linux 走 CI。
- 只跑 `pnpm release`（不带 `--ci`）时，配置里 `mode: "ci"` 的资产不会被生产，核对阶段会报缺失并以非零退出——这是预期行为，用于提醒你资产不齐。
- 版本号、tag、资产文件名三者必须同步；核对只看文件名，改名后记得同步 `assets`。
- `release-macos.sh` 只构建并上传 macOS DMG，不读配置；新流程请用 `release.mjs`。

---

## English

Everything release-related lives here: the script, config template and release notes. The CI workflow stays at `.github/workflows/release.yml` (GitHub only reads that path).

```bash
node release-config/release.mjs --sync-version
pnpm release --dry-run       # validate config, versions, notes and artifacts
pnpm release --local-only    # build macOS locally, upload, verify
pnpm release --ci            # also trigger CI for Windows/Linux
```

Fields: `tag` (must match the three version files), `name`, `version` (optional, defaults to `tag` without `v`), `draft`, `prerelease`, optional `target`, `notes.{zh,en}` markdown paths, `build.<platform>` with `mode: local|ci`, and `assets.<platform>` listing files that must exist on the release.

Flags: `--config`, `--dry-run`, `--skip-build`, `--local-only`, `--ci`, `--allow-dirty`, `--sync-version`.

Run `node release-config/release.mjs --sync-version` first to write the configured version into `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then commit before releasing.

The script preflights the repo and versions, builds local targets, optionally triggers `release.yml`, creates or updates the release, uploads local artifacts, then verifies every declared asset exists remotely.

Note: GitHub-hosted macOS runners are unavailable in this repository, so the workflow gates the macOS jobs behind the `ENABLE_MACOS` repository variable (skipped by default) and macOS artifacts are built locally; Windows/Linux come from CI. Running without `--ci` intentionally fails verification when `mode: "ci"` assets are missing.
