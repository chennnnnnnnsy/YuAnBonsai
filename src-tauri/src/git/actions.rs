use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::git::cli;

/// 暂存单个文件（CLI：`git add -- <path>`）。
pub fn stage_file(worktree_path: &str, file_path: &str) -> AppResult<()> {
    ensure_file_path(file_path)?;
    cli::run(Path::new(worktree_path), &["add", "--", file_path])?;
    Ok(())
}

/// 取消暂存单个文件（CLI：`git restore --staged -- <path>`）。
///
/// 空仓库（unborn HEAD）没有可 restore 的 HEAD，`git restore` 会报 "could not resolve HEAD"，
/// 此时退回 `git rm --cached`——两者语义一致：只把文件从索引里摘出来，不碰工作区。
pub fn unstage_file(worktree_path: &str, file_path: &str) -> AppResult<()> {
    ensure_file_path(file_path)?;
    let cwd = Path::new(worktree_path);
    match cli::run(cwd, &["restore", "--staged", "--", file_path]) {
        Ok(_) => Ok(()),
        Err(error) if error.message.contains("HEAD") => {
            cli::run(cwd, &["rm", "--cached", "-r", "--quiet", "--", file_path])?;
            Ok(())
        }
        Err(error) => Err(error),
    }
}

/// 暂存全部改动（CLI：`git add -A -- .`）。
pub fn stage_all(worktree_path: &str) -> AppResult<()> {
    cli::run(Path::new(worktree_path), &["add", "-A", "--", "."])?;
    Ok(())
}

/// 提交已暂存的改动（CLI：`git commit --file -`，提交信息走 stdin）。
pub fn commit(worktree_path: &str, message: &str) -> AppResult<()> {
    let message = message.trim();
    if message.is_empty() {
        return Err(AppError::new("COMMIT_MESSAGE_EMPTY", "提交信息不能为空"));
    }

    let mut payload = String::with_capacity(message.len() + 1);
    payload.push_str(message);
    payload.push('\n');

    match cli::run_with_stdin(Path::new(worktree_path), &["commit", "--file", "-"], &payload) {
        Ok(_) => Ok(()),
        Err(error)
            if has_hint(&error, "nothing to commit")
                || has_hint(&error, "no changes added to commit") =>
        {
            Err(
                AppError::new("NOTHING_TO_COMMIT", "暂存区没有改动，没有可提交的内容")
                    .with_detail(error.detail.unwrap_or(error.message)),
            )
        }
        Err(error) => Err(error),
    }
}

/// 新建贮藏（CLI：`git stash push --include-untracked`）。
pub fn stash_save(worktree_path: &str, message: Option<&str>) -> AppResult<()> {
    let cwd = Path::new(worktree_path);
    let message = message.map(str::trim).filter(|value| !value.is_empty());

    let result = match message {
        Some(message) => cli::run(
            cwd,
            &["stash", "push", "--include-untracked", "-m", message],
        ),
        None => cli::run(cwd, &["stash", "push", "--include-untracked"]),
    };

    match result {
        // 干净工作区时 git stash 退出码仍是 0，只在 stdout 打印"No local changes to save"
        Ok(output) if output.contains("No local changes to save") => Err(AppError::new(
            "STASH_EMPTY",
            "工作区没有改动，无法创建贮藏",
        )),
        Ok(_) => Ok(()),
        Err(error) => Err(error),
    }
}

pub fn stash_apply(worktree_path: &str, index: usize) -> AppResult<()> {
    let reference = format!("stash@{{{index}}}");
    run_stash(worktree_path, "apply", &reference)
}

pub fn stash_pop(worktree_path: &str, index: usize) -> AppResult<()> {
    let reference = format!("stash@{{{index}}}");
    run_stash(worktree_path, "pop", &reference)
}

pub fn stash_drop(worktree_path: &str, index: usize) -> AppResult<()> {
    let reference = format!("stash@{{{index}}}");
    run_stash(worktree_path, "drop", &reference)
}

fn run_stash(worktree_path: &str, action: &str, reference: &str) -> AppResult<()> {
    let result = cli::run(Path::new(worktree_path), &["stash", action, reference]);
    match result {
        Ok(_) => Ok(()),
        Err(error) if error.message.contains("is not a valid reference") => Err(AppError::new(
            "STASH_NOT_FOUND",
            format!("找不到 {reference}"),
        )),
        Err(error) => Err(error),
    }
}

/// 拉取远端（CLI：`git fetch --all --prune`）。
pub fn fetch(worktree_path: &str) -> AppResult<()> {
    run_network(worktree_path, &["fetch", "--all", "--prune"])
}

/// 拉取并快进（CLI：`git pull --ff-only`）。
///
/// 用 `--ff-only` 是刻意的：界面里没有冲突解决器，宁可明确失败并提示分叉，
/// 也不要在用户不知情时留下一个半合并的工作区。
pub fn pull(worktree_path: &str) -> AppResult<()> {
    run_network(worktree_path, &["pull", "--ff-only"])
}

/// 推送当前分支（CLI：`git push`）。
pub fn push(worktree_path: &str) -> AppResult<()> {
    run_network(worktree_path, &["push"])
}

fn run_network(worktree_path: &str, args: &[&str]) -> AppResult<()> {
    match cli::run(Path::new(worktree_path), args) {
        Ok(_) => Ok(()),
        Err(error) => Err(map_network_error(error)),
    }
}

/// 是否命中 Git 的某条提示。message 只取首行，多行提示要连 detail 一起看。
fn has_hint(error: &AppError, needle: &str) -> bool {
    error.message.contains(needle)
        || error
            .detail
            .as_deref()
            .map(|detail| detail.contains(needle))
            .unwrap_or(false)
}

fn ensure_file_path(file_path: &str) -> AppResult<()> {
    if file_path.trim().is_empty() {
        return Err(AppError::new("INVALID_ARGUMENT", "文件路径不能为空"));
    }
    Ok(())
}

/// 把 CLI 的英文 stderr 映射成可操作的错误码。
///
/// 映射不上时仍保留原始文案，绝不吞掉 Git 的提示——用户至少能看懂发生了什么。
fn map_network_error(error: AppError) -> AppError {
    let haystack = format!(
        "{} {}",
        error.message,
        error.detail.clone().unwrap_or_default()
    )
    .to_lowercase();

    let mapped = if haystack.contains("authentication failed")
        || haystack.contains("terminal prompts disabled")
        || haystack.contains("could not read username")
        || haystack.contains("could not read password")
        || haystack.contains("permission denied (publickey)")
    {
        Some((
            "AUTH_REQUIRED",
            "需要远端凭据：请先在终端完成认证，或配置 SSH 密钥 / 凭据助手",
        ))
    } else if haystack.contains("no upstream branch")
        || haystack.contains("has no upstream branch")
        || haystack.contains("no upstream configured")
    {
        Some((
            "PUSH_NO_UPSTREAM",
            "当前分支没有上游分支：请先在终端执行 git push -u origin <branch>",
        ))
    } else if haystack.contains("not possible to fast-forward")
        || haystack.contains("diverging branches")
        || haystack.contains("would be overwritten by merge")
    {
        Some((
            "PULL_NOT_FAST_FORWARD",
            "无法快进合并：本地与远端已分叉，请手动 merge 或 rebase",
        ))
    } else if haystack.contains("couldn't find remote ref")
        || haystack.contains("no such remote")
        || haystack.contains("does not appear to be a git repository")
    {
        Some((
            "REMOTE_NOT_FOUND",
            "找不到远端仓库或远端分支，请检查 remote 配置",
        ))
    } else if haystack.contains("could not resolve host") || haystack.contains("connection timed out") {
        Some(("NETWORK_UNREACHABLE", "无法连接远端，请检查网络"))
    } else {
        None
    };

    match mapped {
        Some((code, message)) => AppError::new(code, message).with_detail(error.message),
        None => AppError::new("NETWORK_FAILED", "Git 网络操作失败").with_detail(error.message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::AppError;
    use crate::git::testkit::{self, Sandbox};

    fn path_of(repo: &std::path::Path) -> String {
        repo.to_string_lossy().into_owned()
    }

    #[test]
    fn stage_and_commit_clears_working_tree() {
        let sandbox = Sandbox::new("action-commit");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        testkit::write(&repo, "a.txt", "one\ntwo\n");
        let path = path_of(&repo);

        stage_file(&path, "a.txt").expect("暂存");
        commit(&path, "第二版").expect("提交");
        assert_eq!(testkit::head_count(&repo), 2);
        assert!(testkit::status_porcelain(&repo).trim().is_empty());
    }

    #[test]
    fn unstage_moves_change_back_to_worktree() {
        let sandbox = Sandbox::new("action-unstage");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        testkit::write(&repo, "a.txt", "one\ntwo\n");
        let path = path_of(&repo);

        stage_file(&path, "a.txt").expect("暂存");
        unstage_file(&path, "a.txt").expect("取消暂存");
        assert_eq!(testkit::status_porcelain(&repo).trim(), "M a.txt");
    }

    #[test]
    fn unstage_works_on_unborn_head() {
        let sandbox = Sandbox::new("action-unborn");
        let repo = sandbox.init_repo();
        testkit::write(&repo, "a.txt", "one\n");
        let path = path_of(&repo);

        stage_all(&path).expect("暂存全部");
        unstage_file(&path, "a.txt").expect("空仓库里取消暂存");
        assert!(testkit::git(&repo, &["ls-files"]).trim().is_empty());
    }

    #[test]
    fn commit_rejects_blank_message() {
        let sandbox = Sandbox::new("action-blank");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        let error = commit(&path_of(&repo), "   ").unwrap_err();
        assert_eq!(error.code, "COMMIT_MESSAGE_EMPTY");
    }

    #[test]
    fn commit_without_staged_changes_is_reported() {
        let sandbox = Sandbox::new("action-empty");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        let error = commit(&path_of(&repo), "nothing").unwrap_err();
        assert_eq!(error.code, "NOTHING_TO_COMMIT");
    }

    #[test]
    fn commit_with_dirty_worktree_but_empty_index_is_reported() {
        let sandbox = Sandbox::new("action-empty-index");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        testkit::write(&repo, "a.txt", "one\ntwo\n");
        let error = commit(&path_of(&repo), "nothing").unwrap_err();
        assert_eq!(error.code, "NOTHING_TO_COMMIT");
    }

    #[test]
    fn stash_requires_changes() {
        let sandbox = Sandbox::new("action-stash-empty");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        let error = stash_save(&path_of(&repo), None).unwrap_err();
        assert_eq!(error.code, "STASH_EMPTY");
    }

    #[test]
    fn network_errors_map_to_actionable_codes() {
        let cases = [
            (
                "fatal: The current branch main has no upstream branch.",
                "PUSH_NO_UPSTREAM",
            ),
            ("fatal: Authentication failed for 'https://example.com/'", "AUTH_REQUIRED"),
            (
                "fatal: Not possible to fast-forward, aborting.",
                "PULL_NOT_FAST_FORWARD",
            ),
            ("fatal: unable to access: Could not resolve host: example.com", "NETWORK_UNREACHABLE"),
        ];

        for (message, expected) in cases {
            let mapped = map_network_error(AppError::new("GIT_CLI_FAILED", message));
            assert_eq!(mapped.code, expected, "映射失败：{message}");
        }
    }
}
