# Development history

This file records how BonsaiYuAn grew from Phase 1 to 0.1.0 — what landed when, and why some decisions were made. For current capabilities and usage, see the root [README](../../README.en.md).

## Phase overview

| Phase | Theme | Highlights |
| --- | --- | --- |
| 1 | Skeleton and IPC | App shell, Serene theme, project/worktree loading, error surfacing |
| 2 | Commit graph | Rust lane assignment, colored graph, `@tanstack/react-virtual` scrolling, commit details |
| 3 | Worktree lifecycle | Create (existing / new branch / detached), dirty worktree guard, force delete |
| 4 | Workspace and network | File list and diffs, stage / commit / stash, fetch / pull (`--ff-only`) / push |
| 5 | Merge and rebase | Operation state, `--no-ff` merge, rebase, three-way conflict dialog, continue / skip / abort |
| 6 | Project model | Project/worktree separation, modal file status, branch and tag management, i18n, Antd 6 compact theme |
| 7 | Interaction rebuild | Four sidebar groups with collapse, split previews, branch manager, overlay commit details, open directory |
| 0.1.0 | First release | Cross-platform bundles (macOS / Windows / Linux), cross-platform open-directory, finalized README and docs |

## Phase 6: project model

| Capability | Notes |
| --- | --- |
| Project / worktree separation | Two top-bar menus: projects (import, create, clone, recent list, remove with optional disk deletion) and worktrees (switch, create, manage) |
| Persistence | `app_config_dir()/projects.json`, atomic writes, ordered by last opened, restored silently at startup |
| Files tab rebuild | Conflict / staged / unstaged groups with Unstage All, Stage All, Discard All on the group headers |
| Modal views | Side-by-side diff dialog for ordinary files; three-way merge dialog for conflicts |
| Inline commit bar | Message, Commit and Stash moved into the Files tab; continue / skip / abort on the right |
| Branch operations | Create, rename, delete (confirm again when unmerged); check out remote branches as local |
| Merge source | Always merges into the selected branch with a selectable local/remote source and `--no-ff` |
| Detached HEAD | Suggested path `{project}-{7 random}`; pull needs a remote branch, push must create a branch first |
| Worktree constraint | Non-main worktrees cannot switch branches (UI disabled + backend `WORKTREE_CANNOT_SWITCH`) |
| i18n and theme | Chinese/English strings with Antd locale switching; Antd 6.7.2 with the compact Serene theme |

## Phase 7: interaction rebuild

| Capability | Notes |
| --- | --- |
| Sidebar groups | Worktrees → Remote branches → Tags → Stashes; main worktree first, others by creation time |
| Collapse | 56px icon rail with hover flyouts; state remembered locally |
| Top bar | No worktree menu; `Fetch → Pull → Push → Manage branches → Manage worktrees` |
| Branch manager | Bulk delete, inline rename/delete, create; the main worktree's current branch cannot be deleted, and deleting a bound branch removes its worktree |
| Branch row | Branch name on the left (main worktree opens a filterable popover), Files/History tabs on the right |
| Branch actions | Merge, rebase, rename, delete in one menu; merge and rebase open dialogs |
| Split view | 40/60 draggable split persisted in `settings.json`; row click shows inline diff, row button opens side-by-side |
| History | Top-aligned scrollable graph; commit details in an overlay confined to the list area, default 70%, draggable, height persisted |
| Branch names | Validated with the `git check-ref-format --branch` rules on both sides |
| Open directory | Menu of detected terminals/editors per platform; hidden when nothing is installed; editable in Settings |

## 0.1.0: first release

- Platforms: macOS (Intel / Apple Silicon), Windows x64, Linux x64 (deb / AppImage).
- Open-directory detection and launch for all three platforms: macOS `open -Ra` + `Terminal.app`, Windows `where` + common install paths (`wt` default), Linux `which` + `/usr/bin`, `/snap/bin` (`gnome-terminal` default).
- Remote-branch view trimmed: no "checkout as local" subtitle and no open-directory menu; the checkout button is disabled with a tooltip when a same-name local branch exists.
- Releases: pushing a `v*` tag triggers a four-platform GitHub Actions build and attaches the bundles to the release.

## Screenshots

| | |
| --- | --- |
| ![Files split](../screenshots/phase7-workspace-split.jpg) | ![History overlay](../screenshots/phase7-detail-overlay.jpg) |
| ![Merge dialog](../screenshots/phase7-merge-modal.jpg) | ![Branch manager](../screenshots/phase7-branch-manager.jpg) |
| ![Remote history](../screenshots/phase7-remote-history.jpg) | ![Branch picker](../screenshots/phase7b-branch-picker.jpg) |
