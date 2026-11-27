use std::path::Path;

use git2::{BranchType, Oid, Repository};

use crate::error::{AppError, AppResult};
use crate::models::{BranchInfo, BranchList, RepoInfo};

/// 打开仓库。`Repository::open` 会向上逐级发现 `.git`，
/// 行为等价于 `git -C <path> rev-parse --show-toplevel`。
pub(crate) fn open_repository(path: &str) -> AppResult<Repository> {
    let target = Path::new(path);
    if !target.exists() {
        return Err(AppError::path_not_found(path));
    }

    Repository::open(target).map_err(|error| AppError::not_a_repository(path, &error.to_string()))
}

fn short_oid(oid: &Oid) -> String {
    let full = oid.to_string();
    full.chars().take(7).collect()
}

/// 返回 (分支短名, 是否游离头)。空仓库的 HEAD 指向尚未出生的分支，也要能读出来。
fn resolve_head(repo: &Repository) -> (Option<String>, bool) {
    match repo.head() {
        Ok(head) if head.is_branch() => (head.shorthand().map(str::to_string), false),
        Ok(_) => (None, true),
        Err(_) => {
            let unborn = repo
                .find_reference("HEAD")
                .ok()
                .and_then(|reference| reference.symbolic_target().map(str::to_string))
                .map(|target| target.trim_start_matches("refs/heads/").to_string());
            (unborn, false)
        }
    }
}

/// 仓库名取 common dir 的父目录名：主工作区是 `<repo>/.git`，
/// 关联 worktree 是 `<repo>/.git/worktrees/<name>`，两者都能还原出 `<repo>`。
fn repo_name(repo: &Repository, fallback: &Path) -> String {
    repo.commondir()
        .parent()
        .and_then(Path::file_name)
        .map(|name| name.to_string_lossy().into_owned())
        .filter(|name| !name.is_empty())
        .or_else(|| {
            fallback
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
        })
        .unwrap_or_else(|| "repository".to_string())
}

/// 5.1 `open_repo(path) -> RepoInfo`
pub fn open(path: &str) -> AppResult<RepoInfo> {
    let repo = open_repository(path)?;

    let workdir = repo
        .workdir()
        .ok_or_else(|| AppError::new("BARE_REPOSITORY", "暂不支持 bare 仓库：它没有工作区可以浏览"))?;
    let workdir = workdir
        .canonicalize()
        .unwrap_or_else(|_| workdir.to_path_buf());

    let (current_branch, is_detached) = resolve_head(&repo);
    let head_short_hash = repo
        .head()
        .ok()
        .and_then(|head| head.peel_to_commit().ok())
        .map(|commit| short_oid(&commit.id()));

    Ok(RepoInfo {
        root_path: workdir.to_string_lossy().into_owned(),
        name: repo_name(&repo, &workdir),
        current_branch,
        head_short_hash,
        is_detached,
        is_bare: repo.is_bare(),
    })
}

/// 5.2 `get_branches(worktree_path) -> BranchList`
///
/// 读操作走 git2（技术方案 2）。标签一并返回，避免左栏再发一次 IPC。
pub fn branches(path: &str) -> AppResult<BranchList> {
    let repo = open_repository(path)?;
    let mut list = BranchList::default();

    for entry in repo.branches(None)? {
        let (branch, branch_type) = entry?;
        let Some(name) = branch.name().ok().flatten().map(str::to_string) else {
            continue;
        };

        let reference = branch.get();
        let target = reference
            .target()
            .or_else(|| reference.resolve().ok().and_then(|resolved| resolved.target()));

        let info = BranchInfo {
            name,
            full_name: reference.name().unwrap_or_default().to_string(),
            is_head: branch.is_head(),
            target: target.map(|oid| short_oid(&oid)).unwrap_or_default(),
            upstream: branch
                .upstream()
                .ok()
                .and_then(|upstream| upstream.name().ok().flatten().map(str::to_string)),
        };

        match branch_type {
            BranchType::Local => list.local.push(info),
            BranchType::Remote => list.remote.push(info),
        }
    }

    // 当前分支置顶，其余按名称排序，左栏顺序稳定。
    list.local
        .sort_by(|a, b| b.is_head.cmp(&a.is_head).then_with(|| a.name.cmp(&b.name)));
    list.remote.sort_by(|a, b| a.name.cmp(&b.name));

    if let Ok(tag_names) = repo.tag_names(None) {
        list.tags = tag_names.iter().flatten().map(str::to_string).collect();
        list.tags.sort();
    }

    Ok(list)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::{branches, open};
    use crate::git::worktree;

    static COUNTER: AtomicU32 = AtomicU32::new(0);

    /// 每个测试一个独立临时目录，Drop 时清理，避免污染用户环境。
    struct Sandbox {
        root: PathBuf,
    }

    impl Sandbox {
        fn new() -> Self {
            let id = COUNTER.fetch_add(1, Ordering::SeqCst);
            let root = std::env::temp_dir()
                .join(format!("bonsaiyuan-test-{}-{id}", std::process::id()));
            fs::create_dir_all(&root).expect("创建临时目录");
            Self { root }
        }

        fn path(&self) -> &Path {
            &self.root
        }

        /// 用系统 Git 造测试仓库：写操作本就该走 CLI，这里正好复用同一条路径。
        fn git(&self, cwd: &Path, args: &[&str]) -> String {
            let output = Command::new("git")
                .arg("-C")
                .arg(cwd)
                .args(args)
                .output()
                .expect("系统 Git 不可用");
            assert!(
                output.status.success(),
                "git {:?} 失败：{}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8_lossy(&output.stdout).into_owned()
        }
    }

    impl Drop for Sandbox {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn init_repo(sandbox: &Sandbox) -> PathBuf {
        let repo = sandbox.path().join("demo-repo");
        fs::create_dir_all(&repo).expect("创建仓库目录");
        sandbox.git(&repo, &["init", "-b", "main"]);
        sandbox.git(&repo, &["config", "user.email", "test@bonsaiyuan.dev"]);
        sandbox.git(&repo, &["config", "user.name", "BonsaiYuAn Test"]);
        fs::write(repo.join("README.md"), "# demo\n").expect("写文件");
        sandbox.git(&repo, &["add", "README.md"]);
        sandbox.git(&repo, &["commit", "-m", "chore: init"]);
        repo
    }

    #[test]
    fn opens_repo_and_reads_branches() {
        let sandbox = Sandbox::new();
        let repo_path = init_repo(&sandbox);

        let info = open(repo_path.to_str().unwrap()).unwrap();
        assert_eq!(info.name, "demo-repo");
        assert_eq!(info.current_branch.as_deref(), Some("main"));
        assert!(!info.is_detached);
        assert!(!info.is_bare);
        assert_eq!(info.head_short_hash.as_deref().map(str::len), Some(7));

        let list = branches(repo_path.to_str().unwrap()).unwrap();
        let main = list
            .local
            .iter()
            .find(|branch| branch.name == "main")
            .expect("main 分支应存在");
        assert!(main.is_head);
        assert_eq!(main.full_name, "refs/heads/main");
        assert_eq!(main.target.len(), 7);
    }

    #[test]
    fn lists_worktrees_created_by_cli() {
        let sandbox = Sandbox::new();
        let repo_path = init_repo(&sandbox);
        let worktree_path = sandbox.path().join("demo-feature");
        sandbox.git(
            &repo_path,
            &[
                "worktree",
                "add",
                "-b",
                "feature/login",
                worktree_path.to_str().unwrap(),
            ],
        );

        let worktrees = worktree::list(repo_path.to_str().unwrap()).unwrap();
        assert_eq!(worktrees.len(), 2);
        assert!(worktrees[0].is_main, "porcelain 第一块必须是主工作区");
        assert_eq!(worktrees[0].branch.as_deref(), Some("main"));

        let feature = worktrees
            .iter()
            .find(|worktree| !worktree.is_main)
            .expect("feature worktree 应存在");
        assert_eq!(feature.branch.as_deref(), Some("feature/login"));
        assert_eq!(feature.short_head.len(), 7);
        assert!(!feature.is_locked);

        let list = branches(worktree_path.to_str().unwrap()).unwrap();
        assert!(list.local.iter().any(|branch| branch.name == "feature/login"));
    }

    #[test]
    fn reports_unborn_head_on_empty_repo() {
        let sandbox = Sandbox::new();
        let repo = sandbox.path().join("empty");
        fs::create_dir_all(&repo).expect("创建空仓库目录");
        sandbox.git(&repo, &["init", "-b", "trunk"]);

        let info = open(repo.to_str().unwrap()).unwrap();
        assert_eq!(info.current_branch.as_deref(), Some("trunk"));
        assert!(info.head_short_hash.is_none(), "空仓库没有提交");
    }

    #[test]
    fn rejects_missing_path() {
        let sandbox = Sandbox::new();
        let missing = sandbox.path().join("nope");

        let error = open(missing.to_str().unwrap()).unwrap_err();
        assert_eq!(error.code, "PATH_NOT_FOUND");
    }

    #[test]
    fn rejects_directory_outside_any_repo() {
        let sandbox = Sandbox::new();

        let error = open(sandbox.path().to_str().unwrap()).unwrap_err();
        assert_eq!(error.code, "NOT_A_REPOSITORY");
    }
}
