use serde::Serialize;
use std::fmt;

/// 统一错误类型（技术方案 5.3 注）：必须携带人类可读信息，前端直接弹 notification。
///
/// `code` 供前端做分支判断（例如删除 worktree 遇到脏文件时返回 `WORKTREE_DIRTY`，
/// 由前端二次确认后再带 force=true 重试），`detail` 放原始 stderr / libgit2 信息。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl AppError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            detail: None,
        }
    }

    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }

    pub fn path_not_found(path: &str) -> Self {
        Self::new("PATH_NOT_FOUND", format!("目录不存在：{path}"))
    }

    pub fn not_a_repository(path: &str, cause: &str) -> Self {
        Self::new(
            "NOT_A_REPOSITORY",
            format!("该目录不是 Git 仓库（或不在任何仓库内）：{path}"),
        )
        .with_detail(cause.to_string())
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}", self.message)
    }
}

impl std::error::Error for AppError {}

impl From<git2::Error> for AppError {
    fn from(error: git2::Error) -> Self {
        AppError::new("GIT_LIB_ERROR", format!("Git 读取失败：{}", error.message()))
            .with_detail(format!("class={:?} code={:?}", error.class(), error.code()))
    }
}

impl From<std::io::Error> for AppError {
    fn from(error: std::io::Error) -> Self {
        AppError::new("IO_ERROR", format!("文件系统访问失败：{error}"))
    }
}

pub type AppResult<T> = Result<T, AppError>;
