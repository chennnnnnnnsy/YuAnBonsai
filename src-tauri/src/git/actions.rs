use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::git::cli;
use crate::models::PullOutcome;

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

/// 拉取远端。`strategy` 取 `merge`（默认）/ `rebase` / `ff-only`。
///
/// 先 `fetch` 再 merge/rebase：这样「领先/落后」是准确值，也避免 `git pull`
/// 在分叉时按仓库配置悄悄改变策略。冲突不算失败——保留现场交给冲突界面。
pub fn pull(worktree_path: &str, strategy: Option<&str>) -> AppResult<PullOutcome> {
    let cwd = Path::new(worktree_path);
    cli::run(cwd, &["fetch", "--all", "--prune"]).map_err(map_network_error)?;
    let (ahead, behind) = upstream_counts(cwd)?;
    merge_or_rebase(cwd, strategy, "@{u}", ahead, behind)
}

fn merge_or_rebase(
    cwd: &Path,
    strategy: Option<&str>,
    target: &str,
    ahead: i64,
    behind: i64,
) -> AppResult<PullOutcome> {
    let args: Vec<&str> = match strategy.unwrap_or("merge") {
        "rebase" => vec!["rebase", target],
        "ff-only" => vec!["merge", "--ff-only", target],
        _ => vec!["merge", "--no-edit", target],
    };

    match cli::run(cwd, &args) {
        Ok(_) => Ok(PullOutcome {
            status: pull_status(strategy, ahead, behind),
            ahead,
            behind,
        }),
        // 冲突不是错误：保留合并/变基现场，交给前端的冲突界面处理。
        Err(error) if is_conflict(&error) => Ok(PullOutcome {
            status: "conflict".to_string(),
            ahead,
            behind,
        }),
        Err(error) => Err(map_pull_error(error)),
    }
}

fn pull_status(strategy: Option<&str>, ahead: i64, behind: i64) -> String {
    if behind == 0 {
        return "up-to-date".to_string();
    }
    if ahead == 0 {
        return "fast-forwarded".to_string();
    }
    match strategy.unwrap_or("merge") {
        "rebase" => "rebased".to_string(),
        _ => "merged".to_string(),
    }
}

/// 读取当前分支相对上游的领先 / 落后提交数；没有上游时报 NO_UPSTREAM。
fn upstream_counts(cwd: &Path) -> AppResult<(i64, i64)> {
    cli::run(
        cwd,
        &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    )
    .map_err(|_| AppError::new("NO_UPSTREAM", "当前分支没有上游分支，无法拉取"))?;
    counts_against(cwd, "@{u}")
}

fn counts_against(cwd: &Path, reference: &str) -> AppResult<(i64, i64)> {
    let spec = format!("HEAD...{reference}");
    let counts = cli::run(cwd, &["rev-list", "--left-right", "--count", &spec])?;
    let mut parts = counts.split_whitespace();
    let ahead = parts.next().and_then(|value| value.parse().ok()).unwrap_or(0);
    let behind = parts.next().and_then(|value| value.parse().ok()).unwrap_or(0);
    Ok((ahead, behind))
}

fn is_conflict(error: &AppError) -> bool {
    let haystack = format!(
        "{}\n{}",
        error.message,
        error.detail.clone().unwrap_or_default()
    );
    [
        "CONFLICT",
        "Automatic merge failed",
        "could not apply",
        "needs merge",
    ]
    .iter()
    .any(|needle| haystack.contains(needle))
}

fn map_pull_error(error: AppError) -> AppError {
    let haystack = format!(
        "{}\n{}",
        error.message,
        error.detail.clone().unwrap_or_default()
    );
    if haystack.contains("would be overwritten")
        || haystack.contains("Please commit your changes or stash them")
        || haystack.contains("local changes")
    {
        return AppError::new(
            "DIRTY_WORKTREE",
            "工作区有未提交的改动，请先提交或贮藏后再拉取",
        )
        .with_detail(error.message);
    }
    map_network_error(error)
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
    } else if haystack.contains("! [rejected]")
        || haystack.contains("non-fast-forward")
        || haystack.contains("fetch first")
        || haystack.contains("remote contains work")
    {
        Some((
            "REMOTE_OUT_OF_DATE",
            "远程分支有更新，请先拉取（Pull）后再推送",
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

/// 取消全部暂存（CLI：`git restore --staged -- .`）。
pub fn unstage_all(worktree_path: &str) -> AppResult<()> {
    let cwd = Path::new(worktree_path);
    match cli::run(cwd, &["restore", "--staged", "--", "."]) {
        Ok(_) => Ok(()),
        Err(error) if error.message.contains("HEAD") => {
            cli::run(cwd, &["rm", "--cached", "-r", "--quiet", "--", "."])?;
            Ok(())
        }
        Err(error) => Err(error),
    }
}

/// 丢弃单个文件的改动。未跟踪文件直接删掉，已跟踪文件还原到 HEAD。
pub fn discard_file(worktree_path: &str, file_path: &str, untracked: bool) -> AppResult<()> {
    ensure_file_path(file_path)?;
    let cwd = Path::new(worktree_path);

    if untracked {
        match cli::run(cwd, &["clean", "-fd", "--", file_path]) {
            Ok(_) => Ok(()),
            Err(error) if has_hint(&error, "requireForce") => Err(AppError::new(
                "DISCARD_FAILED",
                "无法删除未跟踪文件",
            )
            .with_detail(error.message)),
            Err(error) => Err(error),
        }
    } else {
        match cli::run(
            cwd,
            &["restore", "--source=HEAD", "--staged", "--worktree", "--", file_path],
        ) {
            Ok(_) => Ok(()),
            Err(error) if has_hint(&error, "HEAD") => Err(AppError::new(
                "DISCARD_FAILED",
                "仓库还没有提交，无法把该文件还原到提交版本",
            )),
            Err(error) => Err(error),
        }
    }
}

/// 丢弃全部改动；`include_untracked` 时连未跟踪文件一起清理。
pub fn discard_all(worktree_path: &str, include_untracked: bool) -> AppResult<()> {
    let cwd = Path::new(worktree_path);
    match cli::run(
        cwd,
        &["restore", "--source=HEAD", "--staged", "--worktree", "--", "."],
    ) {
        Ok(_) => {}
        // 空仓库没有 HEAD：先把索引清空，让所有内容退回未跟踪，交给 clean 处理
        Err(error) if has_hint(&error, "HEAD") => {
            cli::run(cwd, &["rm", "--cached", "-r", "--quiet", "--", "."]).ok();
        }
        Err(error) => return Err(error),
    }

    if include_untracked {
        cli::run(cwd, &["clean", "-fd"])?;
    }
    Ok(())
}

/// 游离头拉取：显式指定远端与分支（CLI：`git pull --ff-only <remote> <branch>`）。
pub fn pull_remote_branch(
    worktree_path: &str,
    remote: &str,
    branch: &str,
    strategy: Option<&str>,
) -> AppResult<PullOutcome> {
    if remote.trim().is_empty() || branch.trim().is_empty() {
        return Err(AppError::new("INVALID_ARGUMENT", "远端与分支名不能为空"));
    }

    let cwd = Path::new(worktree_path);
    cli::run(cwd, &["fetch", "--prune", remote, branch]).map_err(map_network_error)?;
    let (ahead, behind) = counts_against(cwd, "FETCH_HEAD").unwrap_or((0, 0));
    merge_or_rebase(cwd, strategy, "FETCH_HEAD", ahead, behind)
}

/// 游离头推送：先建本地分支并切换，再推送到远端并建立跟踪。
///
/// 界面里只允许「新建分支 → 推送 → 绑定」这一条路，避免把游离头直接推到已有分支上。
pub fn push_new_branch(worktree_path: &str, branch: &str, remote: &str) -> AppResult<()> {
    if branch.trim().is_empty()
        || !git2::Reference::is_valid_name(&format!("refs/heads/{branch}"))
    {
        return Err(AppError::new(
            "INVALID_BRANCH_NAME",
            format!("分支名不合法：{branch}"),
        ));
    }
    if remote.trim().is_empty() {
        return Err(AppError::new("INVALID_ARGUMENT", "远端名不能为空"));
    }

    let cwd = Path::new(worktree_path);
    let reference = format!("refs/heads/{branch}");
    if cli::run(cwd, &["rev-parse", "--verify", "--quiet", &reference]).is_ok() {
        return Err(AppError::new(
            "BRANCH_ALREADY_EXISTS",
            format!("本地已存在同名分支：{branch}"),
        ));
    }

    cli::run(cwd, &["switch", "-c", branch])?;
    run_network(worktree_path, &["push", "-u", remote, branch])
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
                "! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs",
                "REMOTE_OUT_OF_DATE",
            ),
            (
                "! [rejected]        main -> main (fetch first)\nhint: Updates were rejected because the remote contains work that you do not have locally.",
                "REMOTE_OUT_OF_DATE",
            ),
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
    #[test]
    fn unstage_all_moves_every_change_back() {
        let sandbox = Sandbox::new("action-unstage-all");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        testkit::write(&repo, "a.txt", "one\ntwo\n");
        testkit::write(&repo, "b.txt", "new\n");
        let path = path_of(&repo);

        stage_all(&path).expect("暂存全部");
        unstage_all(&path).expect("取消暂存全部");

        let status = testkit::status_porcelain(&repo);
        assert!(status.contains(" M a.txt"), "{status}");
        assert!(status.contains("?? b.txt"), "{status}");
    }

    #[test]
    fn discard_file_restores_tracked_and_removes_untracked() {
        let sandbox = Sandbox::new("action-discard-file");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        testkit::write(&repo, "a.txt", "changed\n");
        testkit::write(&repo, "loose.txt", "temp\n");
        let path = path_of(&repo);

        discard_file(&path, "a.txt", false).expect("还原已跟踪文件");
        assert_eq!(testkit::read(&repo, "a.txt"), "one\n");

        discard_file(&path, "loose.txt", true).expect("删除未跟踪文件");
        assert!(!repo.join("loose.txt").exists());
    }

    #[test]
    fn discard_all_with_untracked_cleans_worktree() {
        let sandbox = Sandbox::new("action-discard-all");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        testkit::write(&repo, "a.txt", "changed\n");
        testkit::write(&repo, "loose.txt", "temp\n");
        testkit::write(&repo, "nested/deep.txt", "deep\n");
        let path = path_of(&repo);

        stage_all(&path).expect("暂存");
        discard_all(&path, true).expect("丢弃全部");

        assert_eq!(testkit::read(&repo, "a.txt"), "one\n");
        assert!(!repo.join("loose.txt").exists());
        assert!(!repo.join("nested").exists());
        assert!(testkit::status_porcelain(&repo).trim().is_empty());
    }

}

#[cfg(test)]
mod pull_tests {
    use super::*;
    use crate::git::testkit::{self, Sandbox};
    use std::path::{Path, PathBuf};

    struct Fixture {
        _sandbox: Sandbox,
        local: PathBuf,
        peer: PathBuf,
    }

    fn path_of(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    fn fixture(name: &str) -> Fixture {
        let sandbox = Sandbox::new(name);
        let root = sandbox.path().to_path_buf();
        let bare = root.join("remote.git");
        testkit::git(
            &root,
            &["init", "-q", "--bare", "-b", "main", &path_of(&bare)],
        );

        let seed = root.join("seed");
        std::fs::create_dir_all(&seed).expect("创建 seed 目录");
        testkit::git(&seed, &["init", "-q", "-b", "main"]);
        testkit::git(&seed, &["config", "user.name", "Bonsai Test"]);
        testkit::git(&seed, &["config", "user.email", "test@yuanbonsai.local"]);
        testkit::write(&seed, "shared.txt", "base\n");
        testkit::commit_all(&seed, "initial");
        testkit::git(&seed, &["remote", "add", "origin", &path_of(&bare)]);
        testkit::git(&seed, &["push", "-q", "-u", "origin", "main"]);

        let clone = |name: &str| {
            let dest = root.join(name);
            testkit::git(&root, &["clone", "-q", &path_of(&bare), &path_of(&dest)]);
            testkit::git(&dest, &["config", "user.name", "Bonsai Test"]);
            testkit::git(&dest, &["config", "user.email", "test@yuanbonsai.local"]);
            dest
        };

        Fixture {
            local: clone("local"),
            peer: clone("peer"),
            _sandbox: sandbox,
        }
    }

    fn commit_and_push(repo: &Path, file: &str, content: &str, message: &str) {
        testkit::write(repo, file, content);
        testkit::commit_all(repo, message);
        testkit::git(repo, &["push", "-q", "origin", "HEAD:main"]);
    }

    fn parent_count(repo: &Path) -> usize {
        testkit::git(repo, &["rev-list", "--parents", "-n1", "HEAD"])
            .split_whitespace()
            .count()
            - 1
    }

    #[test]
    fn pull_fast_forwards_when_only_remote_ahead() {
        let fixture = fixture("pull-ff");
        commit_and_push(&fixture.peer, "peer.txt", "peer\n", "peer change");

        let outcome = pull(&path_of(&fixture.local), Some("merge")).expect("拉取");
        assert_eq!(outcome.status, "fast-forwarded");
        assert_eq!(outcome.behind, 1);
        assert_eq!(outcome.ahead, 0);
        assert_eq!(testkit::read(&fixture.local, "peer.txt"), "peer\n");
    }

    #[test]
    fn pull_merges_diverged_branches() {
        let fixture = fixture("pull-merge");
        commit_and_push(&fixture.peer, "peer.txt", "peer\n", "peer change");
        testkit::write(&fixture.local, "local.txt", "local\n");
        testkit::commit_all(&fixture.local, "local change");

        let outcome = pull(&path_of(&fixture.local), Some("merge")).expect("拉取");
        assert_eq!(outcome.status, "merged");
        assert_eq!(outcome.ahead, 1);
        assert_eq!(outcome.behind, 1);
        assert_eq!(parent_count(&fixture.local), 2, "合并应产生两个父提交");
        assert_eq!(testkit::read(&fixture.local, "peer.txt"), "peer\n");
        assert_eq!(testkit::read(&fixture.local, "local.txt"), "local\n");
    }

    #[test]
    fn pull_rebases_diverged_branches() {
        let fixture = fixture("pull-rebase");
        commit_and_push(&fixture.peer, "peer.txt", "peer\n", "peer change");
        testkit::write(&fixture.local, "local.txt", "local\n");
        testkit::commit_all(&fixture.local, "local change");

        let outcome = pull(&path_of(&fixture.local), Some("rebase")).expect("拉取");
        assert_eq!(outcome.status, "rebased");
        assert_eq!(parent_count(&fixture.local), 1, "变基后应为线性历史");
        let log = testkit::git(&fixture.local, &["log", "--format=%s"]);
        let subjects: Vec<&str> = log.lines().collect();
        assert_eq!(subjects[0], "local change");
        assert_eq!(subjects[1], "peer change");
    }

    #[test]
    fn pull_ff_only_rejects_divergence() {
        let fixture = fixture("pull-ff-only");
        commit_and_push(&fixture.peer, "peer.txt", "peer\n", "peer change");
        testkit::write(&fixture.local, "local.txt", "local\n");
        testkit::commit_all(&fixture.local, "local change");

        let error = pull(&path_of(&fixture.local), Some("ff-only")).expect_err("应拒绝分叉");
        assert_eq!(error.code, "PULL_NOT_FAST_FORWARD");
    }

    #[test]
    fn pull_conflict_keeps_merge_state() {
        let fixture = fixture("pull-conflict");
        commit_and_push(&fixture.peer, "shared.txt", "peer\n", "peer edit");
        testkit::write(&fixture.local, "shared.txt", "local\n");
        testkit::commit_all(&fixture.local, "local edit");

        let outcome = pull(&path_of(&fixture.local), Some("merge")).expect("冲突不算失败");
        assert_eq!(outcome.status, "conflict");
        let status = testkit::status_porcelain(&fixture.local);
        assert!(status.contains("UU shared.txt"), "应保留冲突现场：{status}");

        let state = crate::git::operation::state(&path_of(&fixture.local)).expect("读取状态");
        assert!(state.in_progress);
        assert_eq!(state.kind, "merge");
    }

    #[test]
    fn pull_without_upstream_reports_no_upstream() {
        let sandbox = Sandbox::new("pull-no-upstream");
        let repo = sandbox.repo_with_commit("a.txt", "a\n");
        let error = pull(&path_of(&repo), Some("merge")).expect_err("没有上游");
        assert_eq!(error.code, "NO_UPSTREAM");
    }

    #[test]
    fn pull_dirty_worktree_reports_dirty() {
        let fixture = fixture("pull-dirty");
        commit_and_push(&fixture.peer, "shared.txt", "peer\n", "peer edit");
        testkit::write(&fixture.local, "shared.txt", "unstaged local\n");

        let error = pull(&path_of(&fixture.local), Some("merge")).expect_err("脏工作区");
        assert_eq!(error.code, "DIRTY_WORKTREE");
    }

    #[test]
    fn pull_remote_branch_uses_strategy() {
        let fixture = fixture("pull-remote");
        commit_and_push(&fixture.peer, "peer.txt", "peer\n", "peer change");

        let outcome =
            pull_remote_branch(&path_of(&fixture.local), "origin", "main", Some("merge"))
                .expect("拉取远程分支");
        assert_eq!(outcome.status, "fast-forwarded");
        assert_eq!(testkit::read(&fixture.local, "peer.txt"), "peer\n");
    }
}
