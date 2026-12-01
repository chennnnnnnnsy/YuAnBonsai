import { invoke } from '@tauri-apps/api/core';
import type {
  PullOutcome,
  PullStrategy,
  AppSettings,
  OpenWithEntry,
  OpenWithOption,
  ConflictFile,
  BranchList,
  CommitFile,
  CommitNode,
  CreateWorktreeInput,
  ProjectEntry,
  FileDiff,
  FileStatus,
  OperationState,
  SyncOutcome,
  RepoInfo,
  StashInfo,
  WorktreeInfo,
} from './types';

/**
 * Tauri Command 的唯一封装层（技术方案 5）。
 *
 * 约定：参数名在 Rust 侧是 snake_case，Tauri 2 默认按 camelCase 从 JS 端取值，
 * 所以这里一律传 camelCase 键名。不要在组件里直接 invoke。
 */
export const gitApi = {
  /** 5.1 Repository 级：打开仓库，自动向上发现 .git */
  openRepo: (path: string): Promise<RepoInfo> => invoke<RepoInfo>('open_repo', { path }),

  /** 5.1 Worktree 级：读取全部 worktree（porcelain 输出解析） */
  getWorktrees: (repoPath: string): Promise<WorktreeInfo[]> =>
    invoke<WorktreeInfo[]>('get_worktrees', { repoPath }),

  /** 5.2 数据读取级：本地/远程分支 + 标签，读操作走 git2 */
  getBranches: (worktreePath: string): Promise<BranchList> =>
    invoke<BranchList>('get_branches', { worktreePath }),

  /**
   * 5.2 提交历史 + 车道（模块 A）。
   * offset 分页是从 HEAD 重放的，同一提交在任何一页的 laneIndex 都一致。
   */
  getCommitGraph: (
    worktreePath: string,
    limit: number,
    offset: number,
    rev?: string,
  ): Promise<CommitNode[]> =>
    invoke<CommitNode[]>('get_commit_graph', { worktreePath, limit, offset, rev: rev ?? null }),

  /** 创建 worktree（写操作：系统 Git CLI） */
  createWorktree: (input: CreateWorktreeInput): Promise<WorktreeInfo> =>
    invoke<WorktreeInfo>('create_worktree', {
      repoPath: input.repoPath,
      target: input.target,
      mode: input.mode,
      branch: input.branch ?? null,
      newBranch: input.newBranch ?? null,
      startPoint: input.startPoint ?? null,
    }),

  /** 删除 worktree；force=false 时脏工作区会被后端拒绝，返回刷新后的列表 */
  removeWorktree: (repoPath: string, path: string, force: boolean): Promise<WorktreeInfo[]> =>
    invoke<WorktreeInfo[]>('remove_worktree', { repoPath, path, force }),

  /** 在当前工作区切换分支，返回最新的 RepoInfo */
  checkoutBranch: (worktreePath: string, branch: string): Promise<RepoInfo> =>
    invoke<RepoInfo>('checkout_branch', { worktreePath, branch }),
};

/**
 * Phase 4：读用 git2，写用系统 Git CLI（技术方案 2 的读写分离）。
 */
export const workspaceApi = {
  getWorkspaceStatus: (worktreePath: string): Promise<FileStatus[]> =>
    invoke<FileStatus[]>('get_workspace_status', { worktreePath }),

  getFileDiff: (worktreePath: string, filePath: string, staged: boolean): Promise<FileDiff> =>
    invoke<FileDiff>('get_file_diff', { worktreePath, filePath, staged }),

  getCommitFiles: (worktreePath: string, hash: string): Promise<CommitFile[]> =>
    invoke<CommitFile[]>('get_commit_files', { worktreePath, hash }),

  getCommitFileDiff: (worktreePath: string, hash: string, filePath: string): Promise<FileDiff> =>
    invoke<FileDiff>('get_commit_file_diff', { worktreePath, hash, filePath }),

  getStashes: (worktreePath: string): Promise<StashInfo[]> =>
    invoke<StashInfo[]>('get_stashes', { worktreePath }),

  getStashFiles: (worktreePath: string, index: number): Promise<CommitFile[]> =>
    invoke<CommitFile[]>('get_stash_files', { worktreePath, index }),

  getStashFileDiff: (worktreePath: string, index: number, filePath: string): Promise<FileDiff> =>
    invoke<FileDiff>('get_stash_file_diff', { worktreePath, index, filePath }),

  stageFile: (worktreePath: string, filePath: string): Promise<void> =>
    invoke<void>('stage_file', { worktreePath, filePath }),

  unstageFile: (worktreePath: string, filePath: string): Promise<void> =>
    invoke<void>('unstage_file', { worktreePath, filePath }),

  stageAll: (worktreePath: string): Promise<void> =>
    invoke<void>('stage_all', { worktreePath }),

  commit: (worktreePath: string, message: string): Promise<void> =>
    invoke<void>('commit', { worktreePath, message }),

  stashSave: (worktreePath: string, message?: string): Promise<void> =>
    invoke<void>('stash_save', { worktreePath, message: message ?? null }),

  stashApply: (worktreePath: string, index: number): Promise<void> =>
    invoke<void>('stash_apply', { worktreePath, index }),

  stashPop: (worktreePath: string, index: number): Promise<void> =>
    invoke<void>('stash_pop', { worktreePath, index }),

  stashDrop: (worktreePath: string, index: number): Promise<void> =>
    invoke<void>('stash_drop', { worktreePath, index }),

  fetch: (worktreePath: string): Promise<void> => invoke<void>('fetch', { worktreePath }),

  pull: (worktreePath: string, strategy: PullStrategy): Promise<PullOutcome> =>
    invoke<PullOutcome>('pull', { worktreePath, strategy }),

  push: (worktreePath: string): Promise<void> => invoke<void>('push', { worktreePath }),

  // Phase 6：批量与丢弃
  unstageAll: (worktreePath: string): Promise<void> =>
    invoke<void>('unstage_all', { worktreePath }),

  discardFile: (worktreePath: string, filePath: string, untracked: boolean): Promise<void> =>
    invoke<void>('discard_file', { worktreePath, filePath, untracked }),

  discardAll: (worktreePath: string, includeUntracked: boolean): Promise<void> =>
    invoke<void>('discard_all', { worktreePath, includeUntracked }),

  pullRemoteBranch: (
    worktreePath: string,
    remote: string,
    branch: string,
    strategy: PullStrategy,
  ): Promise<PullOutcome> =>
    invoke<PullOutcome>('pull_remote_branch', { worktreePath, remote, branch, strategy }),

  pushNewBranch: (worktreePath: string, branch: string, remote: string): Promise<void> =>
    invoke<void>('push_new_branch', { worktreePath, branch, remote }),
};

/**
 * Phase 6：项目列表（持久化在应用配置目录）与分支 / 标签写操作。
 */
export const projectApi = {
  loadProjects: (): Promise<ProjectEntry[]> => invoke<ProjectEntry[]>('load_projects'),

  touchProject: (path: string): Promise<ProjectEntry[]> =>
    invoke<ProjectEntry[]>('touch_project', { path }),

  removeProject: (path: string, deleteDisk: boolean): Promise<ProjectEntry[]> =>
    invoke<ProjectEntry[]>('remove_project', { path, deleteDisk }),

  initProject: (path: string): Promise<ProjectEntry> =>
    invoke<ProjectEntry>('init_project', { path }),

  cloneProject: (url: string, target: string): Promise<ProjectEntry> =>
    invoke<ProjectEntry>('clone_project', { url, target }),
};

export const branchApi = {
  createBranch: (
    worktreePath: string,
    name: string,
    startPoint?: string,
    track?: boolean,
  ): Promise<void> =>
    invoke<void>('create_branch', {
      worktreePath,
      name,
      startPoint: startPoint ?? null,
      track: track ?? null,
    }),

  deleteBranch: (worktreePath: string, name: string, force: boolean): Promise<void> =>
    invoke<void>('delete_branch', { worktreePath, name, force }),

  deleteBranchWithWorktree: (
    repoPath: string,
    branch: string,
    force: boolean,
  ): Promise<WorktreeInfo[]> =>
    invoke<WorktreeInfo[]>('delete_branch_with_worktree', { repoPath, branch, force }),

  renameBranch: (worktreePath: string, oldName: string, newName: string): Promise<void> =>
    invoke<void>('rename_branch', { worktreePath, oldName, newName }),

  createTag: (
    worktreePath: string,
    name: string,
    message?: string,
    target?: string,
  ): Promise<void> =>
    invoke<void>('create_tag', {
      worktreePath,
      name,
      message: message ?? null,
      target: target ?? null,
    }),

  checkoutRemote: (worktreePath: string, remoteRef: string, localName: string): Promise<RepoInfo> =>
    invoke<RepoInfo>('checkout_remote', { worktreePath, remoteRef, localName }),
};

/**
 * Phase 5：合并 / 变基与冲突解决。
 *
 * 注意 rebase 下 ours / theirs 的语义与 merge 相反，界面标签一律使用
 * `getConflictFile` 返回的 oursLabel / theirsLabel，不要在前端自己拼。
 */
export const operationApi = {
  getState(worktreePath: string) {
    return invoke<OperationState>('get_operation_state', { worktreePath });
  },
  mergeBranch(worktreePath: string, branch: string, noFf = true) {
    return invoke<SyncOutcome>('merge_branch', { worktreePath, branch, noFf });
  },
  rebaseOnto(worktreePath: string, upstream: string) {
    return invoke<SyncOutcome>('rebase_onto', { worktreePath, upstream });
  },
  continueOperation(worktreePath: string) {
    return invoke<SyncOutcome>('continue_operation', { worktreePath });
  },
  abortOperation(worktreePath: string) {
    return invoke<SyncOutcome>('abort_operation', { worktreePath });
  },
  skipOperation(worktreePath: string) {
    return invoke<SyncOutcome>('skip_operation', { worktreePath });
  },
  getConflictFile(worktreePath: string, path: string) {
    return invoke<ConflictFile>('get_conflict_file', { worktreePath, path });
  },
  saveConflictResolution(worktreePath: string, path: string, content: string) {
    return invoke<void>('save_conflict_resolution', { worktreePath, path, content });
  },
  resolveSide(worktreePath: string, path: string, side: 'ours' | 'theirs') {
    return invoke<void>('resolve_conflict_side', { worktreePath, path, side });
  },
};

/** 「打开目录」的工具列表与启动。 */
export const openWithApi = {
  list: (): Promise<OpenWithOption[]> => invoke<OpenWithOption[]>('get_open_with'),
  defaults: (): Promise<OpenWithEntry[]> => invoke<OpenWithEntry[]>('default_open_with'),
  save: (entries: OpenWithEntry[]): Promise<AppSettings> =>
    invoke<AppSettings>('save_open_with', { entries }),
  open: (entry: OpenWithEntry, path: string): Promise<void> =>
    invoke<void>('open_path_with', { entry, path }),
};

/** Phase 7：应用级设置。 */
export const settingsApi = {
  getSettings: (): Promise<AppSettings> => invoke<AppSettings>('get_settings'),
  saveSplitRatio: (ratio: number): Promise<AppSettings> =>
    invoke<AppSettings>('save_split_ratio', { ratio }),
  saveCommitDetailRatio: (ratio: number): Promise<AppSettings> =>
    invoke<AppSettings>('save_commit_detail_ratio', { ratio }),
  savePullStrategy: (strategy: PullStrategy): Promise<AppSettings> =>
    invoke<AppSettings>('save_pull_strategy', { strategy }),
};

/** 工作区文件监听：外部编辑器改文件、终端里 commit/checkout 时刷新界面。 */
export const watcherApi = {
  watchWorktree: (path: string): Promise<void> => invoke<void>('watch_worktree', { path }),
};
