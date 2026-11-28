use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json;
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};
use crate::git::{cli, worktree};
use crate::models::ProjectEntry;

/// 项目列表持久化在系统配置目录：`<appConfigDir>/projects.json`。
///
/// 由 Tauri 的 `app_config_dir()` 按平台给出标准位置
/// （macOS `~/Library/Application Support/com.bonsaiyuan.desktop`、
/// Linux `~/.config/bonsaiyuan`、Windows `%APPDATA%\bonsaiyuan`）。
const FILE_NAME: &str = "projects.json";

fn config_file(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app.path().app_config_dir().map_err(|error| {
        AppError::new("CONFIG_UNAVAILABLE", "无法定位应用配置目录").with_detail(error.to_string())
    })?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join(FILE_NAME))
}

fn now_seconds() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or_default()
}

fn canonical(path: &str) -> AppResult<PathBuf> {
    std::fs::canonicalize(path).map_err(|_| AppError::path_not_found(path))
}

/// 读取 projects.json；文件不存在或损坏时返回空列表，绝不因此让应用起不来。
fn read_projects(file: &Path) -> Vec<ProjectEntry> {
    let Ok(text) = std::fs::read_to_string(file) else {
        return Vec::new();
    };
    let mut projects: Vec<ProjectEntry> = serde_json::from_str(&text).unwrap_or_default();
    projects.sort_by(|a, b| b.last_opened_at.cmp(&a.last_opened_at));
    projects
}

/// 原子写入：先写临时文件再 rename，避免半截 JSON。
fn write_projects(file: &Path, projects: &[ProjectEntry]) -> AppResult<()> {
    let text = serde_json::to_string_pretty(projects)
        .map_err(|error| AppError::new("CONFIG_WRITE_FAILED", "项目列表序列化失败").with_detail(error.to_string()))?;
    let temp = file.with_extension("json.tmp");
    std::fs::write(&temp, text)?;
    std::fs::rename(&temp, file)?;
    Ok(())
}

fn name_of(path: &Path) -> String {
    path.file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

/// 项目下拉的初始数据。
pub fn load(app: &AppHandle) -> AppResult<Vec<ProjectEntry>> {
    let file = config_file(app)?;
    Ok(read_projects(&file))
}

/// 打开项目时调用：插入或刷新 `last_opened_at`，返回排序后的完整列表。
pub fn touch(app: &AppHandle, path: &str) -> AppResult<Vec<ProjectEntry>> {
    let canonical = canonical(path)?;
    let path_text = canonical.to_string_lossy().into_owned();
    let file = config_file(app)?;
    let mut projects = read_projects(&file);

    match projects.iter_mut().find(|entry| entry.path == path_text) {
        Some(entry) => {
            entry.last_opened_at = now_seconds();
            entry.name = name_of(&canonical);
        }
        None => projects.push(ProjectEntry {
            path: path_text,
            name: name_of(&canonical),
            last_opened_at: now_seconds(),
        }),
    }

    projects.sort_by(|a, b| b.last_opened_at.cmp(&a.last_opened_at));
    write_projects(&file, &projects)?;
    Ok(projects)
}

/// 从列表移除；`delete_disk` 为真时把仓库连同所有工作区目录一起删掉。
pub fn remove(app: &AppHandle, path: &str, delete_disk: bool) -> AppResult<Vec<ProjectEntry>> {
    let canonical = canonical(path)?;

    if delete_disk {
        // 只允许删主工作区：传进来的若是个 worktree，删掉它并不会删掉仓库本体
        let listed = worktree::list(&canonical.to_string_lossy())?;
        let main = listed
            .iter()
            .find(|entry| entry.is_main)
            .ok_or_else(|| AppError::new("WORKTREE_NOT_FOUND", "找不到该仓库的主工作区"))?;
        if std::fs::canonicalize(&main.path).ok().as_deref() != Some(canonical.as_path()) {
            return Err(AppError::new(
                "PROJECT_NOT_MAIN",
                "只能从主工作区删除项目；请先切换到主工作区",
            ));
        }

        let repo_path = canonical.to_string_lossy().into_owned();
        for entry in listed.iter().filter(|entry| !entry.is_main) {
            // 脏目录也一并删：用户在确认框里已经明确勾选了「同时删除本地文件」
            worktree::remove(&repo_path, &entry.path, true).ok();
        }
        std::fs::remove_dir_all(&canonical)?;
    }

    let file = config_file(app)?;
    let mut projects = read_projects(&file);
    projects.retain(|entry| entry.path != canonical.to_string_lossy());
    write_projects(&file, &projects)?;
    Ok(projects)
}

/// 新建空项目：`mkdir -p <path>` 后 `git init -b main`。
pub fn init(app: &AppHandle, path: &str) -> AppResult<ProjectEntry> {
    let target = Path::new(path);
    if target.exists() {
        let empty = std::fs::read_dir(target)?.next().is_none();
        if !empty {
            return Err(AppError::new(
                "TARGET_EXISTS",
                format!("目录已存在且不为空：{path}"),
            ));
        }
    } else {
        std::fs::create_dir_all(target)?;
    }

    cli::run(target, &["init", "-b", "main"])?;
    let projects = touch(app, path)?;
    projects
        .into_iter()
        .find(|entry| entry.path == canonical(path).map(|value| value.to_string_lossy().into_owned()).unwrap_or_default())
        .ok_or_else(|| AppError::new("PROJECT_NOT_FOUND", "新建项目后未能登记到项目列表"))
}

/// 克隆远程仓库到本地目录。
pub fn clone(app: &AppHandle, url: &str, target: &str) -> AppResult<ProjectEntry> {
    if url.trim().is_empty() {
        return Err(AppError::new("INVALID_ARGUMENT", "仓库地址不能为空"));
    }
    let target_path = Path::new(target);
    if target_path.exists() {
        return Err(AppError::new(
            "TARGET_EXISTS",
            format!("目标目录已存在：{target}"),
        ));
    }
    let parent = target_path
        .parent()
        .ok_or_else(|| AppError::new("INVALID_ARGUMENT", "目标目录缺少父目录"))?;
    std::fs::create_dir_all(parent)?;

    let target_text = target_path.to_string_lossy().into_owned();
    match cli::run(parent, &["clone", url, &target_text]) {
        Ok(_) => {}
        Err(error) => {
            return Err(AppError::new("CLONE_FAILED", "克隆仓库失败").with_detail(error.message));
        }
    }

    let projects = touch(app, target)?;
    let canonical_target = canonical(target)?;
    projects
        .into_iter()
        .find(|entry| entry.path == canonical_target.to_string_lossy())
        .ok_or_else(|| AppError::new("PROJECT_NOT_FOUND", "克隆后未能登记到项目列表"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sandbox(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bonsai-projects-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("创建临时目录");
        dir
    }

    #[test]
    fn writes_and_reads_projects_sorted_by_recent() {
        let dir = sandbox("roundtrip");
        let file = dir.join("projects.json");
        let projects = vec![
            ProjectEntry {
                path: "/tmp/alpha".into(),
                name: "alpha".into(),
                last_opened_at: 10,
            },
            ProjectEntry {
                path: "/tmp/beta".into(),
                name: "beta".into(),
                last_opened_at: 30,
            },
        ];

        write_projects(&file, &projects).expect("写入");
        let loaded = read_projects(&file);
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0].path, "/tmp/beta");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn missing_file_reads_as_empty_list() {
        let dir = sandbox("missing");
        let loaded = read_projects(&dir.join("projects.json"));
        assert!(loaded.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }
}
