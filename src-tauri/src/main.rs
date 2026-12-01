// Release 构建隐藏 Windows 控制台窗口。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod error;
mod git;
mod models;
mod open_with;
mod projects;
mod watcher;
mod settings;

use crate::error::AppResult;
use crate::models::{
    BranchList, CommitFile, CommitNode, ConflictFile, FileDiff, FileStatus, OperationState,
    ProjectEntry, RepoInfo, StashInfo, SyncOutcome, WorktreeInfo,
};
use tauri::AppHandle;

/// 5.1 打开仓库（自动向上发现 .git）
#[tauri::command(async)]
fn open_repo(path: String) -> AppResult<RepoInfo> {
    git::repo::open(&path)
}

/// 5.1 读取全部 worktree
#[tauri::command(async)]
fn get_worktrees(repo_path: String) -> AppResult<Vec<WorktreeInfo>> {
    git::worktree::list(&repo_path)
}

/// 5.2 读取本地 / 远程分支与标签
#[tauri::command(async)]
fn get_branches(worktree_path: String) -> AppResult<BranchList> {
    git::repo::branches(&worktree_path)
}

/// 5.2 读取提交历史并计算车道（模块 A），limit/offset 由前端虚拟滚动驱动
#[tauri::command(async)]
fn get_commit_graph(
    worktree_path: String,
    limit: usize,
    offset: usize,
    rev: Option<String>,
) -> AppResult<Vec<CommitNode>> {
    git::graph::commit_graph(&worktree_path, limit, offset, rev.as_deref())
}

/// 5.2 创建 worktree：existing（已有分支）/ new（切新分支）/ detached（游离头）
#[tauri::command(async)]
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
#[tauri::command(async)]
fn remove_worktree(repo_path: String, path: String, force: bool) -> AppResult<Vec<WorktreeInfo>> {
    git::worktree::remove(&repo_path, &path, force)
}

/// 5.2 在当前工作区切换分支
#[tauri::command(async)]
fn checkout_branch(worktree_path: String, branch: String) -> AppResult<RepoInfo> {
    git::worktree::checkout(&worktree_path, &branch)
}

/// 5.2 读取工作区文件状态（暂存区 + 工作区，按改动列出）
#[tauri::command(async)]
fn get_workspace_status(worktree_path: String) -> AppResult<Vec<FileStatus>> {
    git::status::workspace_status(&worktree_path)
}

/// 5.2 单个文件的 Diff；staged=true 读暂存区，否则读工作区
#[tauri::command(async)]
fn get_file_diff(worktree_path: String, file_path: String, staged: bool) -> AppResult<FileDiff> {
    git::status::file_diff(&worktree_path, &file_path, staged)
}

/// 5.2 提交详情的变更文件清单
#[tauri::command(async)]
fn get_commit_files(worktree_path: String, hash: String) -> AppResult<Vec<CommitFile>> {
    git::status::commit_files(&worktree_path, &hash)
}

/// 5.2 提交详情里单个文件的 Diff
#[tauri::command(async)]
fn get_commit_file_diff(
    worktree_path: String,
    hash: String,
    file_path: String,
) -> AppResult<FileDiff> {
    git::status::commit_file_diff(&worktree_path, &hash, &file_path)
}

/// 5.2 贮藏列表
#[tauri::command(async)]
fn get_stashes(worktree_path: String) -> AppResult<Vec<StashInfo>> {
    git::status::stashes(&worktree_path)
}

/// 5.2 某个贮藏的文件清单
#[tauri::command(async)]
fn get_stash_files(worktree_path: String, index: usize) -> AppResult<Vec<CommitFile>> {
    git::status::stash_files(&worktree_path, index)
}

/// 5.2 某个贮藏里单个文件的 Diff
#[tauri::command(async)]
fn get_stash_file_diff(
    worktree_path: String,
    index: usize,
    file_path: String,
) -> AppResult<FileDiff> {
    git::status::stash_file_diff(&worktree_path, index, &file_path)
}

/// 5.2 暂存单个文件（写操作走 CLI）
#[tauri::command(async)]
fn stage_file(worktree_path: String, file_path: String) -> AppResult<()> {
    git::actions::stage_file(&worktree_path, &file_path)
}

/// 5.2 取消暂存
#[tauri::command(async)]
fn unstage_file(worktree_path: String, file_path: String) -> AppResult<()> {
    git::actions::unstage_file(&worktree_path, &file_path)
}

/// 5.2 暂存全部
#[tauri::command(async)]
fn stage_all(worktree_path: String) -> AppResult<()> {
    git::actions::stage_all(&worktree_path)
}

/// 5.2 提交
#[tauri::command(async)]
fn commit(worktree_path: String, message: String) -> AppResult<()> {
    git::actions::commit(&worktree_path, &message)
}

/// 5.2 新建贮藏
#[tauri::command(async)]
fn stash_save(worktree_path: String, message: Option<String>) -> AppResult<()> {
    git::actions::stash_save(&worktree_path, message.as_deref())
}

/// 5.2 应用 / 弹出 / 丢弃贮藏
#[tauri::command(async)]
fn stash_apply(worktree_path: String, index: usize) -> AppResult<()> {
    git::actions::stash_apply(&worktree_path, index)
}

#[tauri::command(async)]
fn stash_pop(worktree_path: String, index: usize) -> AppResult<()> {
    git::actions::stash_pop(&worktree_path, index)
}

#[tauri::command(async)]
fn stash_drop(worktree_path: String, index: usize) -> AppResult<()> {
    git::actions::stash_drop(&worktree_path, index)
}

/// 5.2 网络操作（fetch / pull --ff-only / push）
#[tauri::command(async)]
fn fetch(worktree_path: String) -> AppResult<()> {
    git::actions::fetch(&worktree_path)
}

#[tauri::command(async)]
fn pull(
    worktree_path: String,
    strategy: Option<String>,
) -> AppResult<crate::models::PullOutcome> {
    git::actions::pull(&worktree_path, strategy.as_deref())
}

#[tauri::command(async)]
fn push(worktree_path: String) -> AppResult<()> {
    git::actions::push(&worktree_path)
}

/// Phase 5：读取进行中的合并 / 变基状态（含冲突文件列表）
#[tauri::command(async)]
fn get_operation_state(worktree_path: String) -> AppResult<OperationState> {
    git::operation::state(&worktree_path)
}

/// Phase 5：合并分支。默认 `--no-ff`，能快进也保留合并点
#[tauri::command(async)]
fn merge_branch(worktree_path: String, branch: String, no_ff: bool) -> AppResult<SyncOutcome> {
    git::sync::merge(&worktree_path, &branch, no_ff)
}

/// Phase 5：把当前分支变基到 upstream
#[tauri::command(async)]
fn rebase_onto(worktree_path: String, upstream: String) -> AppResult<SyncOutcome> {
    git::sync::rebase(&worktree_path, &upstream)
}

/// Phase 5：冲突解决完后继续
#[tauri::command(async)]
fn continue_operation(worktree_path: String) -> AppResult<SyncOutcome> {
    git::sync::continue_operation(&worktree_path)
}

/// Phase 5：中止合并 / 变基（丢弃已做的冲突解决）
#[tauri::command(async)]
fn abort_operation(worktree_path: String) -> AppResult<SyncOutcome> {
    git::sync::abort_operation(&worktree_path)
}

/// Phase 5：跳过 rebase 的当前提交
#[tauri::command(async)]
fn skip_operation(worktree_path: String) -> AppResult<SyncOutcome> {
    git::sync::skip_operation(&worktree_path)
}

/// Phase 5：读取冲突文件的三方内容与对齐块
#[tauri::command(async)]
fn get_conflict_file(worktree_path: String, path: String) -> AppResult<ConflictFile> {
    git::merge::conflict_file(&worktree_path, &path)
}

/// Phase 5：把三栏合并的结果写回并标记已解决
#[tauri::command(async)]
fn save_conflict_resolution(
    worktree_path: String,
    path: String,
    content: String,
) -> AppResult<()> {
    git::merge::save_resolution(&worktree_path, &path, &content)
}

/// Phase 5：整文件采用我方 / 对方
#[tauri::command(async)]
fn resolve_conflict_side(worktree_path: String, path: String, side: String) -> AppResult<()> {
    git::merge::resolve_side(&worktree_path, &path, &side)
}

/// Phase 6：读取最近项目列表
#[tauri::command(async)]
fn load_projects(app: AppHandle) -> AppResult<Vec<ProjectEntry>> {
    projects::load(&app)
}

/// Phase 6：打开项目后登记 / 刷新最近打开时间
#[tauri::command(async)]
fn touch_project(app: AppHandle, path: String) -> AppResult<Vec<ProjectEntry>> {
    projects::touch(&app, &path)
}

/// Phase 6：从列表移除项目，可选连带删除本地文件（含全部工作区）
#[tauri::command(async)]
fn remove_project(app: AppHandle, path: String, delete_disk: bool) -> AppResult<Vec<ProjectEntry>> {
    projects::remove(&app, &path, delete_disk)
}

/// Phase 6：新建空项目（git init -b main）
#[tauri::command(async)]
fn init_project(app: AppHandle, path: String) -> AppResult<ProjectEntry> {
    projects::init(&app, &path)
}

/// Phase 6：克隆远程仓库并登记
#[tauri::command(async)]
fn clone_project(app: AppHandle, url: String, target: String) -> AppResult<ProjectEntry> {
    projects::clone(&app, &url, &target)
}

/// Phase 6：新建分支
#[tauri::command(async)]
fn create_branch(
    worktree_path: String,
    name: String,
    start_point: Option<String>,
    track: Option<bool>,
) -> AppResult<()> {
    git::branch_ops::create_branch(&worktree_path, &name, start_point.as_deref(), track)
}

/// Phase 6：删除分支
#[tauri::command(async)]
fn delete_branch(worktree_path: String, name: String, force: bool) -> AppResult<()> {
    git::branch_ops::delete_branch(&worktree_path, &name, force)
}

/// Phase 6：重命名分支
#[tauri::command(async)]
fn rename_branch(worktree_path: String, old_name: String, new_name: String) -> AppResult<()> {
    git::branch_ops::rename_branch(&worktree_path, &old_name, &new_name)
}

/// Phase 7：删除绑定了工作区的分支（连同工作区一起删）
#[tauri::command(async)]
fn delete_branch_with_worktree(
    repo_path: String,
    branch: String,
    force: bool,
) -> AppResult<Vec<models::WorktreeInfo>> {
    git::branch_ops::delete_branch_with_worktree(&repo_path, &branch, force)
}

/// Phase 7：读取应用设置（左右分栏比例等）
#[tauri::command(async)]
fn get_settings(app: AppHandle) -> AppResult<settings::AppSettings> {
    settings::load(&app)
}

/// 保存拉取策略
#[tauri::command(async)]
fn save_pull_strategy(app: AppHandle, strategy: String) -> AppResult<settings::AppSettings> {
    settings::save_pull_strategy(&app, &strategy)
}

/// Phase 7：保存左右分栏比例
#[tauri::command(async)]
fn save_split_ratio(app: AppHandle, ratio: f64) -> AppResult<settings::AppSettings> {
    settings::save_split_ratio(&app, ratio)
}

#[tauri::command(async)]
fn save_commit_detail_ratio(app: AppHandle, ratio: f64) -> AppResult<settings::AppSettings> {
    settings::save_commit_detail_ratio(&app, ratio)
}

#[tauri::command(async)]
fn get_open_with(app: AppHandle) -> AppResult<Vec<open_with::OpenWithOption>> {
    let settings = settings::load(&app)?;
    Ok(open_with::detect(&settings.open_with))
}

#[tauri::command(async)]
fn default_open_with() -> Vec<open_with::OpenWithEntry> {
    open_with::defaults()
}

#[tauri::command(async)]
fn save_open_with(
    app: AppHandle,
    entries: Vec<open_with::OpenWithEntry>,
) -> AppResult<settings::AppSettings> {
    settings::save_open_with(&app, entries)
}

#[tauri::command(async)]
fn open_path_with(entry: open_with::OpenWithEntry, path: String) -> AppResult<()> {
    open_with::launch(&entry, &path)
}

/// Phase 6：新建标签（message 非空即附注标签）
#[tauri::command(async)]
fn create_tag(
    worktree_path: String,
    name: String,
    message: Option<String>,
    target: Option<String>,
) -> AppResult<()> {
    git::branch_ops::create_tag(&worktree_path, &name, message.as_deref(), target.as_deref())
}

/// Phase 6：远程分支检出为本地跟踪分支
#[tauri::command(async)]
fn checkout_remote(worktree_path: String, remote_ref: String, local_name: String) -> AppResult<RepoInfo> {
    git::branch_ops::checkout_remote(&worktree_path, &remote_ref, &local_name)
}

/// Phase 6：取消全部暂存
#[tauri::command(async)]
fn unstage_all(worktree_path: String) -> AppResult<()> {
    git::actions::unstage_all(&worktree_path)
}

/// Phase 6：丢弃单个文件的改动
#[tauri::command(async)]
fn discard_file(worktree_path: String, file_path: String, untracked: bool) -> AppResult<()> {
    git::actions::discard_file(&worktree_path, &file_path, untracked)
}

/// Phase 6：丢弃全部改动（可选包含未跟踪文件）
#[tauri::command(async)]
fn discard_all(worktree_path: String, include_untracked: bool) -> AppResult<()> {
    git::actions::discard_all(&worktree_path, include_untracked)
}

/// Phase 6：游离头拉取指定远程分支
#[tauri::command(async)]
fn pull_remote_branch(
    worktree_path: String,
    remote: String,
    branch: String,
    strategy: Option<String>,
) -> AppResult<crate::models::PullOutcome> {
    git::actions::pull_remote_branch(&worktree_path, &remote, &branch, strategy.as_deref())
}

/// Phase 6：游离头新建分支并推送（推送后工作区即绑定该分支）
#[tauri::command(async)]
fn push_new_branch(worktree_path: String, branch: String, remote: String) -> AppResult<()> {
    git::actions::push_new_branch(&worktree_path, &branch, &remote)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(watcher::WatcherState::new())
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
            resolve_conflict_side,
            load_projects,
            touch_project,
            remove_project,
            init_project,
            clone_project,
            create_branch,
            delete_branch,
            delete_branch_with_worktree,
            get_settings,
            save_split_ratio,
            save_commit_detail_ratio,
            save_pull_strategy,
            get_open_with,
            default_open_with,
            save_open_with,
            open_path_with,
            rename_branch,
            create_tag,
            checkout_remote,
            unstage_all,
            discard_file,
            discard_all,
            pull_remote_branch,
            push_new_branch,
            watcher::watch_worktree
        ])
        .run(tauri::generate_context!())
        .expect("YuAnBonsai 启动失败");
}
