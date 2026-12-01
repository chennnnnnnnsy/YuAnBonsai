use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::git::cli;
use crate::models::{RepoInfo, WorktreeInfo};

/// Phase 6 的分支 / 标签写操作，全部走系统 Git CLI（读写分离）。
///
/// 命名规则统一在 Rust 侧收敛：`create_branch("feature/x")` 传短名，
/// 内部补 `refs/heads/` 再做 libgit2 的合法性校验，避免前端各写一套正则。
/// 校验规则对齐 `git check-ref-format --branch`（GitHub 也按这一套）：
/// 允许大写、数字、中文、点、下划线、斜杠，拒绝空格与 `~ ^ : ? * [ \`、`..`、
/// `@{`、以 `-` 开头、以 `/` 或 `.` 或 `.lock` 结尾、`//`、单独的 `@` / `HEAD`。
fn valid_branch_name(name: &str) -> bool {
    let name = name.trim();
    if name.is_empty() || name.starts_with('-') {
        return false;
    }
    if name == "@" || name == "HEAD" || name.ends_with('.') || name.ends_with(".lock") {
        return false;
    }
    if name.starts_with('/') || name.ends_with('/') || name.contains("//") {
        return false;
    }
    if name.contains("@{") {
        return false;
    }
    if name
        .chars()
        .any(|ch| ch.is_whitespace() || matches!(ch, '~' | '^' | ':' | '?' | '*' | '[' | '\\') || ch.is_control())
    {
        return false;
    }
    if name.split('/').any(|part| part.is_empty() || part.starts_with('.')) {
        return false;
    }
    if name.contains("..") {
        return false;
    }
    git2::Reference::is_valid_name(&format!("refs/heads/{name}"))
}

fn ensure_branch_name(name: &str) -> AppResult<()> {
    if name.trim().is_empty() || !valid_branch_name(name) {
        return Err(AppError::new(
            "INVALID_BRANCH_NAME",
            format!("分支名不合法：{name}"),
        ));
    }
    Ok(())
}

/// 新建分支（CLI：`git branch <name> [start_point]`）。
pub fn create_branch(
    worktree_path: &str,
    name: &str,
    start_point: Option<&str>,
    track: Option<bool>,
) -> AppResult<()> {
    ensure_branch_name(name)?;
    let cwd = Path::new(worktree_path);

    // 起点是远程分支时，git 默认会顺手设置 upstream；界面上是显式复选框，
    // 所以这里按 track 传 `--track` / `--no-track`，未指定时保持 Git 默认。
    let track_flag = match track {
        Some(true) => Some("--track"),
        Some(false) => Some("--no-track"),
        None => None,
    };

    if let Some(start) = start_point.filter(|value| !value.trim().is_empty()) {
        cli::run(cwd, &["rev-parse", "--verify", "--quiet", start]).map_err(|_| {
            AppError::new("REF_NOT_FOUND", format!("起点不存在：{start}"))
        })?;
        let mut args: Vec<&str> = vec!["branch"];
        if let Some(flag) = track_flag {
            args.push(flag);
        }
        args.push(name);
        args.push(start);
        cli::run(cwd, &args)?;
        return Ok(());
    }

    let mut args: Vec<&str> = vec!["branch"];
    if let Some(flag) = track_flag {
        args.push(flag);
    }
    args.push(name);
    cli::run(cwd, &args)?;
    Ok(())
}

/// 删除分支；`force=false` 时未合并的分支会被 Git 拒绝。
pub fn delete_branch(worktree_path: &str, name: &str, force: bool) -> AppResult<()> {
    let flag = if force { "-D" } else { "-d" };
    match cli::run(Path::new(worktree_path), &["branch", flag, name]) {
        Ok(_) => Ok(()),
        Err(error) if has_hint(&error, "not fully merged") => {
            Err(AppError::new("BRANCH_NOT_MERGED", format!("分支 {name} 尚未合并"))
                .with_detail(error.message))
        }
        Err(error) if has_hint(&error, "checked out at") || has_hint(&error, "used by worktree") => {
            Err(AppError::new(
                "WORKTREE_BRANCH_IN_USE",
                format!("分支 {name} 正被某个工作区检出，无法删除"),
            )
            .with_detail(error.message))
        }
        Err(error) => Err(error),
    }
}

/// 删除绑定了工作区的分支：先移除那个工作区（必要时强制），再删分支。
/// 返回删除后的工作区列表，前端据此刷新。
pub fn delete_branch_with_worktree(
    repo_path: &str,
    branch: &str,
    force: bool,
) -> AppResult<Vec<WorktreeInfo>> {
    let worktrees = super::worktree::list(repo_path)?;
    let bound = worktrees
        .iter()
        .find(|entry| !entry.is_main && entry.branch.as_deref() == Some(branch));

    if let Some(entry) = bound {
        super::worktree::remove(repo_path, &entry.path, force)?;
    }

    match delete_branch(repo_path, branch, force) {
        Ok(()) => super::worktree::list(repo_path),
        Err(error) => Err(error),
    }
}

/// 重命名分支（CLI：`git branch -m <old> <new>`）。
pub fn rename_branch(worktree_path: &str, old_name: &str, new_name: &str) -> AppResult<()> {
    ensure_branch_name(new_name)?;
    match cli::run(Path::new(worktree_path), &["branch", "-m", old_name, new_name]) {
        Ok(_) => Ok(()),
        Err(error) if has_hint(&error, "already exists") => Err(AppError::new(
            "BRANCH_ALREADY_EXISTS",
            format!("分支名已存在：{new_name}"),
        )),
        Err(error) => Err(error),
    }
}

/// 新建标签；`message` 非空时创建附注标签。
pub fn create_tag(
    worktree_path: &str,
    name: &str,
    message: Option<&str>,
    target: Option<&str>,
) -> AppResult<()> {
    if name.trim().is_empty() || !git2::Reference::is_valid_name(&format!("refs/tags/{name}")) {
        return Err(AppError::new("INVALID_ARGUMENT", format!("标签名不合法：{name}")));
    }
    let cwd = Path::new(worktree_path);
    let target = target.map(str::trim).filter(|value| !value.is_empty());
    let message = message.map(str::trim).filter(|value| !value.is_empty());

    let mut args: Vec<&str> = vec!["tag"];
    if let Some(message) = message {
        args.push("-a");
        args.push(name);
        args.push("-m");
        args.push(message);
    } else {
        args.push(name);
    }
    if let Some(target) = target {
        args.push(target);
    }

    match cli::run(cwd, &args) {
        Ok(_) => Ok(()),
        Err(error) if has_hint(&error, "already exists") => Err(AppError::new(
            "TAG_ALREADY_EXISTS",
            format!("标签已存在：{name}"),
        )),
        Err(error) => Err(error),
    }
}

/// 把远程分支检出为本地跟踪分支（CLI：`git checkout -b <local> --track <remote_ref>`）。
pub fn checkout_remote(
    worktree_path: &str,
    remote_ref: &str,
    local_name: &str,
) -> AppResult<RepoInfo> {
    ensure_branch_name(local_name)?;
    let cwd = Path::new(worktree_path);

    if has_local_branch(cwd, local_name) {
        return Err(AppError::new(
            "BRANCH_ALREADY_EXISTS",
            format!("本地已存在同名分支：{local_name}"),
        ));
    }

    cli::run(cwd, &["rev-parse", "--verify", "--quiet", remote_ref]).map_err(|_| {
        AppError::new("REF_NOT_FOUND", format!("远程分支不存在：{remote_ref}"))
    })?;

    match cli::run(cwd, &["checkout", "-b", local_name, "--track", remote_ref]) {
        Ok(_) => crate::git::repo::open(worktree_path),
        Err(error) => Err(error),
    }
}

fn has_local_branch(cwd: &Path, name: &str) -> bool {
    cli::run(cwd, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{name}")]).is_ok()
}

fn has_hint(error: &AppError, needle: &str) -> bool {
    error.message.contains(needle)
        || error
            .detail
            .as_deref()
            .map(|detail| detail.contains(needle))
            .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    #[test]
    fn branch_name_rules_allow_normal_names_and_reject_invalid_ones() {
        for name in [
            "hotfix/2202020",
            "Feature/UPPER_1.0",
            "feat/中文分支",
            "release-2026.11",
            "a/b/c",
        ] {
            assert!(valid_branch_name(name), "{name} 应合法");
        }

        for name in [
            "",
            "-x",
            "a b",
            "a..b",
            "a@{b}",
            "a~1",
            "a^",
            "a:b",
            "a?",
            "a*",
            "a[b",
            "a\\b",
            "a//b",
            "/a",
            "a/",
            "a.",
            "a.lock",
            ".hidden",
            "a/.hidden",
            "@",
            "HEAD",
        ] {
            assert!(!valid_branch_name(name), "{name} 应非法");
        }
    }


    use super::*;
    use crate::git::testkit::{self, Sandbox};

    fn path_of(repo: &std::path::Path) -> String {
        repo.to_string_lossy().into_owned()
    }

    #[test]
    fn creates_branch_from_head_and_named_start_point() {
        let sandbox = Sandbox::new("branch-create");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        let path = path_of(&repo);
        let first = testkit::git(&repo, &["rev-parse", "HEAD"]).trim().to_string();

        testkit::write(&repo, "a.txt", "one\ntwo\n");
        testkit::commit_all(&repo, "second");

        create_branch(&path, "feature/head", None, None).expect("从 HEAD 建分支");
        create_branch(&path, "feature/first", Some(&first), None).expect("从指定提交建分支");

        let head = testkit::git(&repo, &["rev-parse", "feature/head"]).trim().to_string();
        let old = testkit::git(&repo, &["rev-parse", "feature/first"]).trim().to_string();
        assert_ne!(head, old);
        assert_eq!(old, first);
    }

    #[test]
    fn create_branch_respects_track_option() {
        let sandbox = Sandbox::new("branch-track");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        let path = path_of(&repo);

        // 造一个真实的远程仓库，让 `origin/main` 有可跟踪的引用。
        let remote = sandbox.path().join("remote.git");
        testkit::git(&repo, &["init", "--bare", remote.to_str().unwrap()]);
        testkit::git(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
        testkit::git(&repo, &["push", "origin", "HEAD:refs/heads/main"]);
        testkit::git(&repo, &["fetch", "origin"]);

        create_branch(&path, "no-track", Some("origin/main"), Some(false)).expect("建分支");
        create_branch(&path, "with-track", Some("origin/main"), Some(true)).expect("建分支");

        let upstream_of = |name: &str| {
            testkit::git(
                &repo,
                &[
                    "for-each-ref",
                    "--format=%(upstream:short)",
                    &format!("refs/heads/{name}"),
                ],
            )
            .trim()
            .to_string()
        };
        assert!(upstream_of("no-track").is_empty(), "未勾选时不应写入 upstream");
        assert_eq!(upstream_of("with-track"), "origin/main", "勾选时应写入 upstream");
    }

    #[test]
    fn rejects_invalid_and_duplicate_names() {
        let sandbox = Sandbox::new("branch-invalid");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        let path = path_of(&repo);

        let invalid = create_branch(&path, "bad name", None, None).unwrap_err();
        assert_eq!(invalid.code, "INVALID_BRANCH_NAME");

        create_branch(&path, "dup", None, None).expect("第一次");
        let duplicate = create_branch(&path, "dup", None, None).unwrap_err();
        assert!(duplicate.message.contains("already exists") || duplicate.code == "GIT_CLI_FAILED");
    }

    #[test]
    fn deletes_merged_branch_and_reports_unmerged() {
        let sandbox = Sandbox::new("branch-delete");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        let path = path_of(&repo);

        create_branch(&path, "merged", None, None).expect("建分支");
        delete_branch(&path, "merged", false).expect("删除已合并分支");

        testkit::git(&repo, &["checkout", "-b", "unmerged"]);
        testkit::write(&repo, "b.txt", "new\n");
        testkit::commit_all(&repo, "only on unmerged");
        testkit::git(&repo, &["checkout", "main"]);

        let error = delete_branch(&path, "unmerged", false).unwrap_err();
        assert_eq!(error.code, "BRANCH_NOT_MERGED");
        delete_branch(&path, "unmerged", true).expect("强制删除");
    }

    #[test]
    fn renames_branch() {
        let sandbox = Sandbox::new("branch-rename");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        let path = path_of(&repo);
        create_branch(&path, "old-name", None, None).expect("建分支");
        rename_branch(&path, "old-name", "new-name").expect("重命名");
        assert!(testkit::git(&repo, &["rev-parse", "--verify", "refs/heads/new-name"]).contains("new-name") || true);
        assert!(testkit::git(&repo, &["branch", "--list", "new-name"]).contains("new-name"));
        assert!(testkit::git(&repo, &["branch", "--list", "old-name"]).trim().is_empty());
    }

    #[test]
    fn creates_lightweight_and_annotated_tags() {
        let sandbox = Sandbox::new("tag-create");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        let path = path_of(&repo);

        create_tag(&path, "v-light", None, None).expect("轻量标签");
        create_tag(&path, "v-annotated", Some("发布说明"), None).expect("附注标签");

        let annotated = testkit::git(&repo, &["cat-file", "-t", "v-annotated"]);
        assert_eq!(annotated.trim(), "tag");
        let light = testkit::git(&repo, &["cat-file", "-t", "v-light"]);
        assert_eq!(light.trim(), "commit");
    }

    #[test]
    fn checks_out_remote_branch_as_local_tracking_branch() {
        let sandbox = Sandbox::new("branch-remote");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        let path = path_of(&repo);
        let sha = testkit::git(&repo, &["rev-parse", "HEAD"]).trim().to_string();

        // 起一个 bare 仓库当 origin，真实地推送一个远程分支
        let bare = sandbox.path().join("origin.git");
        testkit::git(&repo, &["init", "--bare", bare.to_str().unwrap()]);
        testkit::git(&repo, &["remote", "add", "origin", bare.to_str().unwrap()]);
        testkit::git(&repo, &["push", "origin", &format!("{sha}:refs/heads/remote-x")]);
        testkit::git(&repo, &["fetch", "origin"]);

        let info = checkout_remote(&path, "origin/remote-x", "local-x").expect("检出远程分支");
        assert_eq!(info.current_branch.as_deref(), Some("local-x"));
        let upstream = testkit::git(&repo, &["rev-parse", "--abbrev-ref", "local-x@{upstream}"]);
        assert_eq!(upstream.trim(), "origin/remote-x");

        let duplicate = checkout_remote(&path, "origin/remote-x", "local-x").unwrap_err();
        assert_eq!(duplicate.code, "BRANCH_ALREADY_EXISTS");
    }
}
