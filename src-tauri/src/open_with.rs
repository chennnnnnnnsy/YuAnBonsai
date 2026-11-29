//! 「打开目录」的外部工具：默认列表、安装检测与启动。
//!
//! 检测按平台走：
//! - macOS：应用类用 `open -Ra <name>`（LaunchServices 能覆盖任意安装位置），
//!   命令类用 PATH 查找，终端类看系统 Terminal.app；
//! - Windows / Linux：命令类用 `where` / `which`，应用类暂不支持，留给用户在设置里
//!   用「命令」类型自行配置。

use std::path::Path;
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
    vec![
        OpenWithEntry::new("terminal", "系统终端", "terminal", "Terminal"),
        OpenWithEntry::new("vscode", "VSCode", "app", "Visual Studio Code"),
        OpenWithEntry::new("zed", "Zed", "app", "Zed"),
        OpenWithEntry::new("cursor", "Cursor", "app", "Cursor"),
    ]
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

fn app_installed(target: &str) -> bool {
    if cfg!(target_os = "macos") {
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
            std::path::PathBuf::from("/Applications").join(&app),
            std::path::PathBuf::from("/System/Applications/Utilities").join(&app),
        ];
        if let Some(home) = std::env::var_os("HOME") {
            candidates.push(Path::new(&home).join("Applications").join(&app));
        }
        return candidates.iter().any(|path| path.exists());
    }
    which(target)
}

fn terminal_installed() -> bool {
    if cfg!(target_os = "macos") {
        Path::new("/System/Applications/Utilities/Terminal.app").exists()
    } else {
        true
    }
}

pub fn installed(entry: &OpenWithEntry) -> bool {
    match entry.kind.as_str() {
        "terminal" => terminal_installed(),
        "app" => app_installed(&entry.target),
        "command" => which(&entry.target),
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

pub fn launch(entry: &OpenWithEntry, path: &str) -> AppResult<()> {
    if !Path::new(path).exists() {
        return Err(AppError::new("PATH_NOT_FOUND", "目录不存在").with_detail(path.to_string()));
    }
    let status = match entry.kind.as_str() {
        "terminal" | "app" => Command::new("open")
            .arg("-a")
            .arg(&entry.target)
            .arg(path)
            .status(),
        "command" => Command::new(&entry.target)
            .args(&entry.args)
            .arg(path)
            .current_dir(path)
            .status(),
        other => return Err(AppError::new("INVALID_ARGUMENT", format!("未知的打开方式：{other}"))),
    }
    .map_err(|error| {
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
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0].kind, "terminal");
        assert!(entries.iter().any(|entry| entry.label == "VSCode"));
        assert!(entries.iter().all(|entry| entry.id != "qoder"));
    }

    #[test]
    fn command_detection_uses_path() {
        let sh = OpenWithEntry::new("sh", "sh", "command", "sh");
        let missing = OpenWithEntry::new("nope", "nope", "command", "bonsai-definitely-missing-xyz");
        assert!(installed(&sh));
        assert!(!installed(&missing));
    }

    #[test]
    fn detect_skips_empty_targets() {
        let empty = OpenWithEntry::new("empty", "Empty", "app", "  ");
        let options = detect(&[empty]);
        assert!(options.is_empty());
    }
}
