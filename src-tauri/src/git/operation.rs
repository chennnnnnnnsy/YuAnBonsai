//! 合并 / 变基的「进行中状态」读取。
//!
//! 这些状态只存在于工作区的 gitdir 里（`MERGE_HEAD`、`rebase-merge/` 等），
//! 而链接工作区的 gitdir 位于仓库的 `.git/worktrees/<name>/` 下。因此不能拼
//! `<工作区>/.git/MERGE_HEAD`，必须让 Git 自己回答路径（`rev-parse --git-path`），
//! 否则在主工作区能跑、进了 worktree 就永远判定成「没有进行中的操作」。

use std::fs;
use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};
use crate::git::{cli, repo};
use crate::models::OperationState;

/// 一次 Git 命令的 gitdir 路径解析。
fn git_path(cwd: &Path, name: &str) -> AppResult<PathBuf> {
    let output = cli::run(cwd, &["rev-parse", "--git-path", name])?;
    let raw = output.trim();
    if raw.is_empty() {
        return Err(AppError::new(
            "GIT_CLI_FAILED",
            format!("无法解析 Git 路径：{name}"),
        ));
    }
    let path = Path::new(raw);
    Ok(if path.is_absolute() {
        path.to_path_buf()
    } else {
        cwd.join(path)
    })
}

fn exists(cwd: &Path, name: &str) -> bool {
    git_path(cwd, name).map(|path| path.exists()).unwrap_or(false)
}

fn read_trimmed(cwd: &Path, name: &str) -> Option<String> {
    let path = git_path(cwd, name).ok()?;
    let content = fs::read_to_string(path).ok()?;
    let trimmed = content.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn short(hash: &str) -> String {
    hash.chars().take(7).collect()
}

/// index 里的冲突条目（stage 1/2/3）即「尚未解决的文件」。
pub fn conflicted_paths(worktree_path: &str) -> AppResult<Vec<String>> {
    let repository = repo::open_repository(worktree_path)?;
    let mut index = repository.index()?;
    index.read(true)?;

    let mut paths: Vec<String> = Vec::new();
    if let Ok(conflicts) = index.conflicts() {
        for conflict in conflicts.flatten() {
            let entry = conflict
                .our
                .or(conflict.their)
                .or(conflict.ancestor);
            if let Some(entry) = entry {
                let path = String::from_utf8_lossy(&entry.path).into_owned();
                if !paths.iter().any(|existing| existing == &path) {
                    paths.push(path);
                }
            }
        }
    }
    paths.sort();
    Ok(paths)
}

/// 读取当前工作区的操作状态；没有进行中的操作时 `kind = "none"`。
pub fn state(worktree_path: &str) -> AppResult<OperationState> {
    let cwd = Path::new(worktree_path);
    if !cwd.is_dir() {
        return Err(AppError::path_not_found(worktree_path));
    }
    // 先确认它确实是一个工作区
    let _ = repo::open_repository(worktree_path)?;

    let kind = if exists(cwd, "MERGE_HEAD") {
        "merge"
    } else if exists(cwd, "rebase-merge") || exists(cwd, "rebase-apply") {
        "rebase"
    } else if exists(cwd, "CHERRY_PICK_HEAD") {
        "cherry-pick"
    } else if exists(cwd, "REVERT_HEAD") {
        "revert"
    } else {
        "none"
    };

    let branch = cli::run(cwd, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty() && value != "HEAD");

    if kind == "none" {
        return Ok(OperationState {
            kind: "none".into(),
            in_progress: false,
            branch,
            upstream: None,
            conflicted: Vec::new(),
            can_continue: false,
            can_abort: false,
            can_skip: false,
            progress: None,
            message: None,
        });
    }

    let conflicted = conflicted_paths(worktree_path)?;
    let (upstream, progress, message) = match kind {
        "merge" => (
            // MERGE_HEAD 是提交哈希；能反查到本地分支名时优先显示分支名，读起来更像人话。
            read_trimmed(cwd, "MERGE_HEAD").map(|head| {
                crate::git::cli::run(
                    std::path::Path::new(worktree_path),
                    &[
                        "for-each-ref",
                        "--points-at",
                        &head,
                        "--format=%(refname:short)",
                        "refs/heads",
                    ],
                )
                .ok()
                .and_then(|out| {
                    out.lines()
                        .map(str::trim)
                        .find(|line| !line.is_empty())
                        .map(str::to_string)
                })
                .unwrap_or_else(|| short(&head))
            }),
            None,
            read_trimmed(cwd, "MERGE_MSG").and_then(|text| {
                text.lines()
                    .map(str::trim)
                    .find(|line| !line.is_empty() && !line.starts_with('#'))
                    .map(str::to_string)
            }),
        ),
        "rebase" => {
            let is_merge_backend = exists(cwd, "rebase-merge");
            let onto = if is_merge_backend {
                read_trimmed(cwd, "rebase-merge/onto")
            } else {
                read_trimmed(cwd, "rebase-apply/onto")
            };
            let (current, total) = if is_merge_backend {
                (
                    read_trimmed(cwd, "rebase-merge/msgnum"),
                    read_trimmed(cwd, "rebase-merge/end"),
                )
            } else {
                (
                    read_trimmed(cwd, "rebase-apply/next"),
                    read_trimmed(cwd, "rebase-apply/last"),
                )
            };
            let progress = match (current, total) {
                (Some(current), Some(total)) => Some(format!("{current}/{total}")),
                _ => None,
            };
            let message = if is_merge_backend {
                read_trimmed(cwd, "rebase-merge/message")
                    .and_then(|text| text.lines().next().map(str::to_string))
            } else {
                None
            };
            (onto.map(|hash| short(&hash)), progress, message)
        }
        _ => (None, None, None),
    };

    Ok(OperationState {
        kind: kind.to_string(),
        in_progress: true,
        branch,
        upstream,
        can_continue: conflicted.is_empty(),
        can_abort: true,
        can_skip: kind == "rebase",
        conflicted,
        progress,
        message,
    })
}

/// 三栏合并里两列的人话标签。
///
/// rebase 的 ours/theirs 与 merge 相反：merge 时 ours 是当前分支、theirs 是被合入的分支；
/// rebase 时 ours 是底板（upstream）、theirs 是正在重放的提交。标签必须由这里统一给出，
/// 前端不要自己猜，否则「保留我的」会在 rebase 下悄悄丢掉用户的改动。
pub fn conflict_labels(kind: &str) -> (String, String) {
    // 返回语言无关的角色键，由前端按 i18n 渲染：
    // current=当前分支、incoming=被合入的分支、upstream=上游、replay=待重放的提交。
    match kind {
        "rebase" => ("upstream".to_string(), "replay".to_string()),
        _ => ("current".to_string(), "incoming".to_string()),
    }
}
