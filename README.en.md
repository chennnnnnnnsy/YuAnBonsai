# YuAnBonsai

A cross-platform Git desktop client that treats **worktrees as first-class citizens**.
Built with Tauri 2 + Rust + React 18 + Antd 6: a colored commit graph, per-branch working directories, and "switching branches" reduced to one choice in the top bar.

[中文](README.md) ｜ **English**

![Files tab and split preview](docs/screenshots/phase7-workspace-split.jpg)

---

## Overview

With several branches in flight, a traditional client makes you stash, switch, and stash-pop. YuAnBonsai uses a different model: **one project = one main worktree + N additional worktrees**, each with its own directory and bound branch. Switching branches means switching windows.

### Highlights

- **Project / worktree model** — persisted project list, main and additional worktrees managed in one place, one branch bound to at most one worktree.
- **Colored commit graph** — lane assignment, colors, and cross-row curves are computed in Rust; the frontend renders them with `@tanstack/react-virtual` and single-row SVG, so only visible rows are painted.
- **Line-level three-way merge** — merge/rebase conflicts open in a dedicated dialog where each block can take ours, theirs, or both; rebase's inverted ours/theirs semantics are labeled by the backend and translated by the frontend.
- **Files and diffs** — conflict / staged / unstaged groups with bulk actions; inline preview, side-by-side compare, and three-way merge each in their own view.
- **Branches and tags** — create, rename, delete (bulk included), check out a remote branch as local, lightweight and annotated tags, `--no-ff` merges with a selectable source.
- **Bilingual UI and docs** — Chinese and English strings in one place, switched in Settings along with Antd's locale; `docs/` ships an English architecture set for developers and AI assistants.

### Design trade-offs

1. **Read/write split** — reads (graph, status, diff) use `git2`; writes (staging, commit, worktree, merge/rebase, network) shell out to the system Git CLI, so behavior matches the command line.
2. **Structured first** — diffs come back as hunks/lines, errors as codes; the frontend owns presentation and translation.
3. **Explicit writes** — pull defaults to `merge` and can be switched to `rebase` or `ff-only` in Settings; detached-HEAD push must create a branch first.
4. **No hidden magic** — non-main worktrees cannot switch branches, configuration lives in the app config dir, and destructive actions always confirm.

Current source version **0.1.2** (unreleased; latest release v0.1.1). See [docs/en/history.md](docs/en/history.md) for the roadmap of what landed when.

## Install

### Requirements

- macOS 10.13+ (separate Intel and Apple Silicon bundles)
- Windows 10/11 x64
- Linux x64 (deb / AppImage, WebKitGTK 4.1)
- **Git 2.30+** installed (reads use git2, writes call `git`)

### Download

Grab the bundle for your platform from [Releases](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/latest):

| Platform | Asset |
| --- | --- |
| macOS Intel | [`YuAnBonsai_0.1.0_x64.dmg`](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/download/v0.1.0/YuAnBonsai_0.1.0_x64.dmg) |
| macOS Apple Silicon | [`YuAnBonsai_0.1.0_aarch64.dmg`](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/download/v0.1.0/YuAnBonsai_0.1.0_aarch64.dmg) |
| Windows x64 | [`YuAnBonsai_0.1.0_x64-setup.exe`](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/download/v0.1.0/YuAnBonsai_0.1.0_x64-setup.exe) (recommended) or [`YuAnBonsai_0.1.0_x64_en-US.msi`](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/download/v0.1.0/YuAnBonsai_0.1.0_x64_en-US.msi) |
| Linux x64 | [`YuAnBonsai_0.1.0_amd64.deb`](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/download/v0.1.0/YuAnBonsai_0.1.0_amd64.deb) or [`YuAnBonsai_0.1.0_amd64.AppImage`](https://github.com/chennnnnnnnsy/YuAnBonsai/releases/download/v0.1.0/YuAnBonsai_0.1.0_amd64.AppImage) |

> Bundles are **not code-signed or notarized**. On macOS, right-click → Open the first time (or run `xattr -dr com.apple.quarantine /Applications/YuAnBonsai.app`); on Windows, SmartScreen may ask you to confirm.

### Build from source

Requires Node ≥ 20, pnpm ≥ 9, Rust stable, and Git.

```bash
pnpm install
pnpm tauri dev      # dev mode with HMR
pnpm tauri build    # bundle for the current platform
```

Bundles land in `src-tauri/target/release/bundle/`. `pnpm build` only builds the frontend (`tsc --noEmit && vite build`).

Maintainers publish with `release-config/release.mjs` (reads `release-config/release.json`, checks versions, builds the macOS artifacts, optionally triggers CI and verifies assets); see the [development guide](docs/en/dev-guide.md#release).

### First launch

The app writes two files to the system config directory (on macOS `~/Library/Application Support/com.yuanbonsai.desktop/`):

- `projects.json` — recently opened projects, restored silently on startup;
- `settings.json` — split ratio, commit-detail height, and the "open directory" tool list.

Deleting them resets the app to defaults.

## Usage

### Five-minute tour

1. **Open a project** — top-bar "Project" → import a local repository (or create/clone one).
2. **Pick a worktree / branch** — the left sidebar lists the main worktree and additional ones; clicking switches to that worktree and opens its bound branch's Files tab.
3. **Work with changes** — click a row for the inline diff, the row-end button for side-by-side compare; group headers offer Stage All / Unstage All / Discard All.
4. **Commit** — type a message at the top and press Commit; the History tab refreshes with the new commit.
5. **Merge and resolve** — use "Branch actions" to merge or rebase; conflicts open the three-way dialog where you pick a side per block and press Continue.

### Layout

| Area | Contents |
| --- | --- |
| Top bar | Project menu, Fetch / Pull / Push, Manage branches, Manage worktrees, Settings |
| Left sidebar | Worktrees → Remote branches → Tags → Stashes; collapsible to an icon rail with flyouts |
| Right pane, first row | Branch name (main worktree opens a filterable popover), branch actions, open directory |
| Right pane, tabs | Files / History (local branches only) |

### Common tasks

| Task | Where |
| --- | --- |
| Create a worktree | `+` next to "Worktrees", or "New worktree" in the Manage worktrees dialog |
| Switch branch | Main worktree: click the branch name, filter, select; other worktrees are read-only |
| Create / delete / rename branch | Top bar → Manage branches (bulk delete asks again for unmerged branches) |
| Merge another branch | Select target branch → Branch actions → Merge → pick source (local or remote) |
| Sync | Fetch / Pull / Push in the top bar; the pull strategy (merge / rebase / ff-only) is a setting; detached-HEAD push requires creating a branch first |
| Stage changes | Unstaged group → row button, or Stage All on the group header |
| Stash | Stash in the commit bar; manage from the sidebar's Stashes group |
| Open in an editor | "Open directory" in the branch row (terminal / VSCode / Cursor / Zed, detected per platform) |
| Language / open-directory config | Settings at the bottom of the sidebar |

### Settings

- **Language** — Chinese / English, Antd locale follows.
- **Open directory** — add, edit, remove tools (name / kind: terminal, app, command / target / args), with restore-defaults; only detected tools appear in the menu.
- **Pull strategy** — merge (default) / rebase / ff-only; merge and rebase follow standard Git behaviour and stop in a conflict state when needed.
- **Split ratios** — the files/stash split and commit-detail height are remembered after dragging.

## FAQ

**macOS says the app cannot be verified.**
The bundle is not notarized. Right-click the app → Open, or run `xattr -dr com.apple.quarantine /Applications/YuAnBonsai.app`.

**`Error: Port 1420 is already in use`**
A previous `pnpm tauri dev` left Vite running. Find it with `lsof -nP -iTCP:1420 -sTCP:LISTEN`, stop it, and relaunch.

**Why can't a non-main worktree switch branches?**
A worktree is bound to one branch; switching should create a new worktree, otherwise the UI branch and the directory contents would disagree.

**Pull says the branches have diverged — what now?**
The default strategy is merge: it creates a merge commit, just like `git pull`. Switch to rebase or fast-forward-only in Settings if you prefer. With fast-forward-only, any local unpushed commit makes the pull fail — that is what fast-forward means.

**Why is Continue disabled?**
Every conflicted file must be saved and marked resolved first.

## Development & docs

Stack: Tauri 2 · Rust (git2 + system Git CLI) · React 18 · Antd 6 · Zustand · Vite.

```bash
pnpm tauri dev              # develop
pnpm build                  # type-check + frontend build
pnpm tauri build            # bundle
cd src-tauri && cargo test  # Rust tests against real temporary repositories
```

Architecture and per-feature logic live in `docs/`:

- English: [docs/en/README.md](docs/en/README.md)
- 中文：[docs/README.md](docs/README.md)

Covers architecture and the read/write split, IPC contract and error codes, data model, the commit-graph lane algorithm, workspace and diffs, merge/conflict handling, projects and worktrees, branches and tags, a development guide, and [the development history](docs/en/history.md).
