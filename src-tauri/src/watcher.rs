//! 工作区文件监听。
//!
//! 应用自身完成的操作会主动刷新，但用户在终端 / 编辑器里改文件、commit、checkout 时
//! 界面原本没有任何反馈。这里给每个打开的工作区挂一个 `notify` 监视器：
//!
//! - 工作区内的文件变化 → `workspace://files-changed`
//! - `.git/HEAD`、`.git/refs/heads` 变化 → `workspace://repo-changed`
//!
//! 300ms 防抖合并，并忽略 node_modules/target/dist 这类高频目录，避免大仓库里
//! 一次 `pnpm install` 把 webview 刷爆。

use std::path::Path;
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};

use crate::error::{AppError, AppResult};

const DEBOUNCE: Duration = Duration::from_millis(300);
const IGNORED_DIRS: [&str; 6] = ["node_modules", "target", "dist", ".git", ".svn", ".DS_Store"];

/// 当前活动的工作区监听会话；切换工作区时旧会话被丢弃，线程随之退出。
pub struct WatcherState {
    session: Mutex<Option<Session>>,
}

impl WatcherState {
    pub fn new() -> Self {
        Self {
            session: Mutex::new(None),
        }
    }
}

struct Session {
    _files: RecommendedWatcher,
    _git: RecommendedWatcher,
}

fn should_ignore(path: &Path, root: &Path) -> bool {
    let relative = path.strip_prefix(root).unwrap_or(path);
    for component in relative.components() {
        if let Some(name) = component.as_os_str().to_str() {
            if IGNORED_DIRS.contains(&name) {
                return true;
            }
            // 编辑器临时文件：.foo.swp、foo~、4913、.DS_Store
            if name.ends_with('~') || name.ends_with(".swp") || name.ends_with(".swx") {
                return true;
            }
        }
    }
    false
}

fn is_repo_path(path: &Path) -> bool {
    if path.file_name().and_then(|name| name.to_str()) == Some("HEAD") {
        return true;
    }
    let text = path.to_string_lossy();
    text.contains("/refs/heads") || text.contains("/packed-refs")
}

/// 启动（或替换）当前工作区的监听。重复调用是安全的，旧会话会被释放。
#[tauri::command]
pub fn watch_worktree(
    app: AppHandle,
    state: tauri::State<WatcherState>,
    path: String,
) -> AppResult<()> {
    let repository = git2::Repository::discover(&path)
        .map_err(AppError::from)?;
    let root = repository
        .workdir()
        .map(Path::to_path_buf)
        .ok_or_else(|| AppError::new("NOT_A_WORKTREE", "裸仓库没有工作区，无法监听文件变化"))?;
    let git_dir = repository.path().to_path_buf();

    // 先停掉旧会话，避免同时存在两个 watcher。
    {
        let mut guard = state.session.lock().expect("watcher state poisoned");
        *guard = None;
    }

    let (files_tx, files_rx) = mpsc::channel::<notify::Result<Event>>();
    let (git_tx, git_rx) = mpsc::channel::<notify::Result<Event>>();

    let mut files = RecommendedWatcher::new(
        move |event| {
            let _ = files_tx.send(event);
        },
        Config::default().with_poll_interval(Duration::from_secs(2)),
    )
    .map_err(|error| AppError::new("WATCHER_FAILED", error.to_string()))?;
    let mut git = RecommendedWatcher::new(
        move |event| {
            let _ = git_tx.send(event);
        },
        Config::default(),
    )
    .map_err(|error| AppError::new("WATCHER_FAILED", error.to_string()))?;

    files
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|error| AppError::new("WATCHER_FAILED", error.to_string()))?;
    // git 目录只监听 HEAD 与 refs，不递归整个 .git（objects 会非常吵）。
    let _ = git.watch(&git_dir.join("HEAD"), RecursiveMode::NonRecursive);
    let _ = git.watch(&git_dir.join("refs"), RecursiveMode::Recursive);

    let files_app = app.clone();
    let files_root = root.clone();
    std::thread::spawn(move || {
        let mut pending = false;
        let mut deadline = Instant::now();
        loop {
            let timeout = if pending {
                deadline.saturating_duration_since(Instant::now())
            } else {
                DEBOUNCE
            };
            match files_rx.recv_timeout(timeout) {
                Ok(Ok(event)) => {
                    let relevant = event
                        .paths
                        .iter()
                        .any(|path| !should_ignore(path, &files_root));
                    if relevant {
                        pending = true;
                        deadline = Instant::now() + DEBOUNCE;
                    }
                }
                Ok(Err(_)) => {}
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if pending {
                        pending = false;
                        let _ = files_app.emit("workspace://files-changed", ());
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
    });

    let git_app = app.clone();
    std::thread::spawn(move || {
        let mut pending = false;
        let mut deadline = Instant::now();
        loop {
            let timeout = if pending {
                deadline.saturating_duration_since(Instant::now())
            } else {
                DEBOUNCE
            };
            match git_rx.recv_timeout(timeout) {
                Ok(Ok(event)) => {
                    if event.paths.iter().any(|path| is_repo_path(path)) {
                        pending = true;
                        deadline = Instant::now() + DEBOUNCE;
                    }
                }
                Ok(Err(_)) => {}
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if pending {
                        pending = false;
                        let _ = git_app.emit("workspace://repo-changed", ());
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
    });

    let mut guard = state.session.lock().expect("watcher state poisoned");
    *guard = Some(Session {
        _files: files,
        _git: git,
    });
    Ok(())
}
