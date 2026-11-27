//! 测试用的小型 Git 仓库夹具。
//!
//! 这里的每次测试都会在系统临时目录里建一个真实仓库，用系统 git 造历史，
//! 而不是构造内存对象——Phase 2 的 Lane 测试已经证明，真实仓库才能暴露
//! porcelain 输出、unborn HEAD、路径规范化这类真实问题。

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};

static COUNTER: AtomicUsize = AtomicUsize::new(0);

/// 临时目录，Drop 时递归删除。
pub struct Sandbox {
    root: PathBuf,
}

impl Sandbox {
    pub fn new(name: &str) -> Self {
        let unique = COUNTER.fetch_add(1, Ordering::SeqCst);
        let root = std::env::temp_dir().join(format!(
            "bonsai-p4-{}-{}-{unique}",
            name,
            std::process::id()
        ));
        fs::create_dir_all(&root).expect("创建临时目录失败");
        Self { root }
    }

    #[allow(dead_code)]
    pub fn path(&self) -> &Path {
        &self.root
    }

    /// 在沙箱里建一个 `repo/` 并用 main 初始化。
    pub fn init_repo(&self) -> PathBuf {
        let repo = self.root.join("repo");
        fs::create_dir_all(&repo).expect("创建仓库目录失败");
        git(&repo, &["init", "-q", "-b", "main"]);
        git(&repo, &["config", "user.name", "Bonsai Test"]);
        git(&repo, &["config", "user.email", "test@bonsaiyuan.local"]);
        repo
    }

    /// 建仓库并写入 `file`，提交首个版本。
    pub fn repo_with_commit(&self, file: &str, content: &str) -> PathBuf {
        let repo = self.init_repo();
        write(&repo, file, content);
        commit_all(&repo, "initial");
        repo
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

/// 执行 git 命令，失败则 panic（测试里不需要容错）。
pub fn git(cwd: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .arg("-C")
        .arg(cwd)
        .args(args)
        .env("LC_ALL", "C")
        .env("LANG", "C")
        .output()
        .expect("无法启动 git");
    assert!(
        output.status.success(),
        "git {:?} 失败：{}",
        args,
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).into_owned()
}

pub fn write(repo: &Path, relative: &str, content: &str) {
    let path = repo.join(relative);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("创建文件父目录失败");
    }
    fs::write(path, content).expect("写入测试文件失败");
}

pub fn read(repo: &Path, relative: &str) -> String {
    fs::read_to_string(repo.join(relative)).expect("读取测试文件失败")
}

pub fn commit_all(repo: &Path, message: &str) -> String {
    git(repo, &["add", "-A"]);
    git(repo, &["commit", "-q", "-m", message]);
    git(repo, &["rev-parse", "HEAD"]).trim().to_string()
}

pub fn head_count(repo: &Path) -> usize {
    git(repo, &["rev-list", "--count", "HEAD"])
        .trim()
        .parse()
        .unwrap_or(0)
}

pub fn status_porcelain(repo: &Path) -> String {
    git(repo, &["status", "--porcelain"])
}
