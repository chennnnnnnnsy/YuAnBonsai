// Release 构建隐藏 Windows 控制台窗口。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod error;
mod git;
mod models;

use crate::error::AppResult;
use crate::models::{
    BranchList, CommitFile, CommitNode, ConflictFile, FileDiff, FileStatus, OperationState,
    RepoInfo, StashInfo, SyncOutcome, WorktreeInfo,
};

/// 5.1 打开仓库（自动向上发现 .git）
#[tauri::command]
fn open_repo(path: String) -> AppResult<RepoInfo> {
    git::repo::open(&path)
}

/// 5.1 读取全部 worktree
#[tauri::command]
fn get_worktrees(repo_path: String) -> AppResult<Vec<WorktreeInfo>> {
    git::worktree::list(&repo_path)
}

/// 5.2 读取本地 / 远程分支与标签
#[tauri::command]
fn get_branches(worktree_path: String) -> AppResult<BranchList> {
    git::repo::branches(&worktree_path)
}

/// 5.2 读取提交历史并计算车道（模块 A），limit/offset 由前端虚拟滚动驱动
#[tauri::command]
fn get_commit_graph(worktree_path: String, limit: usize, offset: usize) -> AppResult<Vec<CommitNode>> {
    git::graph::commit_graph(&worktree_path, limit, offset)
}

/// 5.2 创建 worktree：existing（已有分支）/ new（切新分支）/ detached（游离头）
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn create_worktree(
    repo_path: String,
    target: String,
    mode: String,
    branch: Option<String>,
    new_branch: Option<String>,
    start_point: Option<String>,
) -> AppResult<WorktreeInfo> {
    git::worktree::create(
        &repo_path,
        &target,
        &mode,
        branch.as_deref(),
        new_branch.as_deref(),
        start_point.as_deref(),
    )
}

/// 5.2 删除 worktree；force=false 时脏工作区会被拒绝，前端据此弹二次确认
#[tauri::command]
fn remove_worktree(repo_path: String, path: String, force: bool) -> AppResult<Vec<WorktreeInfo>> {
    git::worktree::remove(&repo_path, &path, force)
}

/// 5.2 在当前工作区切换分支
#[tauri::command]
fn checkout_branch(worktree_path: String, branch: String) -> AppResult<RepoInfo> {
    git::worktree::checkout(&worktree_path, &branch)
}

/// 5.2 读取工作区文件状态（暂存区 + 工作区，按改动列出）
#[tauri::command]
fn get_workspace_status(worktree_path: String) -> AppResult<Vec<FileStatus>> {
    git::status::workspace_status(&worktree_path)
}

/// 5.2 单个文件的 Diff；staged=true 读暂存区，否则读工作区
#[tauri::command]
fn get_file_diff(worktree_path: String, file_path: String, staged: bool) -> AppResult<FileDiff> {
    git::status::file_diff(&worktree_path, &file_path, staged)
}

/// 5.2 提交详情的变更文件清单
#[tauri::command]
fn get_commit_files(worktree_path: String, hash: String) -> AppResult<Vec<CommitFile>> {
    git::status::commit_files(&worktree_path, &hash)
}

/// 5.2 提交详情里单个文件的 Diff
#[tauri::command]
fn get_commit_file_diff(
    worktree_path: String,
    hash: String,
    file_path: String,
) -> AppResult<FileDiff> {
    git::status::commit_file_diff(&worktree_path, &hash, &file_path)
}

/// 5.2 贮藏列表
#[tauri::command]
fn get_stashes(worktree_path: String) -> AppResult<Vec<StashInfo>> {
    git::status::stashes(&worktree_path)
}

/// 5.2 某个贮藏的文件清单
#[tauri::command]
fn get_stash_files(worktree_path: String, index: usize) -> AppResult<Vec<CommitFile>> {
    git::status::stash_files(&worktree_path, index)
}

/// 5.2 某个贮藏里单个文件的 Diff
#[tauri::command]
fn get_stash_file_diff(
    worktree_path: String,
    index: usize,
    file_path: String,
) -> AppResult<FileDiff> {
    git::status::stash_file_diff(&worktree_path, index, &file_path)
}

/// 5.2 暂存单个文件（写操作走 CLI）
#[tauri::command]
fn stage_file(worktree_path: String, file_path: String) -> AppResult<()> {
    git::actions::stage_file(&worktree_path, &file_path)
}

/// 5.2 取消暂存
#[tauri::command]
fn unstage_file(worktree_path: String, file_path: String) -> AppResult<()> {
    git::actions::unstage_file(&worktree_path, &file_path)
}

/// 5.2 暂存全部
#[tauri::command]
fn stage_all(worktree_path: String) -> AppResult<()> {
    git::actions::stage_all(&worktree_path)
}

/// 5.2 提交
#[tauri::command]
fn commit(worktree_path: String, message: String) -> AppResult<()> {
    git::actions::commit(&worktree_path, &message)
}

/// 5.2 新建贮藏
#[tauri::command]
fn stash_save(worktree_path: String, message: Option<String>) -> AppResult<()> {
    git::actions::stash_save(&worktree_path, message.as_deref())
}

/// 5.2 应用 / 弹出 / 丢弃贮藏
#[tauri::command]
fn stash_apply(worktree_path: String, index: usize) -> AppResult<()> {
    git::actions::stash_apply(&worktree_path, index)
}

#[tauri::command]
fn stash_pop(worktree_path: String, index: usize) -> AppResult<()> {
    git::actions::stash_pop(&worktree_path, index)
}

#[tauri::command]
fn stash_drop(worktree_path: String, index: usize) -> AppResult<()> {
    git::actions::stash_drop(&worktree_path, index)
}

/// 5.2 网络操作（fetch / pull --ff-only / push）
#[tauri::command]
fn fetch(worktree_path: String) -> AppResult<()> {
    git::actions::fetch(&worktree_path)
}

#[tauri::command]
fn pull(worktree_path: String) -> AppResult<()> {
    git::actions::pull(&worktree_path)
}

#[tauri::command]
fn push(worktree_path: String) -> AppResult<()> {
    git::actions::push(&worktree_path)
}

/// Phase 5：读取进行中的合并 / 变基状态（含冲突文件列表）
#[tauri::command]
fn get_operation_state(worktree_path: String) -> AppResult<OperationState> {
    git::operation::state(&worktree_path)
}

/// Phase 5：合并分支。默认 `--no-ff`，能快进也保留合并点
#[tauri::command]
fn merge_branch(worktree_path: String, branch: String, no_ff: bool) -> AppResult<SyncOutcome> {
    git::sync::merge(&worktree_path, &branch, no_ff)
}

/// Phase 5：把当前分支变基到 upstream
#[tauri::command]
fn rebase_onto(worktree_path: String, upstream: String) -> AppResult<SyncOutcome> {
    git::sync::rebase(&worktree_path, &upstream)
}

/// Phase 5：冲突解决完后继续
#[tauri::command]
fn continue_operation(worktree_path: String) -> AppResult<SyncOutcome> {
    git::sync::continue_operation(&worktree_path)
}

/// Phase 5：中止合并 / 变基（丢弃已做的冲突解决）
#[tauri::command]
fn abort_operation(worktree_path: String) -> AppResult<SyncOutcome> {
    git::sync::abort_operation(&worktree_path)
}

/// Phase 5：跳过 rebase 的当前提交
#[tauri::command]
fn skip_operation(worktree_path: String) -> AppResult<SyncOutcome> {
    git::sync::skip_operation(&worktree_path)
}

/// Phase 5：读取冲突文件的三方内容与对齐块
#[tauri::command]
fn get_conflict_file(worktree_path: String, path: String) -> AppResult<ConflictFile> {
    git::merge::conflict_file(&worktree_path, &path)
}

/// Phase 5：把三栏合并的结果写回并标记已解决
#[tauri::command]
fn save_conflict_resolution(
    worktree_path: String,
    path: String,
    content: String,
) -> AppResult<()> {
    git::merge::save_resolution(&worktree_path, &path, &content)
}

/// Phase 5：整文件采用我方 / 对方
#[tauri::command]
fn resolve_conflict_side(worktree_path: String, path: String, side: String) -> AppResult<()> {
    git::merge::resolve_side(&worktree_path, &path, &side)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            open_repo,
            get_worktrees,
            get_branches,
            get_commit_graph,
            create_worktree,
            remove_worktree,
            checkout_branch,
            get_workspace_status,
            get_file_diff,
            get_commit_files,
            get_commit_file_diff,
            get_stashes,
            get_stash_files,
            get_stash_file_diff,
            stage_file,
            unstage_file,
            stage_all,
            commit,
            stash_save,
            stash_apply,
            stash_pop,
            stash_drop,
            fetch,
            pull,
            push,
            get_operation_state,
            merge_branch,
            rebase_onto,
            continue_operation,
            abort_operation,
            skip_operation,
            get_conflict_file,
            save_conflict_resolution,
            resolve_conflict_side
        ])
        .run(tauri::generate_context!())
        .expect("BonsaiYuAn 启动失败");
}
