use std::path::{Path, PathBuf};

use git2::{BranchType, Repository};

use crate::error::{AppError, AppResult};
use crate::git::{cli, repo};
use crate::models::{RepoInfo, WorktreeInfo};

/// 三种创建模式，与前端 `WorktreeMode` 一一对应（技术方案 4.2.1）。
pub const MODE_EXISTING: &str = "existing";
pub const MODE_NEW_BRANCH: &str = "new";
pub const MODE_DETACHED: &str = "detached";

/// 脏工作区只回传前若干行，避免把上千行 status 塞进一个 notification。
const DIRTY_PREVIEW_LINES: usize = 20;

/// 5.1 `get_worktrees(repo_path) -> WorktreeInfo[]`
///
/// 按技术方案 4.2.1，worktree 一律通过 `git worktree list --porcelain` 读取，
/// 不经过 libgit2：porcelain 输出稳定、字段齐全，且与 CLI 写操作的语义完全一致。
pub fn list(repo_path: &str) -> AppResult<Vec<WorktreeInfo>> {
    let stdout = cli::run(Path::new(repo_path), &["worktree", "list", "--porcelain"])?;
    let mut worktrees = parse_porcelain(&stdout);
    for entry in worktrees.iter_mut() {
        entry.created_at = creation_stamp(entry);
    }
    Ok(worktrees)
}

/// git 不保存 worktree 的创建时间，这里取管理目录 `.git/worktrees/<name>` 的
/// birthtime（macOS 有），拿不到时退化为 mtime；主工作区返回 0，由前端固定排第一。
fn creation_stamp(entry: &WorktreeInfo) -> i64 {
    if entry.is_main {
        return 0;
    }
    let Ok(git_dir) = cli::run(
        Path::new(&entry.path),
        &["rev-parse", "--absolute-git-dir"],
    ) else {
        return 0;
    };
    let path = Path::new(git_dir.trim());
    let stamp = std::fs::metadata(path)
        .ok()
        .and_then(|meta| meta.created().or_else(|_| meta.modified()).ok())
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0);
    stamp
}

/// 解析 porcelain 输出。每个 worktree 是一个空行分隔的块：
///
/// ```text
/// worktree /path/to/wt
/// HEAD 1a2b3c...
/// branch refs/heads/feature-x
///
/// ```
///
/// 可选行：`bare`、`detached`、`locked [reason]`、`prunable [reason]`。
fn parse_porcelain(output: &str) -> Vec<WorktreeInfo> {
    let mut worktrees: Vec<WorktreeInfo> = Vec::new();
    let mut current: Option<WorktreeInfo> = None;

    for line in output.lines() {
        if line.trim().is_empty() {
            if let Some(worktree) = current.take() {
                worktrees.push(worktree);
            }
            continue;
        }

        if let Some(path) = line.strip_prefix("worktree ") {
            if let Some(worktree) = current.take() {
                worktrees.push(worktree);
            }
            current = Some(WorktreeInfo {
                path: path.to_string(),
                head: String::new(),
                short_head: String::new(),
                branch: None,
                is_bare: false,
                is_detached: false,
                is_locked: false,
                // porcelain 的第一块恒为主工作区
                is_main: worktrees.is_empty(),
                created_at: 0,
            });
            continue;
        }

        let Some(worktree) = current.as_mut() else {
            continue;
        };

        if let Some(head) = line.strip_prefix("HEAD ") {
            worktree.head = head.to_string();
            worktree.short_head = head.chars().take(7).collect();
            continue;
        }

        if let Some(branch) = line.strip_prefix("branch ") {
            worktree.branch = Some(branch.trim_start_matches("refs/heads/").to_string());
            continue;
        }

        if line == "bare" {
            worktree.is_bare = true;
        } else if line == "detached" {
            worktree.is_detached = true;
        } else if line == "locked" || line.starts_with("locked ") {
            worktree.is_locked = true;
        }
    }

    if let Some(worktree) = current.take() {
        worktrees.push(worktree);
    }

    worktrees
}

// ---------- 写操作（系统 Git CLI） ----------

fn blank(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|item| !item.is_empty())
}

fn require<'a>(value: Option<&'a str>, code: &str, message: &str) -> AppResult<&'a str> {
    blank(value).ok_or_else(|| AppError::new(code, message))
}

/// 用于比较的规范化路径：能 canonicalize 就 canonicalize；
/// 目标已经不存在时（例如幽灵 worktree），退而 canonicalize 父目录再拼回文件名，
/// 否则 macOS 的 `/var` ↔ `/private/var` 这类软链接会让两条路径永远不相等。
fn canonical_for_compare(path: &str) -> PathBuf {
    let path = Path::new(path);
    if let Ok(canonical) = path.canonicalize() {
        return canonical;
    }
    if let (Some(parent), Some(name)) = (path.parent(), path.file_name()) {
        if let Ok(parent) = parent.canonicalize() {
            return parent.join(name);
        }
    }
    path.to_path_buf()
}

/// 同一路径的宽松比较：porcelain 给的是绝对路径，前端传回来的可能带 `..` 或软链接。
fn same_path(left: &str, right: &str) -> bool {
    left == right || canonical_for_compare(left) == canonical_for_compare(right)
}

/// 目标路径必须是绝对路径、父目录必须已存在、自身必须尚不存在。
/// 这里不做"自动创建父目录"的体贴：路径多半是推导出来的，猜错时静默建目录更难排查。
fn normalize_target(raw: &str) -> AppResult<PathBuf> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err(AppError::new("INVALID_ARGUMENT", "目标路径不能为空"));
    }

    let path = PathBuf::from(raw);
    if !path.is_absolute() {
        return Err(
            AppError::new("INVALID_ARGUMENT", "目标路径必须是绝对路径").with_detail(raw.to_string())
        );
    }

    let parent = path
        .parent()
        .ok_or_else(|| AppError::new("INVALID_ARGUMENT", "目标路径缺少父目录"))?;
    let parent = parent.canonicalize().map_err(|_| {
        AppError::new(
            "PATH_NOT_FOUND",
            format!("目标目录的父目录不存在：{}", parent.display()),
        )
    })?;
    let name = path
        .file_name()
        .ok_or_else(|| AppError::new("INVALID_ARGUMENT", "目标路径缺少目录名"))?;

    Ok(parent.join(name))
}

fn ensure_target_available(target: &Path) -> AppResult<()> {
    if target.exists() {
        return Err(AppError::new(
            "WORKTREE_PATH_EXISTS",
            format!("目标目录已存在：{}", target.display()),
        )
        .with_detail("请换一个路径，或先手动删除该目录后再试"));
    }
    Ok(())
}

fn branch_exists(repo: &Repository, name: &str) -> bool {
    repo.find_branch(name, BranchType::Local).is_ok()
}

fn ensure_branch_exists(repo: &Repository, name: &str) -> AppResult<()> {
    if branch_exists(repo, name) {
        Ok(())
    } else {
        Err(AppError::new("BRANCH_NOT_FOUND", format!("分支 {name} 不存在"))
            .with_detail("刷新左栏分支列表后重新选择"))
    }
}

fn resolve_rev(repo: &Repository, rev: &str) -> AppResult<()> {
    repo.revparse_single(rev).map(|_| ()).map_err(|error| {
        AppError::new("REF_NOT_FOUND", format!("无法解析起点：{rev}"))
            .with_detail(error.message().to_string())
    })
}

/// 一个分支同一时间只能被一个工作区检出，Git 自身也有这条约束。
/// 提前判定是为了给出"被谁占用了"这种可操作的信息，而不是让 CLI 抛英文原文。
fn ensure_branch_free(
    worktrees: &[WorktreeInfo],
    branch: &str,
    exclude_path: Option<&str>,
) -> AppResult<()> {
    let owner = worktrees.iter().find(|worktree| {
        worktree.branch.as_deref() == Some(branch)
            && exclude_path.is_none_or(|path| !same_path(&worktree.path, path))
    });

    match owner {
        Some(worktree) => Err(AppError::new(
            "WORKTREE_BRANCH_IN_USE",
            format!("分支 {branch} 已被工作区 {} 检出", worktree.path),
        )
        .with_detail("一个分支同一时间只能在一个工作区里检出")),
        None => Ok(()),
    }
}

fn validate_branch_name(name: &str) -> AppResult<()> {
    if name.is_empty() {
        return Err(AppError::new("INVALID_BRANCH_NAME", "分支名不能为空"));
    }
    if !git2::Reference::is_valid_name(&format!("refs/heads/{name}")) {
        return Err(AppError::new(
            "INVALID_BRANCH_NAME",
            format!("分支名不合法：{name}"),
        )
        .with_detail("不能包含空格、..、~、^、:、?、*、[、\\ 等字符，也不能以 / 结尾"));
    }
    Ok(())
}

fn remap(error: AppError, code: &str, message: impl Into<String>) -> AppError {
    let detail = error.detail.unwrap_or(error.message);
    AppError::new(code, message).with_detail(detail)
}

fn map_create_error(error: AppError) -> AppError {
    let probe = error.message.to_lowercase();
    let (code, message) = if probe.contains("already used by worktree") {
        ("WORKTREE_BRANCH_IN_USE", "这个分支已经被另一个工作区检出")
    } else if probe.contains("already exists") || probe.contains("could not create") {
        ("WORKTREE_PATH_EXISTS", "目标目录已存在或无法创建")
    } else if probe.contains("not a valid branch name") {
        ("INVALID_BRANCH_NAME", "分支名不合法")
    } else if probe.contains("invalid reference") {
        ("REF_NOT_FOUND", "找不到指定的分支或提交")
    } else {
        return error;
    };
    remap(error, code, message)
}

fn map_remove_error(error: AppError) -> AppError {
    let probe = error.message.to_lowercase();
    let (code, message) = if probe.contains("contains modified or untracked files") {
        ("WORKTREE_DIRTY", "工作区还有未提交的改动，无法直接删除")
    } else if probe.contains("is locked") {
        ("WORKTREE_LOCKED", "工作区已被锁定，无法直接删除")
    } else if probe.contains("is a main working tree") {
        ("WORKTREE_IS_MAIN", "主工作区不能删除")
    } else if probe.contains("is not a working tree") || probe.contains("does not exist") {
        ("WORKTREE_NOT_FOUND", "这个工作区已经不存在了")
    } else {
        return error;
    };
    remap(error, code, message)
}

fn map_checkout_error(error: AppError) -> AppError {
    let probe = error.message.to_lowercase();
    let (code, message) = if probe.contains("would be overwritten by checkout")
        || probe.contains("your local changes")
    {
        ("CHECKOUT_CONFLICT", "本地改动会被 checkout 覆盖，请先提交或丢弃")
    } else if probe.contains("already used by worktree") {
        ("WORKTREE_BRANCH_IN_USE", "这个分支已经被另一个工作区检出")
    } else if probe.contains("did not match any file") || probe.contains("pathspec") {
        ("BRANCH_NOT_FOUND", "找不到指定的分支")
    } else {
        return error;
    };
    remap(error, code, message)
}

/// `create_worktree`：三种模式共用一条前置校验流水线
/// （路径可用 → 分支存在 / 名称合法 / 起点可解析 → 分支未被占用），再拼 CLI 参数。
///
/// 状态机上的关键约定：
/// - 已有分支模式不移动分支指针，只增加一个检出点；
/// - 新分支模式一律从 `start_point`（默认 HEAD）创建，不隐式追踪远程分支；
/// - 游离头模式只读不写分支，适合临时查看历史。
pub fn create(
    repo_path: &str,
    target: &str,
    mode: &str,
    branch: Option<&str>,
    new_branch: Option<&str>,
    start_point: Option<&str>,
) -> AppResult<WorktreeInfo> {
    let repository = repo::open_repository(repo_path)?;
    let target = normalize_target(target)?;
    ensure_target_available(&target)?;
    let worktrees = list(repo_path)?;

    let mut args: Vec<String> = vec!["worktree".into(), "add".into()];
    match mode {
        MODE_EXISTING => {
            let branch = require(branch, "BRANCH_REQUIRED", "请选择一个要检出的分支")?;
            ensure_branch_exists(&repository, branch)?;
            ensure_branch_free(&worktrees, branch, None)?;
            args.push(target.to_string_lossy().into_owned());
            args.push(branch.to_string());
        }
        MODE_NEW_BRANCH => {
            let new_branch = require(new_branch, "BRANCH_REQUIRED", "请填写新分支名")?;
            validate_branch_name(new_branch)?;
            if branch_exists(&repository, new_branch) {
                return Err(AppError::new(
                    "BRANCH_ALREADY_EXISTS",
                    format!("分支 {new_branch} 已存在"),
                )
                .with_detail("换个名字，或改用「已有分支」模式"));
            }

            let start = blank(start_point).unwrap_or("HEAD");
            resolve_rev(&repository, start)?;
            args.push("-b".into());
            args.push(new_branch.to_string());
            args.push(target.to_string_lossy().into_owned());
            args.push(start.to_string());
        }
        MODE_DETACHED => {
            let rev = blank(branch).or(blank(start_point)).unwrap_or("HEAD");
            resolve_rev(&repository, rev)?;
            args.push("--detach".into());
            args.push(target.to_string_lossy().into_owned());
            args.push(rev.to_string());
        }
        other => {
            return Err(
                AppError::new("INVALID_ARGUMENT", format!("未知的创建模式：{other}"))
                    .with_detail("mode 只接受 existing / new / detached"),
            );
        }
    }

    let cli_args: Vec<&str> = args.iter().map(String::as_str).collect();
    cli::run(Path::new(repo_path), &cli_args).map_err(map_create_error)?;

    let target_display = target.to_string_lossy().into_owned();
    list(repo_path)?
        .into_iter()
        .find(|worktree| same_path(&worktree.path, &target_display))
        .ok_or_else(|| {
            AppError::new("WORKTREE_NOT_FOUND", "worktree 已创建，但没能从列表里读回它")
                .with_detail(target_display)
        })
}

/// `remove_worktree`：先判定能不能删，再决定是否 `--force`。
///
/// 防呆策略（与前端确认弹窗配合）：
/// 1. 主工作区：直接拒绝；
/// 2. 目录已消失但仍有登记（幽灵 worktree）：`worktree prune` 后按成功返回；
/// 3. 锁定：需要 force；
/// 4. 脏工作区：不带 force 时返回 `WORKTREE_DIRTY` 并附改动预览，由前端二次确认；
/// 5. 删除成功后返回刷新过的列表，前端无需再发一次请求。
pub fn remove(repo_path: &str, path: &str, force: bool) -> AppResult<Vec<WorktreeInfo>> {
    let worktrees = list(repo_path)?;
    let target = worktrees
        .iter()
        .find(|worktree| same_path(&worktree.path, path))
        .ok_or_else(|| {
            AppError::new("WORKTREE_NOT_FOUND", format!("没有找到工作区：{path}"))
                .with_detail("刷新列表后重试")
        })?;

    if target.is_main {
        return Err(AppError::new("WORKTREE_IS_MAIN", "主工作区不能删除")
            .with_detail("主工作区就是仓库本身，删除它会丢掉整个仓库"));
    }

    // 目录被手工删掉、但 .git/worktrees 里还留着登记：prune 一下就干净了。
    if !Path::new(&target.path).exists() {
        cli::run(Path::new(repo_path), &["worktree", "prune"])?;
        return list(repo_path);
    }

    if target.is_locked && !force {
        return Err(
            AppError::new("WORKTREE_LOCKED", format!("工作区 {} 已被锁定", target.path))
                .with_detail("锁定通常意味着有人正在其中操作，确认不再需要后可强制删除"),
        );
    }

    let status = cli::run(Path::new(&target.path), &["status", "--porcelain"])?;
    let dirty: Vec<&str> = status
        .lines()
        .map(str::trim_end)
        .filter(|line| !line.is_empty())
        .collect();

    if !dirty.is_empty() && !force {
        let mut detail = dirty
            .iter()
            .take(DIRTY_PREVIEW_LINES)
            .copied()
            .collect::<Vec<_>>()
            .join("\n");
        if dirty.len() > DIRTY_PREVIEW_LINES {
            detail.push_str(&format!("\n… 共 {} 处改动", dirty.len()));
        }
        return Err(AppError::new(
            "WORKTREE_DIRTY",
            format!("工作区 {} 还有未提交的改动", target.path),
        )
        .with_detail(detail));
    }

    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
        // 锁定状态需要两次 --force，与 Git 自身的提示一致。
        if target.is_locked {
            args.push("--force");
        }
    }
    args.push(target.path.as_str());
    cli::run(Path::new(repo_path), &args).map_err(map_remove_error)?;

    list(repo_path)
}

/// `checkout_branch`：只允许切到"本地已有、且未被别的工作区检出"的分支。
/// 切完返回最新的 RepoInfo，前端据此更新当前分支与 HEAD。
pub fn checkout(worktree_path: &str, branch: &str) -> AppResult<RepoInfo> {
    let repository = repo::open_repository(worktree_path)?;
    let branch = branch.trim();
    ensure_branch_exists(&repository, branch)?;

    let worktrees = list(worktree_path)?;
    ensure_branch_free(&worktrees, branch, Some(worktree_path))?;

    // 除主工作区外，已绑定分支的工作区不允许切换分支（产品约束，非 Git 限制）。
    if let Some(entry) = worktrees
        .iter()
        .find(|worktree| same_path(&worktree.path, worktree_path))
    {
        if !entry.is_main {
            return Err(AppError::new(
                "WORKTREE_CANNOT_SWITCH",
                "non-main worktrees cannot switch branches",
            )
            .with_detail(worktree_path));
        }
    }

    let current = worktrees
        .iter()
        .find(|worktree| same_path(&worktree.path, worktree_path))
        .and_then(|worktree| worktree.branch.clone());
    if current.as_deref() == Some(branch) {
        return repo::open(worktree_path);
    }

    cli::run(Path::new(worktree_path), &["checkout", branch]).map_err(map_checkout_error)?;
    repo::open(worktree_path)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::{checkout, create, list, remove};

    static COUNTER: AtomicU32 = AtomicU32::new(0);

    /// 每个测试一个沙箱：`<sandbox>/repo` 是主仓库，worktree 平铺在 `<sandbox>/` 下。
    struct Fixture {
        root: PathBuf,
        repo: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let id = COUNTER.fetch_add(1, Ordering::SeqCst);
            let root = std::env::temp_dir().join(format!(
                "yuanbonsai-worktree-{}-{id}",
                std::process::id()
            ));
            fs::create_dir_all(&root).expect("创建沙箱目录");
            let repo = root.join("repo");
            fs::create_dir_all(&repo).expect("创建仓库目录");

            let fixture = Self { root, repo };
            fixture.git(&fixture.repo, &["init", "-b", "main"]);
            fixture.git(&fixture.repo, &["config", "user.email", "test@yuanbonsai.dev"]);
            fixture.git(&fixture.repo, &["config", "user.name", "YuAnBonsai Test"]);
            fs::write(fixture.repo.join("README.md"), "# demo\n").expect("写 README");
            fixture.git(&fixture.repo, &["add", "README.md"]);
            fixture.git(&fixture.repo, &["commit", "-m", "chore: init"]);
            fixture.git(&fixture.repo, &["branch", "feature/ui"]);
            fixture.git(&fixture.repo, &["branch", "feature/docs"]);
            fixture
        }

        fn git(&self, cwd: &Path, args: &[&str]) {
            let output = Command::new("git")
                .env("LC_ALL", "C")
                .arg("-C")
                .arg(cwd)
                .args(args)
                .output()
                .expect("执行 git");
            assert!(
                output.status.success(),
                "git {:?} 失败：{}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
        }

        fn repo(&self) -> String {
            self.repo.to_str().unwrap().to_string()
        }

        fn worktree(&self, name: &str) -> String {
            self.root.join(name).to_str().unwrap().to_string()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = Command::new("git")
                .env("LC_ALL", "C")
                .arg("-C")
                .arg(&self.repo)
                .args(["worktree", "prune"])
                .output();
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn creates_worktree_on_existing_branch() {
        let fixture = Fixture::new();
        let target = fixture.worktree("wt-ui");

        let info = create(
            &fixture.repo(),
            &target,
            "existing",
            Some("feature/ui"),
            None,
            None,
        )
        .expect("应在已有分支上创建 worktree");

        assert_eq!(info.branch.as_deref(), Some("feature/ui"));
        assert!(!info.is_main);
        assert!(Path::new(&info.path).exists());
        assert_eq!(list(&fixture.repo()).unwrap().len(), 2);
    }

    #[test]
    fn creates_worktree_with_new_branch_from_start_point() {
        let fixture = Fixture::new();
        let target = fixture.worktree("wt-docs");

        let info = create(
            &fixture.repo(),
            &target,
            "new",
            None,
            Some("feature/docs-site"),
            Some("main"),
        )
        .expect("应新建分支并检出");

        assert_eq!(info.branch.as_deref(), Some("feature/docs-site"));
        let branches = list(&fixture.repo()).unwrap();
        assert_eq!(branches.len(), 2);
    }

    #[test]
    fn creates_detached_worktree() {
        let fixture = Fixture::new();
        let target = fixture.worktree("wt-inspect");

        let info = create(
            &fixture.repo(),
            &target,
            "detached",
            Some("main"),
            None,
            None,
        )
        .expect("应创建游离头 worktree");

        assert!(info.is_detached);
        assert!(info.branch.is_none());
    }

    #[test]
    fn rejects_existing_target_directory() {
        let fixture = Fixture::new();
        let target = fixture.worktree("wt-occupied");
        fs::create_dir_all(&target).unwrap();

        let error = create(
            &fixture.repo(),
            &target,
            "existing",
            Some("feature/ui"),
            None,
            None,
        )
        .unwrap_err();
        assert_eq!(error.code, "WORKTREE_PATH_EXISTS");
    }

    #[test]
    fn rejects_branch_already_checked_out_elsewhere() {
        let fixture = Fixture::new();
        create(
            &fixture.repo(),
            &fixture.worktree("wt-ui"),
            "existing",
            Some("feature/ui"),
            None,
            None,
        )
        .unwrap();

        let error = create(
            &fixture.repo(),
            &fixture.worktree("wt-ui-2"),
            "existing",
            Some("feature/ui"),
            None,
            None,
        )
        .unwrap_err();

        assert_eq!(error.code, "WORKTREE_BRANCH_IN_USE");
        assert!(error.message.contains("feature/ui"));
    }

    #[test]
    fn rejects_unknown_branch() {
        let fixture = Fixture::new();
        let error = create(
            &fixture.repo(),
            &fixture.worktree("wt-missing"),
            "existing",
            Some("feature/ghost"),
            None,
            None,
        )
        .unwrap_err();
        assert_eq!(error.code, "BRANCH_NOT_FOUND");
    }

    #[test]
    fn rejects_existing_branch_name_when_creating_new_one() {
        let fixture = Fixture::new();
        let error = create(
            &fixture.repo(),
            &fixture.worktree("wt-dup"),
            "new",
            None,
            Some("main"),
            Some("main"),
        )
        .unwrap_err();
        assert_eq!(error.code, "BRANCH_ALREADY_EXISTS");
    }

    #[test]
    fn refuses_dirty_worktree_without_force_then_removes_with_force() {
        let fixture = Fixture::new();
        let target = fixture.worktree("wt-ui");
        create(
            &fixture.repo(),
            &target,
            "existing",
            Some("feature/ui"),
            None,
            None,
        )
        .unwrap();

        fs::write(Path::new(&target).join("notes.txt"), "wip\n").unwrap();
        let error = remove(&fixture.repo(), &target, false).unwrap_err();
        assert_eq!(error.code, "WORKTREE_DIRTY");
        assert!(
            error.detail.as_deref().unwrap_or_default().contains("notes.txt"),
            "脏文件应出现在 detail 里：{:?}",
            error.detail
        );

        let remaining = remove(&fixture.repo(), &target, true).expect("强制删除应成功");
        assert_eq!(remaining.len(), 1);
        assert!(!Path::new(&target).exists());
    }

    #[test]
    fn refuses_to_remove_main_worktree() {
        let fixture = Fixture::new();
        let error = remove(&fixture.repo(), &fixture.repo(), true).unwrap_err();
        assert_eq!(error.code, "WORKTREE_IS_MAIN");
    }

    #[test]
    fn prunes_worktree_whose_directory_vanished() {
        let fixture = Fixture::new();
        let target = fixture.worktree("wt-gone");
        create(
            &fixture.repo(),
            &target,
            "existing",
            Some("feature/ui"),
            None,
            None,
        )
        .unwrap();

        fs::remove_dir_all(&target).unwrap();
        let remaining = remove(&fixture.repo(), &target, false).expect("幽灵 worktree 应被清理");
        assert_eq!(remaining.len(), 1);
    }

    #[test]
    fn checkout_switches_to_free_branch() {
        let fixture = Fixture::new();
        let target = fixture.worktree("wt-ui");
        create(
            &fixture.repo(),
            &target,
            "existing",
            Some("feature/ui"),
            None,
            None,
        )
        .unwrap();

        // 非主工作区不允许切换分支（产品约束）。
        let error = checkout(&target, "feature/docs").unwrap_err();
        assert_eq!(error.code, "WORKTREE_CANNOT_SWITCH");

        // 主工作区里：main 已被自己占用，切过去直接返回当前状态。
        let info = checkout(&fixture.repo(), "main").expect("主工作区切到 main 应成功");
        assert_eq!(info.current_branch.as_deref(), Some("main"));

        // main 被主工作区占用后，其它工作区连独占检查都过不了。
        let error = checkout(&target, "main").unwrap_err();
        assert_eq!(error.code, "WORKTREE_BRANCH_IN_USE");
    }

    #[test]
    fn checkout_reports_conflict_when_local_changes_would_be_overwritten() {
        let fixture = Fixture::new();
        // feature/docs 修改 README，使其与 feature/ui 的 README 不同。
        fixture.git(&fixture.repo, &["checkout", "feature/docs"]);
        fs::write(fixture.repo.join("README.md"), "# docs\n").unwrap();
        fixture.git(&fixture.repo, &["commit", "-am", "docs: change readme"]);
        fixture.git(&fixture.repo, &["checkout", "main"]);

        let target = fixture.worktree("wt-ui");
        create(
            &fixture.repo(),
            &target,
            "existing",
            Some("feature/ui"),
            None,
            None,
        )
        .unwrap();

        // 在 worktree 里制造未提交改动，切到 feature/docs 时会被覆盖。
        fs::write(Path::new(&target).join("README.md"), "# local wip\n").unwrap();
        let error = checkout(&target, "feature/docs").unwrap_err();
        assert_eq!(error.code, "WORKTREE_CANNOT_SWITCH");

        // 主工作区里同样的改动会触发 Git 的覆盖检查。
        fs::write(fixture.repo.join("README.md"), "# main wip\n").unwrap();
        let error = checkout(&fixture.repo(), "feature/docs").unwrap_err();
        assert_eq!(error.code, "CHECKOUT_CONFLICT");
    }
}
