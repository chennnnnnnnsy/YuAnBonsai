//! 应用级设置（跨仓库共享），落在 Tauri 的 appConfigDir 下：settings.json。
//!
//! 目前只有文件状态 / 贮藏视图的左右分栏比例；后续有全局开关也放这里，
//! 避免再散落 localStorage。

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    /// 左侧文件列表占比，0.2 ~ 0.7，默认 0.4
    pub split_ratio: f64,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self { split_ratio: 0.4 }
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

pub fn load(app: &AppHandle) -> AppResult<AppSettings> {
    Ok(read_file(&config_file(app)?))
}

pub fn save_split_ratio(app: &AppHandle, ratio: f64) -> AppResult<AppSettings> {
    let file = config_file(app)?;
    let settings = AppSettings {
        split_ratio: clamp(ratio),
    };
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
            },
        )
        .expect("写入");
        assert!((read_file(&file).split_ratio - 0.7).abs() < f64::EPSILON);
        std::fs::remove_dir_all(&dir).ok();
    }
}
