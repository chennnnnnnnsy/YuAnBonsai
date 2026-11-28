//! Merge / Rebase：写操作一律走系统 Git CLI（技术方案 2「读写分离」）。
//!
//! 这里的关键不是「调一次 git merge」，而是把半完成状态管理好：
//! - 动手前确认没有进行中的操作、工作区是干净的（否则用户会得到一个半合并现场）；
//! - 失败后先看状态：有冲突就返回 `conflicts` 让界面进三栏合并，没有冲突才报错；
//! - continue / abort / skip 按操作类型分派，且都注入 `GIT_EDITOR=true`（见 cli.rs）。

use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::git::{cli, operation};
use crate::models::SyncOutcome;

/// 命令失败但状态机已经进入冲突态时，统一返回这个结果而不是错误。
fn outcome(worktree_path: &str) -> AppResult<SyncOutcome> {
    let state = operation::state(worktree_path)?;
    let status = if state.in_progress && !state.conflicted.is_empty() {
        "conflicts"
    } else {
        "clean"
    };
    Ok(SyncOutcome {
        status: status.to_string(),
        state,
    })
}

fn validate_ref(reference: &str) -> AppResult<()> {
    let trimmed = reference.trim();
    if trimmed.is_empty() {
        return Err(AppError::new("INVALID_REF", "请选择要操作的分支"));
    }
    if trimmed.starts_with('-') {
        return Err(AppError::new(
            "INVALID_REF",
            "分支名不能以 - 开头（避免被当成 Git 参数）",
        ));
    }
    Ok(())
}

/// 合并 / 变基前的安全检查。
fn ensure_ready(worktree_path: &str) -> AppResult<()> {
    let cwd = Path::new(worktree_path);
    if !cwd.is_dir() {
        return Err(AppError::path_not_found(worktree_path));
    }

    let state = operation::state(worktree_path)?;
    if state.in_progress {
        return Err(AppError::new(
            "OPERATION_IN_PROGRESS",
            format!("已有进行中的{}，请先继续或中止", label(&state.kind)),
        )
        .with_detail(format!(
            "{} 个冲突文件待处理",
            state.conflicted.len()
        )));
    }

    // 未跟踪文件不算脏：Git 自己会在「会被覆盖」时拒绝
    let status = cli::run(cwd, &["status", "--porcelain", "--untracked-files=no"])?;
    let dirty: Vec<&str> = status.lines().filter(|line| !line.trim().is_empty()).collect();
    if !dirty.is_empty() {
        let preview: Vec<&str> = dirty.iter().take(20).copied().collect();
        let suffix = if dirty.len() > preview.len() {
            format!("\n… 共 {} 处改动", dirty.len())
        } else {
            String::new()
        };
        return Err(AppError::new(
            "DIRTY_WORKTREE",
            "工作区有未提交的改动，合并或变基前请先提交或贮藏",
        )
        .with_detail(format!("{}{}", preview.join("\n"), suffix)));
    }
    Ok(())
}

fn label(kind: &str) -> &'static str {
    match kind {
        "merge" => "合并",
        "rebase" => "变基",
        "cherry-pick" => "拣选",
        "revert" => "回退",
        _ => "操作",
    }
}

/// 把 Git 的英文输出归类成界面能用的错误码。
fn map_error(error: AppError, action: &str) -> AppError {
    let text = format!(
        "{}\n{}",
        error.message,
        error.detail.clone().unwrap_or_default()
    )
    .to_lowercase();

    if text.contains("not something we can merge")
        || text.contains("unknown revision")
        || text.contains("invalid reference")
        || text.contains("bad revision")
        || text.contains("not a valid ref")
    {
        return AppError::new("INVALID_REF", "找不到要操作的分支或提交")
            .with_detail(error.detail.unwrap_or(error.message));
    }
    if text.contains("would be overwritten")
        || text.contains("please commit your changes or stash")
        || text.contains("cannot rebase: you have unstaged changes")
        || text.contains("cannot merge")
    {
        return AppError::new(
            "LOCAL_CHANGES_OVERWRITTEN",
            "本地改动会被覆盖，请先提交或贮藏",
        )
        .with_detail(error.detail.unwrap_or(error.message));
    }
    if text.contains("you have not concluded your merge")
        || text.contains("a merge is in progress")
        || text.contains("rebase in progress")
        || text.contains("already in progress")
    {
        return AppError::new("OPERATION_IN_PROGRESS", "已有进行中的操作")
            .with_detail(error.detail.unwrap_or(error.message));
    }
    if text.contains("no rebase in progress") || text.contains("there is no merge in progress") {
        return AppError::new("NO_OPERATION", "当前没有进行中的操作")
            .with_detail(error.detail.unwrap_or(error.message));
    }
    if text.contains("conflict") || text.contains("could not apply") {
        return AppError::new(
            "SYNC_CONFLICT",
            format!("{action}遇到冲突，请在冲突文件里逐块解决"),
        )
        .with_detail(error.detail.unwrap_or(error.message));
    }
    error
}

fn run_and_report(
    worktree_path: &str,
    args: &[&str],
    action: &str,
) -> AppResult<SyncOutcome> {
    let cwd = Path::new(worktree_path);
    match cli::run(cwd, args) {
        Ok(_) => outcome(worktree_path),
        Err(error) => {
            let state = operation::state(worktree_path)?;
            if state.in_progress && !state.conflicted.is_empty() {
                return Ok(SyncOutcome {
                    status: "conflicts".into(),
                    state,
                });
            }
            Err(map_error(error, action))
        }
    }
}

/// `git merge --no-ff --no-edit <branch>`。
pub fn merge(worktree_path: &str, branch: &str, no_ff: bool) -> AppResult<SyncOutcome> {
    validate_ref(branch)?;
    ensure_ready(worktree_path)?;
    let ff = if no_ff { "--no-ff" } else { "--ff" };
    let args = ["merge", ff, "--no-edit", branch.trim()];
    run_and_report(worktree_path, &args, "合并")
}

/// `git rebase <upstream>`。
pub fn rebase(worktree_path: &str, upstream: &str) -> AppResult<SyncOutcome> {
    validate_ref(upstream)?;
    ensure_ready(worktree_path)?;
    let args = ["rebase", upstream.trim()];
    run_and_report(worktree_path, &args, "变基")
}

fn require_operation(
    worktree_path: &str,
    allow: &[&str],
) -> AppResult<crate::models::OperationState> {
    let state = operation::state(worktree_path)?;
    if !state.in_progress {
        return Err(AppError::new("NO_OPERATION", "当前没有进行中的操作"));
    }
    if !allow.contains(&state.kind.as_str()) {
        return Err(AppError::new(
            "UNSUPPORTED_OPERATION",
            format!("暂不支持对{}执行该操作", label(&state.kind)),
        ));
    }
    Ok(state)
}

/// 继续（冲突全部解决后才会真正提交）。
pub fn continue_operation(worktree_path: &str) -> AppResult<SyncOutcome> {
    let state = require_operation(worktree_path, &["merge", "rebase"])?;
    if !state.conflicted.is_empty() {
        let preview: Vec<&str> = state
            .conflicted
            .iter()
            .take(20)
            .map(String::as_str)
            .collect();
        return Err(AppError::new(
            "UNRESOLVED_CONFLICTS",
            format!("还有 {} 个文件未解决", state.conflicted.len()),
        )
        .with_detail(preview.join("\n")));
    }

    let args: &[&str] = match state.kind.as_str() {
        "merge" => &["merge", "--continue"],
        "rebase" => &["rebase", "--continue"],
        _ => &["merge", "--continue"],
    };
    run_and_report(worktree_path, args, label(&state.kind))
}

/// 中止：会丢弃已做的冲突解决，界面必须先做一次红色确认。
pub fn abort_operation(worktree_path: &str) -> AppResult<SyncOutcome> {
    let state = require_operation(worktree_path, &["merge", "rebase"])?;
    let args: &[&str] = match state.kind.as_str() {
        "merge" => &["merge", "--abort"],
        "rebase" => &["rebase", "--abort"],
        _ => &["merge", "--abort"],
    };
    run_and_report(worktree_path, args, "中止")
}

/// 跳过当前提交（只对 rebase 有意义）。
pub fn skip_operation(worktree_path: &str) -> AppResult<SyncOutcome> {
    let state = require_operation(worktree_path, &["rebase"])?;
    let _ = state;
    run_and_report(worktree_path, &["rebase", "--skip"], "跳过")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::merge;
    use crate::git::testkit::{commit_all, git, head_count, status_porcelain, write, Sandbox};
    use std::path::{Path, PathBuf};

    fn path_of(repo: &Path) -> String {
        repo.to_str().unwrap().to_string()
    }

    /// main 上前进一步，feature 分支也前进一步（不冲突），用于验证 --no-ff。
    fn repo_with_side_branch(sandbox: &Sandbox) -> PathBuf {
        let repo = sandbox.repo_with_commit("a.txt", "1\n");
        git(&repo, &["checkout", "-q", "-b", "feature"]);
        write(&repo, "b.txt", "feature\n");
        commit_all(&repo, "feature work");
        git(&repo, &["checkout", "-q", "main"]);
        write(&repo, "c.txt", "main\n");
        commit_all(&repo, "main work");
        repo
    }

    /// 同一行被两边改成不同内容，制造真冲突。
    fn repo_with_conflict(sandbox: &Sandbox) -> PathBuf {
        let repo = sandbox.repo_with_commit("a.txt", "line1\nline2\nline3\n");
        git(&repo, &["checkout", "-q", "-b", "feature"]);
        write(&repo, "a.txt", "line1\nfeature\nline3\n");
        commit_all(&repo, "feature edit");
        git(&repo, &["checkout", "-q", "main"]);
        write(&repo, "a.txt", "line1\nmain\nline3\n");
        commit_all(&repo, "main edit");
        repo
    }

    #[test]
    fn merge_no_ff_always_creates_merge_commit() {
        let sandbox = Sandbox::new("sync-merge");
        let repo = repo_with_side_branch(&sandbox);
        let outcome = merge(&path_of(&repo), "feature", true).unwrap();

        assert_eq!(outcome.status, "clean");
        assert_eq!(outcome.state.kind, "none");
        assert_eq!(head_count(&repo), 4);
        let parents = git(&repo, &["rev-list", "--parents", "-1", "HEAD"]);
        assert_eq!(parents.split_whitespace().count(), 3, "合并提交应有 2 个父提交");
    }

    #[test]
    fn merge_conflict_returns_conflicts_state() {
        let sandbox = Sandbox::new("sync-merge-conflict");
        let repo = repo_with_conflict(&sandbox);
        let outcome = merge(&path_of(&repo), "feature", true).unwrap();

        assert_eq!(outcome.status, "conflicts");
        assert_eq!(outcome.state.kind, "merge");
        assert_eq!(outcome.state.conflicted, vec!["a.txt".to_string()]);
        assert!(!outcome.state.can_continue);

        let state = operation::state(&path_of(&repo)).unwrap();
        assert!(state.in_progress);
        assert!(state.can_abort);
    }

    #[test]
    fn conflict_file_aligns_three_way_and_marks_conflict() {
        let sandbox = Sandbox::new("sync-three-way");
        let repo = repo_with_conflict(&sandbox);
        merge(&path_of(&repo), "feature", true).unwrap();

        let file = merge::conflict_file(&path_of(&repo), "a.txt").unwrap();
        assert!(!file.is_binary);
        assert_eq!(file.ours_total, 3);
        assert_eq!(file.theirs_total, 3);
        assert!(file.chunks.iter().any(|chunk| chunk.kind == "conflict"));
        assert!(file.chunks.iter().any(|chunk| chunk.kind == "same"));

        let conflict = file
            .chunks
            .iter()
            .find(|chunk| chunk.kind == "conflict")
            .unwrap();
        assert_eq!(conflict.ours_lines, vec!["main".to_string()]);
        assert_eq!(conflict.theirs_lines, vec!["feature".to_string()]);
    }

    #[test]
    fn resolve_then_continue_finishes_merge() {
        let sandbox = Sandbox::new("sync-continue");
        let repo = repo_with_conflict(&sandbox);
        merge(&path_of(&repo), "feature", true).unwrap();

        merge::save_resolution(&path_of(&repo), "a.txt", "line1\nresolved\nline3\n").unwrap();
        let state = operation::state(&path_of(&repo)).unwrap();
        assert!(state.conflicted.is_empty());
        assert!(state.can_continue);

        let outcome = continue_operation(&path_of(&repo)).unwrap();
        assert_eq!(outcome.status, "clean");
        assert_eq!(outcome.state.kind, "none");
        assert_eq!(head_count(&repo), 4);
        assert_eq!(
            std::fs::read_to_string(repo.join("a.txt")).unwrap(),
            "line1\nresolved\nline3\n"
        );
        assert!(status_porcelain(&repo).trim().is_empty());
    }

    #[test]
    fn abort_restores_pre_merge_state() {
        let sandbox = Sandbox::new("sync-abort");
        let repo = repo_with_conflict(&sandbox);
        merge(&path_of(&repo), "feature", true).unwrap();

        let outcome = abort_operation(&path_of(&repo)).unwrap();
        assert_eq!(outcome.state.kind, "none");
        // main 上只有「初始提交 + main 的改动」两个提交；feature 的提交不在 HEAD 上
        assert_eq!(head_count(&repo), 2);
        assert_eq!(
            std::fs::read_to_string(repo.join("a.txt")).unwrap(),
            "line1\nmain\nline3\n"
        );
        assert!(status_porcelain(&repo).trim().is_empty());
    }

    #[test]
    fn continue_with_unresolved_conflicts_is_refused() {
        let sandbox = Sandbox::new("sync-unresolved");
        let repo = repo_with_conflict(&sandbox);
        merge(&path_of(&repo), "feature", true).unwrap();

        let error = continue_operation(&path_of(&repo)).unwrap_err();
        assert_eq!(error.code, "UNRESOLVED_CONFLICTS");
        assert!(error.detail.unwrap().contains("a.txt"));
    }

    #[test]
    fn dirty_worktree_blocks_merge() {
        let sandbox = Sandbox::new("sync-dirty");
        let repo = repo_with_side_branch(&sandbox);
        write(&repo, "a.txt", "dirty\n");

        let error = merge(&path_of(&repo), "feature", true).unwrap_err();
        assert_eq!(error.code, "DIRTY_WORKTREE");
    }

    #[test]
    fn merge_while_conflicted_is_refused() {
        let sandbox = Sandbox::new("sync-in-progress");
        let repo = repo_with_conflict(&sandbox);
        merge(&path_of(&repo), "feature", true).unwrap();

        let error = merge(&path_of(&repo), "feature", true).unwrap_err();
        assert_eq!(error.code, "OPERATION_IN_PROGRESS");
    }

    #[test]
    fn unknown_branch_is_invalid_ref() {
        let sandbox = Sandbox::new("sync-invalid-ref");
        let repo = repo_with_side_branch(&sandbox);

        let error = merge(&path_of(&repo), "no-such-branch", true).unwrap_err();
        assert_eq!(error.code, "INVALID_REF");
    }

    #[test]
    fn rebase_conflict_exposes_inverted_labels() {
        let sandbox = Sandbox::new("sync-rebase");
        let repo = sandbox.repo_with_commit("a.txt", "line1\nline2\n");
        git(&repo, &["checkout", "-q", "-b", "feature"]);
        write(&repo, "a.txt", "line1\nfeature\n");
        commit_all(&repo, "feature edit");
        git(&repo, &["checkout", "-q", "main"]);
        write(&repo, "a.txt", "line1\nmain\n");
        commit_all(&repo, "main edit");
        git(&repo, &["checkout", "-q", "feature"]);

        let outcome = rebase(&path_of(&repo), "main").unwrap();
        assert_eq!(outcome.status, "conflicts");
        assert_eq!(outcome.state.kind, "rebase");
        assert!(outcome.state.can_skip);

        let file = merge::conflict_file(&path_of(&repo), "a.txt").unwrap();
        assert!(file.ours_label.contains("上游"));
        assert!(file.theirs_label.contains("待重放"));
    }

    #[test]
    fn rebase_skip_drops_the_conflicting_commit() {
        let sandbox = Sandbox::new("sync-rebase-skip");
        let repo = sandbox.repo_with_commit("a.txt", "line1\n");
        git(&repo, &["checkout", "-q", "-b", "feature"]);
        write(&repo, "a.txt", "feature\n");
        commit_all(&repo, "feature edit");
        write(&repo, "b.txt", "later\n");
        commit_all(&repo, "feature later");
        git(&repo, &["checkout", "-q", "main"]);
        write(&repo, "a.txt", "main\n");
        commit_all(&repo, "main edit");
        git(&repo, &["checkout", "-q", "feature"]);

        let outcome = rebase(&path_of(&repo), "main").unwrap();
        assert_eq!(outcome.status, "conflicts");

        let outcome = skip_operation(&path_of(&repo)).unwrap();
        assert_eq!(outcome.status, "clean");
        assert_eq!(outcome.state.kind, "none");
        assert_eq!(head_count(&repo), 3, "跳过一个提交后只剩 main + 后一个提交");
        assert_eq!(
            std::fs::read_to_string(repo.join("a.txt")).unwrap(),
            "main\n"
        );
        assert!(repo.join("b.txt").exists());
    }
}
