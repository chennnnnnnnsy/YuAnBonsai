//! 应用级设置（跨仓库共享），落在 Tauri 的 appConfigDir 下：settings.json。
//!
//! 目前保存文件状态 / 贮藏视图的左右分栏比例，以及提交详情的浮层高度；
//! 后续有全局开关也放这里，避免再散落 localStorage。

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};
use crate::open_with::{self, OpenWithEntry};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    /// 左侧文件列表占比，0.2 ~ 0.7，默认 0.4
    #[serde(default = "default_split_ratio")]
    pub split_ratio: f64,
    /// 提交详情浮层高度占右栏的比例，0.2 ~ 0.85，默认 0.7
    #[serde(default = "default_commit_detail_ratio")]
    pub commit_detail_ratio: f64,
    /// 「打开目录」的候选工具，默认给出系统终端 / VSCode / Zed / Cursor
    #[serde(default = "default_open_with")]
    pub open_with: Vec<OpenWithEntry>,
    /// 拉取策略：merge（默认）/ rebase / ff-only
    #[serde(default = "default_pull_strategy")]
    pub pull_strategy: String,
}

fn default_split_ratio() -> f64 {
    0.4
}

fn default_commit_detail_ratio() -> f64 {
    0.7
}

fn default_open_with() -> Vec<OpenWithEntry> {
    open_with::defaults()
}

fn default_pull_strategy() -> String {
    "merge".to_string()
}

fn normalize_pull_strategy(value: &str) -> String {
    match value {
        "rebase" => "rebase".to_string(),
        "ff-only" => "ff-only".to_string(),
        _ => "merge".to_string(),
    }
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            split_ratio: 0.4,
            commit_detail_ratio: 0.7,
            open_with: default_open_with(),
            pull_strategy: default_pull_strategy(),
        }
    }
}

fn config_file(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|_| AppError::new("CONFIG_UNAVAILABLE", "无法定位应用配置目录"))?
        .join("settings.json"))
}

fn read_file(file: &Path) -> AppSettings {
    std::fs::read_to_string(file)
        .ok()
        .and_then(|text| serde_json::from_str::<AppSettings>(&text).ok())
        .map(|settings| AppSettings {
            split_ratio: clamp(settings.split_ratio),
            commit_detail_ratio: clamp_detail(settings.commit_detail_ratio),
            open_with: if settings.open_with.is_empty() {
                default_open_with()
            } else {
                settings.open_with
            },
            pull_strategy: normalize_pull_strategy(&settings.pull_strategy),
        })
        .unwrap_or_default()
}

fn write_file(file: &Path, settings: &AppSettings) -> AppResult<()> {
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let text = serde_json::to_string_pretty(settings)
        .map_err(|error| AppError::new("SETTINGS_SERIALIZE_FAILED", error.to_string()))?;
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, file)?;
    Ok(())
}

fn clamp(value: f64) -> f64 {
    if value.is_finite() {
        value.clamp(0.2, 0.7)
    } else {
        0.4
    }
}

fn clamp_detail(value: f64) -> f64 {
    if value.is_finite() {
        value.clamp(0.2, 0.85)
    } else {
        0.7
    }
}

pub fn load(app: &AppHandle) -> AppResult<AppSettings> {
    Ok(read_file(&config_file(app)?))
}

pub fn save_split_ratio(app: &AppHandle, ratio: f64) -> AppResult<AppSettings> {
    let file = config_file(app)?;
    let mut settings = read_file(&file);
    settings.split_ratio = clamp(ratio);
    write_file(&file, &settings)?;
    Ok(settings)
}

pub fn save_pull_strategy(app: &AppHandle, strategy: &str) -> AppResult<AppSettings> {
    let file = config_file(app)?;
    let mut settings = read_file(&file);
    settings.pull_strategy = normalize_pull_strategy(strategy);
    write_file(&file, &settings)?;
    Ok(settings)
}

pub fn save_open_with(app: &AppHandle, entries: Vec<OpenWithEntry>) -> AppResult<AppSettings> {
    let file = config_file(app)?;
    let mut settings = read_file(&file);
    settings.open_with = entries;
    write_file(&file, &settings)?;
    Ok(settings)
}

pub fn save_commit_detail_ratio(app: &AppHandle, ratio: f64) -> AppResult<AppSettings> {
    let file = config_file(app)?;
    let mut settings = read_file(&file);
    settings.commit_detail_ratio = clamp_detail(ratio);
    write_file(&file, &settings)?;
    Ok(settings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_file_falls_back_to_default() {
        let dir = std::env::temp_dir().join(format!("bonsai-settings-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("创建临时目录");
        let settings = read_file(&dir.join("settings.json"));
        assert!((settings.split_ratio - 0.4).abs() < f64::EPSILON);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn clamps_out_of_range_values() {
        let dir = std::env::temp_dir().join(format!("bonsai-settings-clamp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("创建临时目录");
        let file = dir.join("settings.json");
        write_file(
            &file,
            &AppSettings {
                split_ratio: 0.95,
                commit_detail_ratio: 0.7,
                open_with: default_open_with(),
                pull_strategy: default_pull_strategy(),
            },
        )
        .expect("写入");
        assert!((read_file(&file).split_ratio - 0.7).abs() < f64::EPSILON);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn old_file_without_detail_ratio_keeps_split_ratio() {
        let dir = std::env::temp_dir().join(format!("bonsai-settings-old-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("创建临时目录");
        let file = dir.join("settings.json");
        std::fs::write(&file, r#"{ "splitRatio": 0.33 }"#).expect("写入旧版本配置");
        let settings = read_file(&file);
        assert!((settings.split_ratio - 0.33).abs() < f64::EPSILON);
        assert!((settings.commit_detail_ratio - 0.7).abs() < f64::EPSILON);
        assert_eq!(settings.open_with.len(), 4);
        assert_eq!(settings.pull_strategy, "merge");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn clamps_detail_ratio_and_keeps_split_ratio() {
        let dir = std::env::temp_dir().join(format!("bonsai-settings-detail-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("创建临时目录");
        let file = dir.join("settings.json");
        write_file(
            &file,
            &AppSettings {
                split_ratio: 0.55,
                commit_detail_ratio: 2.0,
                open_with: default_open_with(),
                pull_strategy: default_pull_strategy(),
            },
        )
        .expect("写入");
        let settings = read_file(&file);
        assert!((settings.commit_detail_ratio - 0.85).abs() < f64::EPSILON);
        assert!((settings.split_ratio - 0.55).abs() < f64::EPSILON);
        std::fs::remove_dir_all(&dir).ok();
    }
}
