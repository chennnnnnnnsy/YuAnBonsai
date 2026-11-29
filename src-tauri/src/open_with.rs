//! 「打开目录」的外部工具：默认列表、安装检测与启动。
//!
//! 三个平台各自一套默认值与检测方式：
//! - macOS：应用类用 `open -Ra <name>`（LaunchServices 覆盖任意安装位置），终端是 `Terminal.app`；
//! - Windows：`where` 查 PATH，另外补 `%LOCALAPPDATA%` / `%ProgramFiles%` 下的常见安装路径；
//! - Linux：`which` 查 PATH，另外补 `/usr/bin`、`/snap/bin` 等常见路径。
//!
//! 用户可以在设置里增删改这张表；表一旦非空就以用户配置为准。

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OpenWithEntry {
    pub id: String,
    pub label: String,
    /// terminal | app | command
    pub kind: String,
    pub target: String,
    #[serde(default)]
    pub args: Vec<String>,
}

impl OpenWithEntry {
    fn new(id: &str, label: &str, kind: &str, target: &str) -> Self {
        Self {
            id: id.to_string(),
            label: label.to_string(),
            kind: kind.to_string(),
            target: target.to_string(),
            args: Vec::new(),
        }
    }
}

pub fn defaults() -> Vec<OpenWithEntry> {
    #[cfg(target_os = "macos")]
    {
        vec![
            OpenWithEntry::new("terminal", "系统终端", "terminal", "Terminal"),
            OpenWithEntry::new("vscode", "VSCode", "app", "Visual Studio Code"),
            OpenWithEntry::new("zed", "Zed", "app", "Zed"),
            OpenWithEntry::new("cursor", "Cursor", "app", "Cursor"),
        ]
    }
    #[cfg(windows)]
    {
        vec![
            OpenWithEntry::new("terminal", "Windows Terminal", "terminal", "wt"),
            OpenWithEntry::new("vscode", "VSCode", "command", "code"),
            OpenWithEntry::new("cursor", "Cursor", "command", "cursor"),
        ]
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        vec![
            OpenWithEntry::new("terminal", "系统终端", "terminal", "gnome-terminal"),
            OpenWithEntry::new("vscode", "VSCode", "command", "code"),
            OpenWithEntry::new("cursor", "Cursor", "command", "cursor"),
        ]
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenWithOption {
    #[serde(flatten)]
    pub entry: OpenWithEntry,
    pub installed: bool,
}

fn which(target: &str) -> bool {
    let directive = if cfg!(windows) { "where" } else { "which" };
    Command::new(directive)
        .arg(target)
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

/// 各平台常见的「不在 PATH 里」的安装位置，用于补足 `which` / `where` 的盲区。
fn extra_paths(target: &str) -> Vec<PathBuf> {
    #[allow(unused_mut)]
    let mut paths = Vec::new();
    #[cfg(windows)]
    {
        let mut push = |base: Option<std::ffi::OsString>, tail: &str| {
            if let Some(base) = base {
                paths.push(PathBuf::from(base).join(tail));
            }
        };
        let local = std::env::var_os("LOCALAPPDATA");
        let program_files = std::env::var_os("ProgramFiles");
        match target {
            "code" => {
                push(local.clone(), "Programs\\Microsoft VS Code\\Code.exe");
                push(program_files, "Microsoft VS Code\\Code.exe");
            }
            "cursor" => {
                push(local.clone(), "Programs\\cursor\\Cursor.exe");
                push(program_files, "Cursor\\Cursor.exe");
            }
            "zed" => {
                push(local, "Programs\\Zed\\Zed.exe");
            }
            _ => {}
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        match target {
            "code" => {
                paths.push(PathBuf::from("/usr/share/code/code"));
                paths.push(PathBuf::from("/snap/bin/code"));
                paths.push(PathBuf::from("/usr/bin/code"));
            }
            "cursor" => {
                paths.push(PathBuf::from("/usr/bin/cursor"));
                paths.push(PathBuf::from("/snap/bin/cursor"));
                if let Some(home) = std::env::var_os("HOME") {
                    paths.push(Path::new(&home).join(".local/bin/cursor"));
                }
            }
            "zed" => {
                paths.push(PathBuf::from("/usr/bin/zed"));
                paths.push(PathBuf::from("/usr/local/bin/zed"));
            }
            "gnome-terminal" => {
                paths.push(PathBuf::from("/usr/bin/gnome-terminal"));
            }
            _ => {}
        }
    }
    let _ = target;
    paths
}

fn resolve_command(target: &str) -> Option<PathBuf> {
    if which(target) {
        return Some(PathBuf::from(target));
    }
    extra_paths(target).into_iter().find(|path| path.exists())
}

#[cfg(target_os = "macos")]
fn app_installed(target: &str) -> bool {
    // LaunchServices 查询比穷举目录更可靠，能覆盖自定义安装位置。
    if Command::new("open")
        .args(["-Ra", target])
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
    {
        return true;
    }
    let app = format!("{target}.app");
    let mut candidates = vec![
        PathBuf::from("/Applications").join(&app),
        PathBuf::from("/System/Applications/Utilities").join(&app),
    ];
    if let Some(home) = std::env::var_os("HOME") {
        candidates.push(Path::new(&home).join("Applications").join(&app));
    }
    candidates.iter().any(|path| path.exists())
}

#[cfg(not(target_os = "macos"))]
fn app_installed(target: &str) -> bool {
    resolve_command(target).is_some()
}

fn terminal_installed(entry: &OpenWithEntry) -> bool {
    #[cfg(target_os = "macos")]
    {
        let _ = entry;
        Path::new("/System/Applications/Utilities/Terminal.app").exists()
    }
    #[cfg(windows)]
    {
        resolve_command(&entry.target).is_some() || which("cmd")
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        resolve_command(&entry.target).is_some()
            || resolve_command("x-terminal-emulator").is_some()
    }
}

pub fn installed(entry: &OpenWithEntry) -> bool {
    match entry.kind.as_str() {
        "terminal" => terminal_installed(entry),
        "app" => app_installed(&entry.target),
        "command" => resolve_command(&entry.target).is_some(),
        _ => false,
    }
}

pub fn detect(entries: &[OpenWithEntry]) -> Vec<OpenWithOption> {
    entries
        .iter()
        .filter(|entry| !entry.target.trim().is_empty())
        .map(|entry| OpenWithOption {
            entry: entry.clone(),
            installed: installed(entry),
        })
        .collect()
}

fn command_for(entry: &OpenWithEntry, path: &str) -> Command {
    match entry.kind.as_str() {
        "command" => {
            let program = resolve_command(&entry.target).unwrap_or_else(|| PathBuf::from(&entry.target));
            let mut command = Command::new(program);
            command.args(&entry.args).arg(path).current_dir(path);
            command
        }
        "app" if cfg!(target_os = "macos") => {
            let mut command = Command::new("open");
            command.arg("-a").arg(&entry.target).arg(path);
            command
        }
        "terminal" if cfg!(target_os = "macos") => {
            let mut command = Command::new("open");
            command.arg("-a").arg(&entry.target).arg(path);
            command
        }
        "terminal" if cfg!(windows) => {
            if entry.target == "cmd" {
                let mut command = Command::new("cmd");
                command.args(["/C", "start", "cmd"]).current_dir(path);
                command
            } else {
                // Windows Terminal：-d 指定起始目录；没有 wt 时由设置里改成 cmd。
                let program = resolve_command(&entry.target)
                    .unwrap_or_else(|| PathBuf::from(&entry.target));
                let mut command = Command::new(program);
                command.arg("-d").arg(path).current_dir(path);
                command
            }
        }
        "terminal" if cfg!(unix) => {
            let program = resolve_command(&entry.target)
                .unwrap_or_else(|| PathBuf::from(&entry.target));
            let mut command = Command::new(program);
            command
                .arg(format!("--working-directory={path}"))
                .current_dir(path);
            command
        }
        "app" if cfg!(windows) => {
            if let Some(program) = resolve_command(&entry.target) {
                let mut command = Command::new(program);
                command.arg(path).current_dir(path);
                command
            } else {
                // 没有落到已知安装路径时退回 `start`，让系统按协议/别名解析。
                let mut command = Command::new("cmd");
                command.args(["/C", "start", "", &entry.target]).arg(path);
                command
            }
        }
        _ => {
            let mut command = Command::new(&entry.target);
            command.args(&entry.args).arg(path).current_dir(path);
            command
        }
    }
}

pub fn launch(entry: &OpenWithEntry, path: &str) -> AppResult<()> {
    if !Path::new(path).exists() {
        return Err(AppError::new("PATH_NOT_FOUND", "目录不存在").with_detail(path.to_string()));
    }
    if !matches!(entry.kind.as_str(), "terminal" | "app" | "command") {
        return Err(AppError::new(
            "INVALID_ARGUMENT",
            format!("未知的打开方式：{}", entry.kind),
        ));
    }

    let status = command_for(entry, path).status().map_err(|error| {
        AppError::new("OPEN_WITH_FAILED", format!("启动 {} 失败", entry.label))
            .with_detail(error.to_string())
    })?;

    if status.success() {
        Ok(())
    } else {
        Err(AppError::new(
            "OPEN_WITH_FAILED",
            format!("启动 {} 失败", entry.label),
        )
        .with_detail(format!("exit status: {status}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_contain_expected_tools() {
        let entries = defaults();
        assert!(entries.iter().any(|entry| entry.kind == "terminal"));
        assert!(entries.iter().any(|entry| entry.label == "VSCode"));
        assert!(entries.iter().any(|entry| entry.label == "Cursor"));
        assert!(entries.iter().all(|entry| entry.id != "qoder"));
        #[cfg(target_os = "macos")]
        {
            assert_eq!(entries.len(), 4);
            assert!(entries.iter().any(|entry| entry.label == "Zed"));
        }
        #[cfg(not(target_os = "macos"))]
        assert_eq!(entries.len(), 3);
    }

    #[test]
    fn command_detection_uses_path() {
        let probe = if cfg!(windows) { "cmd" } else { "sh" };
        let found = OpenWithEntry::new("probe", "probe", "command", probe);
        let missing = OpenWithEntry::new("nope", "nope", "command", "bonsai-definitely-missing-xyz");
        assert!(installed(&found));
        assert!(!installed(&missing));
    }

    #[test]
    fn detect_skips_empty_targets() {
        let empty = OpenWithEntry::new("empty", "Empty", "app", "  ");
        let options = detect(&[empty]);
        assert!(options.is_empty());
    }
}
