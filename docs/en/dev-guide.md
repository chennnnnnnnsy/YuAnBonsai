# Development Guide

## Environment

| Dependency | Version/Notes |
| --- | --- |
| Node | ≥ 20 (24.x for development) |
| pnpm | 12.x; `node_modules/.pnpm-store` is the project's store |
| Rust | stable (1.100 for development) |
| Xcode Command Line Tools | Required to build Tauri on macOS |
| Git | The system git (all write operations go through it) |

## Common commands

```bash
pnpm install                          # Install frontend dependencies
pnpm dev                              # Start Vite only (1420)
pnpm tauri dev                        # Start the desktop app (also starts Vite)
pnpm build                            # tsc --noEmit + vite build
pnpm tauri build                      # Package the installer

cd src-tauri
cargo test                            # 75 tests
cargo check --all-targets             # Quick type check
cargo fmt && cargo clippy --all-targets
```

- The Vite port is fixed at 1420 (`strictPort`). Confirm it is free before starting: `lsof -nP -iTCP:1420 -sTCP:LISTEN`.
- When killing leftover processes, find them by binary name; do not kill only the pnpm wrapper process: `ps -axo pid,command | grep target/debug/yuanbonsai`.
- Rust dependencies are written to `~/.cargo`. Running cargo in a sandbox/restricted environment hangs silently and reports `Operation not permitted (os error 1)`; use full permissions or configure a China mirror first (the sparse mirror in `~/.cargo/config.toml`).

## Manually packaging macOS builds (legacy script)

GitHub-hosted macOS runners are unavailable to this account (`macos-14` reports "configuration not supported" and `macos-13` stays queued), so macOS artifacts are released locally with a script:

```bash
release-config/release-macos.sh          # build x64 + arm64 and upload to the latest tag's release
release-config/release-macos.sh v0.2.0   # explicit tag
release-config/release-macos.sh --skip-upload   # build and verify only
release-config/release-macos.sh --targets x64   # Intel only
```

The script installs any missing Rust target, builds both DMGs, mounts each one to verify architecture / bundle identifier / ad-hoc signature, then runs `gh release upload --clobber`. It requires `gh auth login` and an existing release for the tag (created by the CI Linux/Windows jobs, or manually with `gh release create`).

Prefer [`release-config/release.mjs`](#release) for new releases: it reads a config file, checks the three version numbers and verifies that every declared asset exists. This shell script remains as a shortcut when only the macOS artifacts need rebuilding.

## Testing strategy

- All Git-related tests use `src-tauri/src/git/testkit.rs`: `Sandbox` creates a system temp directory and recursively deletes it on `Drop`; `init_repo()` configures `user.name/email` and initializes `main`.
- Tests run the real `git`, with no mocks: the behavior of worktree, merge, rebase, and stash must be verified by real git.
- Network-related tests only verify error mapping; they send no real requests.
- Each new command should get at least one happy path + one error path test.
- The frontend currently has no unit tests; key interactions rely on `pnpm build` type checking + real-device screenshot verification.

## Debugging IPC

1. When the frontend errors, look at the result of `normalizeError()`: `code` drives the branching logic, and `detail` is usually git stderr.
2. An unregistered command reports `command not found` in the browser console — check `generate_handler!` in `main.rs`.
3. To see Rust-side logs: use `eprintln!` in the command; the output goes to the `pnpm tauri dev` terminal.
4. Mismatched parameter names report `invalid args`: JS uses camelCase, while Rust parameters use snake_case.

## Real-device verification (macOS)

- Window id: `swift /tmp/winid.swift` (bring your own script; it walks `CGWindowListCopyWindowInfo`), then `screencapture -l <id> -x out.png` to capture the app window.
- When the screen is locked, `screencapture` only captures the login screen; run `caffeinate -u -t 3` first.
- Full-screen capture uses `screencapture -x`; on retina it is 2x pixels.
- Put test repositories outside the repository (e.g. `~/codes/test_demo`) to avoid polluting the project.

## Common pitfalls

| Symptom | Cause | Fix |
| --- | --- | --- |
| `cargo` hangs silently | The sandbox cannot write `~/.cargo` | Run with full permissions, or configure a mirror |
| `Port 1420 is already in use` | The previous Vite instance did not exit | Find the pid by port and kill it |
| UI unresponsive after `--continue` | git spawned an editor | `cli.rs` already injects `GIT_EDITOR=true`; do not override it elsewhere |
| The error only shows `git commit --file -` | The failure message is on **stdout**, not stderr | On failure `cli.rs` merges stdout+stderr and takes the first line |
| Conflict labels say "ours/theirs" but are reversed | rebase's ours/theirs semantics are inverted | The backend returns role keys, and the frontend's `sideLabel()` translates them |
| The overlay covers the entire window | The parent container lacks `position: relative` | `.commit-graph` must be a positioning context |
| An old `settings.json` cannot read the ratio | A new field has no serde default | New fields must carry `#[serde(default = ...)]` |
| A ghost worktree cannot be deleted | Its directory was deleted by hand | `remove` runs `git worktree prune` first |
| Path comparison fails | `/var` and `/private/var` are the same directory | Compare after canonicalize; do not use string prefix checks |
| Chinese copy is missing a translation | Only `zh` was added, not `en` | Add to both in `messages.ts` |

## Known limitations / TODO

- Commit history pagination replays lane state from HEAD on every request, so paging far into a very large repository gets slow; the cap is 1000 entries.
- Diffs over 4000 lines are truncated, with no "expand all" entry point.
- Merge commit messages use the git default (`Merge branch 'x'`); there is no custom template.
- Binary conflicts can only choose a side for the whole file; there is no byte-level merge.
- The frontend does no code splitting; the bundle is about 950 kB (about 303 kB gzipped).
- "Open directory" is implemented per platform: macOS uses `open -Ra` plus `Terminal.app`; Windows uses `where` plus the common `%LOCALAPPDATA%` / `%ProgramFiles%` locations, with `wt` as the default terminal; Linux uses `which` plus `/usr/bin` and `/snap/bin`, with `gnome-terminal` as the default terminal. Tools that cannot be detected are hidden from the menu.
- Not implemented: interactive rebase (squash/reword), UI for cherry-pick/revert (the backend can detect the state), credential management for multiple remotes, and submodules.

## Release

Everything release-related (script, template, notes) lives in `release-config/` (see its `README.md`). The main script is `release-config/release.mjs`, which reads `release-config/release.json` (`release-config/release.local.json` is git-ignored).

Configuration:

| Field | Meaning |
| --- | --- |
| `tag` | e.g. `v0.2.0`; must match the versions in `package.json`, `tauri.conf.json` and `Cargo.toml` |
| `name` | Release title |
| `draft` / `prerelease` | Draft / prerelease flags |
| `notes.zh` / `notes.en` | Markdown paths, recommended under `release-config/notes/zh-CN/<tag>.zh.md` and `release-config/notes/en-US/<tag>.en.md`; the script joins them as Chinese → `---` → English |
| `build.<platform>` | `mode: local` builds locally with `pnpm tauri build`; `mode: ci` is produced by GitHub Actions |
| `assets.<platform>` | File names that must exist on the release (relative paths for local builds, bare names for CI outputs) |

Commands:

```bash
node release-config/release.mjs --dry-run          # validate config, versions, notes, artifacts only
node release-config/release.mjs --skip-build       # reuse artifacts, only update the release and upload
node release-config/release.mjs --local-only       # only platforms with mode=local (macOS)
node release-config/release.mjs --ci               # also trigger release.yml and wait for all platforms
pnpm release                                # same as node release-config/release.mjs
```

If the versions do not match, run `node release-config/release.mjs --sync-version` first; it writes the configured version into `package.json`, `tauri.conf.json` and `Cargo.toml`. Commit the result, then release.

Flow: preflight (clean tree, `gh` auth, version match, non-empty notes) → local builds with artifact checks → optional CI run → create/update release → upload local artifacts → verify every declared asset exists remotely (non-zero exit on any missing asset).

Note: macOS jobs are unavailable on GitHub-hosted runners in this repository (`macos-14` reports `configuration not supported`, `macos-13` never gets a runner), so macOS artifacts are produced locally with `--local-only` while Windows/Linux come from CI. `release-config/release-macos.sh` is the earlier macOS-only script and is kept for reference.

## Commit and documentation conventions

- Commit messages use the `feat:` / `fix:` / `docs:` / `test:` / `chore:` prefixes.
- When changing behavior, update the following in sync:
  - commands/parameters/error codes → `docs/ipc-contract.md`
  - data structures → `docs/data-model.md`
  - user-visible flows → the corresponding `docs/features/*.md`
  - test counts, capability table → the root `README.md`
- The last verification date goes at the end of each document or in the README.

## Command execution threads

Every `#[tauri::command]` is annotated with `(async)` so Tauri runs it on the blocking thread pool. Git CLI calls (fetch/pull/push, worktree, merge, …) block synchronously; leaving them on the main thread prevents the window from repainting until the command returns — which shows up as "the loading spinner only appears after a while". Keep `#[tauri::command(async)]` on new commands.
