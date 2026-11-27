use serde::Serialize;

/// 与前端 `src/api/types.ts` 一一对应。所有结构体统一 camelCase 序列化。

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    /// 被打开目录所属工作区的绝对路径
    pub root_path: String,
    /// 仓库名（取主工作区目录名，而不是被打开的 worktree 名）
    pub name: String,
    /// 当前分支；游离头时为 None
    pub current_branch: Option<String>,
    /// 当前 HEAD 的短 sha；空仓库时为 None
    pub head_short_hash: Option<String>,
    pub is_detached: bool,
    pub is_bare: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: String,
    pub head: String,
    pub short_head: String,
    /// 形如 main；游离头时为 None
    pub branch: Option<String>,
    pub is_bare: bool,
    pub is_detached: bool,
    pub is_locked: bool,
    /// git worktree list --porcelain 的第一项即主工作区
    pub is_main: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub full_name: String,
    pub is_head: bool,
    pub target: String,
    pub upstream: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchList {
    pub local: Vec<BranchInfo>,
    pub remote: Vec<BranchInfo>,
    pub tags: Vec<String>,
}

/// DAG 中的一段连线（技术方案 4.1）。坐标是车道号，前端按 laneWidth 换算像素。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphLine {
    pub from_lane: u32,
    pub to_lane: u32,
    /// 十六进制色值，取自 lanePalette，前后端共用同一份顺序
    pub color: String,
}

/// 提交历史里的一行（技术方案 5.2 `get_commit_graph`）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitNode {
    pub hash: String,
    pub short_hash: String,
    pub parents: Vec<String>,
    pub author: String,
    /// Unix 时间戳（秒）
    pub timestamp: i64,
    /// 首行提交信息
    pub message: String,
    /// 形如 branch:main / remote:origin/main / tag:v0.1.0
    pub refs: Vec<String>,
    pub lane_index: u32,
    pub lane_color: String,
    pub lines: Vec<GraphLine>,
}

/// 工作区里的一条文件状态（技术方案 5.2 `get_workspace_status`）。
///
/// 同一个文件可能同时出现在暂存区和工作区（例如暂存后又改了一次），
/// 因此这里按「一条改动」建模，而不是按文件：`staged` 区分它属于哪一侧。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStatus {
    /// 相对工作区根目录的路径
    pub path: String,
    /// 重命名 / 复制时记录旧路径
    pub old_path: Option<String>,
    /// added / modified / deleted / renamed / typechange / conflicted / untracked
    pub status: String,
    /// true 表示暂存区（Index），false 表示工作区
    pub staged: bool,
}

/// 一条贮藏（技术方案 5.2 `get_stashes`）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StashInfo {
    /// stash@{index}
    pub index: usize,
    pub message: String,
    pub timestamp: i64,
    pub hash: String,
}

/// Diff 中的一行。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    /// context / add / del
    pub kind: String,
    pub old_number: Option<u32>,
    pub new_number: Option<u32>,
    pub content: String,
}

/// Diff 中的一个 hunk。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    /// 形如 @@ -12,7 +12,9 @@
    pub header: String,
    pub lines: Vec<DiffLine>,
}

/// 单个文件的完整 Diff。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub old_path: Option<String>,
    pub hunks: Vec<DiffHunk>,
    pub is_binary: bool,
    pub added: u32,
    pub deleted: u32,
    /// 超过行数上限时被截断，界面需要提示
    pub truncated: bool,
}

/// 提交详情里的一个变更文件。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFile {
    pub path: String,
    pub old_path: Option<String>,
    pub status: String,
    pub added: u32,
    pub deleted: u32,
}
