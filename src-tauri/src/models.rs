use serde::{Deserialize, Serialize};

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
    /// 创建时间（秒级时间戳）。git 不记录创建时间，取 worktree 管理目录的
    /// birthtime，拿不到时退化为 mtime；主工作区固定为 0。
    pub created_at: i64,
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

/// 进行中的合并 / 变基 / 拣选状态（来源：工作区 gitdir 下的临时文件 + index 冲突条目）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationState {
    /// none / merge / rebase / cherry-pick / revert
    pub kind: String,
    pub in_progress: bool,
    /// 当前 HEAD 的分支名；游离头时为 None
    pub branch: Option<String>,
    /// merge：被合入的分支或提交；rebase：底板（onto）的简短描述
    pub upstream: Option<String>,
    /// 尚未解决的冲突文件
    pub conflicted: Vec<String>,
    pub can_continue: bool,
    pub can_abort: bool,
    pub can_skip: bool,
    /// rebase 进度，形如 "2/5"
    pub progress: Option<String>,
    /// MERGE_MSG 首行或当前重放的提交标题
    pub message: Option<String>,
}

/// 一次 merge / rebase 的结果。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncOutcome {
    /// clean：已完成；conflicts：停在冲突态，等待用户解决
    pub status: String,
    pub state: OperationState,
}

/// 三栏合并里的一个对齐块。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictChunk {
    /// same：三方一致；ours / theirs：只有一侧改动；both：两侧改得一样；conflict：真冲突
    pub kind: String,
    pub base_start: u32,
    pub ours_start: u32,
    pub theirs_start: u32,
    pub base_lines: Vec<String>,
    pub ours_lines: Vec<String>,
    pub theirs_lines: Vec<String>,
}

/// 冲突文件的完整三方内容，前端据此渲染三栏。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFile {
    pub path: String,
    pub is_binary: bool,
    pub ours_total: u32,
    pub theirs_total: u32,
    pub base_total: u32,
    pub trailing_newline: bool,
    pub truncated: bool,
    /// 两栏的语义标签：rebase 下 ours/theirs 与直觉相反，标签由 Rust 统一给出
    pub ours_label: String,
    pub theirs_label: String,
    pub chunks: Vec<ConflictChunk>,
}

/// 项目列表里的一项（持久化在系统配置目录的 projects.json）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectEntry {
    /// 主工作区的绝对路径（仓库的唯一标识）
    pub path: String,
    /// 目录名，作为展示名
    pub name: String,
    /// 最近打开时间（Unix 秒），用于排序
    pub last_opened_at: i64,
}

/// `pull` / `pull_remote_branch` 的结果。
/// status: up-to-date | fast-forwarded | merged | rebased | conflict
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullOutcome {
    pub status: String,
    pub ahead: i64,
    pub behind: i64,
}
