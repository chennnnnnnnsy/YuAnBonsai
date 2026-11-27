use std::cell::RefCell;

use git2::{Delta, Diff, DiffOptions, Repository, Status, StatusOptions, Tree};

use crate::error::{AppError, AppResult};
use crate::git::repo;
use crate::models::{CommitFile, DiffHunk, DiffLine, FileDiff, FileStatus, StashInfo};

/// 单个文件最多收集多少行 Diff。超过后标记 truncated，避免超大文件把 WebView 撑爆。
const MAX_DIFF_LINES: usize = 4000;

/// 读取工作区状态（技术方案 5.2 `get_workspace_status`）。
///
/// 返回的是「改动行」而不是「文件行」：一个文件既可能进了暂存区、又在工作区被继续修改，
/// 这种情形会得到两条记录（staged=true / false），界面按两侧分组展示才准确。
/// 暂存区在前、工作区在后，各自按路径排序。
pub fn workspace_status(worktree_path: &str) -> AppResult<Vec<FileStatus>> {
    let repository = repo::open_repository(worktree_path)?;
    if repository.is_bare() {
        return Err(AppError::new(
            "NOT_A_WORKTREE",
            "该仓库是裸仓库，没有工作区状态",
        ));
    }

    let mut options = StatusOptions::new();
    options
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false)
        .include_unmodified(false)
        .renames_head_to_index(true)
        .renames_index_to_workdir(true)
        .exclude_submodules(true);

    let statuses = repository.statuses(Some(&mut options))?;
    let mut staged = Vec::new();
    let mut unstaged = Vec::new();

    for entry in statuses.iter() {
        let path = entry
            .path()
            .map(str::to_string)
            .unwrap_or_else(|| String::from_utf8_lossy(entry.path_bytes()).into_owned());
        let status = entry.status();
        let old_path = rename_source(&entry, status);

        if let Some(kind) = index_kind(status) {
            staged.push(FileStatus {
                path: path.clone(),
                old_path: old_path.clone(),
                status: kind.to_string(),
                staged: true,
            });
        }

        if let Some(kind) = worktree_kind(status) {
            unstaged.push(FileStatus {
                path,
                old_path,
                status: kind.to_string(),
                staged: false,
            });
        }
    }

    staged.sort_by(|left, right| left.path.cmp(&right.path));
    unstaged.sort_by(|left, right| left.path.cmp(&right.path));
    staged.extend(unstaged);
    Ok(staged)
}

fn index_kind(status: Status) -> Option<&'static str> {
    if status.contains(Status::CONFLICTED) {
        return Some("conflicted");
    }
    if status.contains(Status::INDEX_NEW) {
        return Some("added");
    }
    if status.contains(Status::INDEX_RENAMED) {
        return Some("renamed");
    }
    if status.contains(Status::INDEX_DELETED) {
        return Some("deleted");
    }
    if status.contains(Status::INDEX_TYPECHANGE) {
        return Some("typechange");
    }
    if status.contains(Status::INDEX_MODIFIED) {
        return Some("modified");
    }
    None
}

fn worktree_kind(status: Status) -> Option<&'static str> {
    // 冲突已经在暂存侧记录过一次，这里不重复列
    if status.contains(Status::CONFLICTED) {
        return None;
    }
    if status.contains(Status::WT_NEW) {
        return Some("untracked");
    }
    if status.contains(Status::WT_RENAMED) {
        return Some("renamed");
    }
    if status.contains(Status::WT_DELETED) {
        return Some("deleted");
    }
    if status.contains(Status::WT_TYPECHANGE) {
        return Some("typechange");
    }
    if status.contains(Status::WT_MODIFIED) {
        return Some("modified");
    }
    None
}

fn rename_source(entry: &git2::StatusEntry<'_>, status: Status) -> Option<String> {
    let renamed = status.contains(Status::INDEX_RENAMED) || status.contains(Status::WT_RENAMED);
    if !renamed {
        return None;
    }

    entry
        .head_to_index()
        .or_else(|| entry.index_to_workdir())
        .and_then(|delta| delta.old_file().path().map(|path| path.to_string_lossy().into_owned()))
}

/// 单个文件的 Diff。`staged=true` 读暂存区，否则读工作区（含未跟踪文件内容）。
pub fn file_diff(worktree_path: &str, file_path: &str, staged: bool) -> AppResult<FileDiff> {
    let repository = repo::open_repository(worktree_path)?;
    let mut options = DiffOptions::new();
    options.pathspec(file_path);

    if staged {
        let head = head_tree(&repository)?;
        let diff = repository.diff_tree_to_index(head.as_ref(), None, Some(&mut options))?;
        collect_one(diff, file_path)
    } else {
        options
            .include_untracked(true)
            .recurse_untracked_dirs(true)
            .show_untracked_content(true);
        let diff = repository.diff_index_to_workdir(None, Some(&mut options))?;
        collect_one(diff, file_path)
    }
}

/// 某个提交相对「第一个父提交」的变更文件清单。
///
/// 根提交（没有父提交）按「空树 → 提交」计算，这样首次提交也能看到全部文件。
pub fn commit_files(worktree_path: &str, hash: &str) -> AppResult<Vec<CommitFile>> {
    let repository = repo::open_repository(worktree_path)?;
    let commit = find_commit(&repository, hash)?;
    let tree = commit.tree()?;
    let parent_tree = parent_tree(&commit);

    let mut diff = repository.diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), None)?;
    diff.find_similar(None)?;

    let mut files = Vec::new();
    for (index, delta) in diff.deltas().enumerate() {
        let path = delta
            .new_file()
            .path()
            .or_else(|| delta.old_file().path())
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_default();
        let old_path = match delta.status() {
            Delta::Renamed | Delta::Copied => delta
                .old_file()
                .path()
                .map(|path| path.to_string_lossy().into_owned()),
            _ => None,
        };
        let (added, deleted) = match git2::Patch::from_diff(&diff, index) {
            Ok(Some(patch)) => match patch.line_stats() {
                Ok((_, additions, deletions)) => (additions as u32, deletions as u32),
                Err(_) => (0, 0),
            },
            _ => (0, 0),
        };

        files.push(CommitFile {
            path,
            old_path,
            status: delta_status_name(delta.status()).to_string(),
            added,
            deleted,
        });
    }

    files.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(files)
}

/// 某个提交里单个文件的 Diff（相对第一个父提交）。
pub fn commit_file_diff(worktree_path: &str, hash: &str, file_path: &str) -> AppResult<FileDiff> {
    let repository = repo::open_repository(worktree_path)?;
    let commit = find_commit(&repository, hash)?;
    let tree = commit.tree()?;
    let parent_tree = parent_tree(&commit);

    let mut options = DiffOptions::new();
    options.pathspec(file_path);
    let diff = repository.diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), Some(&mut options))?;
    collect_one(diff, file_path)
}

/// stash 的第三个父提交（`-u` 收集的未跟踪文件）对应的树。
fn stash_untracked_tree<'repo>(commit: &git2::Commit<'repo>) -> Option<Tree<'repo>> {
    if commit.parent_count() < 3 {
        return None;
    }
    commit.parent(2).ok().and_then(|parent| parent.tree().ok())
}

/// 贮藏列表（技术方案 5.2 `get_stashes`）。
pub fn stashes(worktree_path: &str) -> AppResult<Vec<StashInfo>> {
    let mut repository = repo::open_repository(worktree_path)?;
    let mut raw = Vec::new();

    // 闭包里不能再借用 repository（stash_foreach 已经可变借走了），先收原始数据，再补时间戳
    repository.stash_foreach(|index, message, oid| {
        raw.push((index, message.to_string(), *oid));
        true
    })?;

    let items = raw
        .into_iter()
        .map(|(index, message, oid)| {
            let timestamp = repository
                .find_commit(oid)
                .map(|commit| commit.time().seconds())
                .unwrap_or(0);
            StashInfo {
                index,
                message,
                timestamp,
                hash: oid.to_string(),
            }
        })
        .collect();

    Ok(items)
}

/// 某个贮藏包含的文件清单（贮藏提交相对它自己的第一个父提交）。
pub fn stash_files(worktree_path: &str, index: usize) -> AppResult<Vec<CommitFile>> {
    let repository = repo::open_repository(worktree_path)?;
    let stash = stash_commit(&repository, index)?;
    let tree = stash.tree()?;
    let parent_tree = parent_tree(&stash);

    let mut diff = repository.diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), None)?;
    diff.find_similar(None)?;

    let mut files = Vec::new();
    for (offset, delta) in diff.deltas().enumerate() {
        let path = delta
            .new_file()
            .path()
            .or_else(|| delta.old_file().path())
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_default();
        let old_path = match delta.status() {
            Delta::Renamed | Delta::Copied => delta
                .old_file()
                .path()
                .map(|path| path.to_string_lossy().into_owned()),
            _ => None,
        };
        let (added, deleted) = match git2::Patch::from_diff(&diff, offset) {
            Ok(Some(patch)) => match patch.line_stats() {
                Ok((_, additions, deletions)) => (additions as u32, deletions as u32),
                Err(_) => (0, 0),
            },
            _ => (0, 0),
        };
        files.push(CommitFile {
            path,
            old_path,
            status: delta_status_name(delta.status()).to_string(),
            added,
            deleted,
        });
    }

    // `git stash push --include-untracked` 会把未跟踪文件放进第三个父提交，
    // 与第一个父提交的 diff 看不到它们，这里补一次「空树 → 索引树」的比较。
    if let Some(untracked_tree) = stash_untracked_tree(&stash) {
        let untracked_diff = repository.diff_tree_to_tree(None, Some(&untracked_tree), None)?;
        for (offset, delta) in untracked_diff.deltas().enumerate() {
            let path = delta
                .new_file()
                .path()
                .map(|path| path.to_string_lossy().into_owned())
                .unwrap_or_default();
            if path.is_empty() || files.iter().any(|file| file.path == path) {
                continue;
            }
            let added = match git2::Patch::from_diff(&untracked_diff, offset) {
                Ok(Some(patch)) => patch.line_stats().map(|(_, additions, _)| additions as u32).unwrap_or(0),
                _ => 0,
            };
            files.push(CommitFile {
                path,
                old_path: None,
                status: "untracked".to_string(),
                added,
                deleted: 0,
            });
        }
    }

    files.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(files)
}

/// 某个贮藏里单个文件的 Diff。
pub fn stash_file_diff(worktree_path: &str, index: usize, file_path: &str) -> AppResult<FileDiff> {
    let repository = repo::open_repository(worktree_path)?;
    let stash = stash_commit(&repository, index)?;
    let tree = stash.tree()?;
    let parent_tree = parent_tree(&stash);

    let mut options = DiffOptions::new();
    options.pathspec(file_path);
    let diff = repository.diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), Some(&mut options))?;
    if diff.deltas().len() > 0 {
        return collect_one(diff, file_path);
    }

    // 未跟踪文件只存在于 stash 的第三个父提交里
    if let Some(untracked_tree) = stash_untracked_tree(&stash) {
        let mut untracked_options = DiffOptions::new();
        untracked_options.pathspec(file_path);
        let untracked_diff =
            repository.diff_tree_to_tree(None, Some(&untracked_tree), Some(&mut untracked_options))?;
        return collect_one(untracked_diff, file_path);
    }

    collect_one(diff, file_path)
}

fn find_commit<'repo>(
    repository: &'repo Repository,
    hash: &str,
) -> AppResult<git2::Commit<'repo>> {
    let oid = git2::Oid::from_str(hash)
        .map_err(|_| AppError::new("INVALID_COMMIT_HASH", format!("不是合法的提交 hash：{hash}")))?;
    repository
        .find_commit(oid)
        .map_err(|error| AppError::new("COMMIT_NOT_FOUND", format!("找不到该提交：{error}")))
}

fn stash_commit<'repo>(
    repository: &'repo Repository,
    index: usize,
) -> AppResult<git2::Commit<'repo>> {
    repository
        .revparse_single(&format!("stash@{{{index}}}"))
        .and_then(|object| object.peel_to_commit())
        .map_err(|error| {
            AppError::new("STASH_NOT_FOUND", format!("找不到 stash@{{{index}}}：{error}"))
        })
}

fn parent_tree<'repo>(commit: &git2::Commit<'repo>) -> Option<Tree<'repo>> {
    commit.parent(0).ok().and_then(|parent| parent.tree().ok())
}

fn head_tree(repository: &Repository) -> AppResult<Option<Tree<'_>>> {
    match repository.head() {
        Ok(head) => Ok(Some(head.peel_to_tree()?)),
        // 空仓库（unborn HEAD）没有树，按空树算
        Err(_) => Ok(None),
    }
}

fn delta_status_name(status: Delta) -> &'static str {
    match status {
        Delta::Added => "added",
        Delta::Deleted => "deleted",
        Delta::Modified => "modified",
        Delta::Renamed => "renamed",
        Delta::Copied => "copied",
        Delta::Typechange => "typechange",
        _ => "modified",
    }
}

#[derive(Default)]
struct Collected {
    hunks: Vec<DiffHunk>,
    current: Option<DiffHunk>,
    is_binary: bool,
    added: u32,
    deleted: u32,
    truncated: bool,
    line_count: usize,
}

/// 把 git2 的 Diff 摊平成前端可直接渲染的结构。
fn collect_one(diff: Diff<'_>, path: &str) -> AppResult<FileDiff> {
    let state = RefCell::new(Collected::default());
    let mut old_path: Option<String> = None;

    diff.foreach(
        &mut |delta, _progress| {
            if old_path.is_none()
                && matches!(delta.status(), Delta::Renamed | Delta::Copied)
            {
                old_path = delta
                    .old_file()
                    .path()
                    .map(|path| path.to_string_lossy().into_owned());
            }
            true
        },
        // binary 回调只会在真正遇到二进制差异时触发
        Some(&mut |_delta, _binary| {
            state.borrow_mut().is_binary = true;
            true
        }),
        Some(&mut |_delta, hunk| {
            let mut collected = state.borrow_mut();
            if let Some(finished) = collected.current.take() {
                collected.hunks.push(finished);
            }
            let header = String::from_utf8_lossy(hunk.header())
                .trim_end()
                .to_string();
            collected.current = Some(DiffHunk {
                header,
                lines: Vec::new(),
            });
            true
        }),
        Some(&mut |_delta, _hunk, line| {
            let mut collected = state.borrow_mut();
            if collected.is_binary || collected.truncated {
                return true;
            }

            collected.line_count += 1;
            if collected.line_count > MAX_DIFF_LINES {
                collected.truncated = true;
                return false;
            }

            let kind = match line.origin() {
                '+' => "add",
                '-' => "del",
                ' ' => "context",
                // 'F' / 'H' / '<' / '>' 等是文件级或二进制标记，不是正文
                _ => return true,
            };

            if kind == "add" {
                collected.added += 1;
            } else if kind == "del" {
                collected.deleted += 1;
            }

            if let Some(current) = collected.current.as_mut() {
                let content = String::from_utf8_lossy(line.content())
                    .trim_end_matches('\n')
                    .to_string();
                current.lines.push(DiffLine {
                    kind: kind.to_string(),
                    old_number: line.old_lineno(),
                    new_number: line.new_lineno(),
                    content,
                });
            }
            true
        }),
    )?;

    let mut collected = state.into_inner();
    if let Some(last) = collected.current.take() {
        collected.hunks.push(last);
    }

    Ok(FileDiff {
        path: path.to_string(),
        old_path,
        hunks: collected.hunks,
        is_binary: collected.is_binary,
        added: collected.added,
        deleted: collected.deleted,
        truncated: collected.truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::actions;
    use crate::git::testkit::{self, Sandbox};

    fn path_of(repo: &std::path::Path) -> String {
        repo.to_string_lossy().into_owned()
    }

    #[test]
    fn stash_lists_untracked_files() {
        let sandbox = Sandbox::new("status-stash-untracked");
        let repo = sandbox.repo_with_commit("README.md", "hello\n");
        testkit::write(&repo, "draft.txt", "草稿内容\n");
        testkit::git(&repo, &["stash", "push", "--include-untracked", "-m", "草稿"]);

        let path = path_of(&repo);
        let listed = stash_files(&path, 0).expect("读取贮藏文件");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].path, "draft.txt");
        assert_eq!(listed[0].status, "untracked");

        let diff = stash_file_diff(&path, 0, "draft.txt").expect("读取贮藏 Diff");
        assert_eq!(diff.added, 1);
        assert_eq!(diff.hunks.len(), 1);
    }

    #[test]
    fn workspace_status_splits_staged_and_worktree_changes() {
        let sandbox = Sandbox::new("status-split");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        testkit::write(&repo, "a.txt", "one\ntwo\n");
        testkit::write(&repo, "b.txt", "untracked\n");

        let path = path_of(&repo);
        let files = workspace_status(&path).expect("读取状态");
        assert!(files
            .iter()
            .any(|file| file.path == "a.txt" && file.status == "modified" && !file.staged));
        assert!(files
            .iter()
            .any(|file| file.path == "b.txt" && file.status == "untracked" && !file.staged));
        assert!(!files.iter().any(|file| file.staged));

        // 暂存后继续修改：同一个文件应该同时出现在两侧
        actions::stage_file(&path, "a.txt").expect("暂存 a.txt");
        testkit::write(&repo, "a.txt", "one\ntwo\nthree\n");

        let files = workspace_status(&path).expect("读取状态");
        let staged: Vec<_> = files
            .iter()
            .filter(|file| file.path == "a.txt" && file.staged)
            .collect();
        let unstaged: Vec<_> = files
            .iter()
            .filter(|file| file.path == "a.txt" && !file.staged)
            .collect();
        assert_eq!(staged.len(), 1);
        assert_eq!(unstaged.len(), 1);
        // 暂存区排在前面
        assert!(files.first().map(|file| file.staged).unwrap_or(false));
    }

    #[test]
    fn file_diff_reports_hunks_line_numbers_and_counts() {
        let sandbox = Sandbox::new("diff-hunks");
        let repo = sandbox.repo_with_commit("a.txt", "line1\nline2\n");
        testkit::write(&repo, "a.txt", "line1\nline2 changed\nline3\n");

        let diff = file_diff(&path_of(&repo), "a.txt", false).expect("读取 diff");
        assert!(!diff.is_binary);
        assert!(!diff.hunks.is_empty());
        assert!(diff.hunks[0].header.starts_with("@@"));
        assert!(diff.hunks[0].lines.iter().any(|line| line.kind == "add"));
        assert!(diff.hunks[0].lines.iter().any(|line| line.kind == "del"));
        assert!(diff.hunks[0]
            .lines
            .iter()
            .any(|line| line.old_number.is_some() && line.new_number.is_some()));
        assert_eq!(diff.added, 2);
        assert_eq!(diff.deleted, 1);
    }

    #[test]
    fn untracked_file_diff_contains_its_content() {
        let sandbox = Sandbox::new("diff-untracked");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        testkit::write(&repo, "new.txt", "hello\nworld\n");

        let diff = file_diff(&path_of(&repo), "new.txt", false).expect("读取未跟踪文件 diff");
        assert_eq!(diff.added, 2);
        let contents: Vec<_> = diff
            .hunks
            .iter()
            .flat_map(|hunk| hunk.lines.iter())
            .map(|line| line.content.as_str())
            .collect();
        assert!(contents.contains(&"hello"));
        assert!(contents.contains(&"world"));
    }

    #[test]
    fn commit_files_and_diff_describe_the_change() {
        let sandbox = Sandbox::new("commit-files");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        testkit::write(&repo, "b.txt", "b\n");
        let head = testkit::commit_all(&repo, "add b");
        let path = path_of(&repo);

        let files = commit_files(&path, &head).expect("读取提交文件");
        assert!(files
            .iter()
            .any(|file| file.path == "b.txt" && file.status == "added" && file.added == 1));

        let diff = commit_file_diff(&path, &head, "b.txt").expect("读取提交 diff");
        assert!(diff
            .hunks
            .iter()
            .flat_map(|hunk| hunk.lines.iter())
            .any(|line| line.kind == "add" && line.content == "b"));
    }

    #[test]
    fn stash_roundtrip_lists_files_and_restores_content() {
        let sandbox = Sandbox::new("stash");
        let repo = sandbox.repo_with_commit("a.txt", "one\n");
        testkit::write(&repo, "a.txt", "one changed\n");
        let path = path_of(&repo);

        actions::stash_save(&path, Some("phase4 wip")).expect("创建贮藏");
        let items = stashes(&path).expect("读取贮藏");
        assert_eq!(items.len(), 1);
        assert!(items[0].message.contains("phase4 wip"));
        assert_eq!(testkit::read(&repo, "a.txt"), "one\n");

        let files = stash_files(&path, 0).expect("读取贮藏文件");
        assert!(files.iter().any(|file| file.path == "a.txt"));
        let diff = stash_file_diff(&path, 0, "a.txt").expect("读取贮藏 diff");
        assert!(diff.added >= 1);

        actions::stash_apply(&path, 0).expect("应用贮藏");
        assert_eq!(testkit::read(&repo, "a.txt"), "one changed\n");

        actions::stash_drop(&path, 0).expect("丢弃贮藏");
        assert!(stashes(&path).expect("读取贮藏").is_empty());
    }
}
