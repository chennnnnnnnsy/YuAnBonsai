/**
 * 与 Rust `src-tauri/src/models.rs` 一一对应的类型（serde rename_all = "camelCase"）。
 * 改动任意一侧时必须同步另一侧，字段名不一致会直接导致 invoke 反序列化失败。
 */

/** 一个 worktree（技术方案 4.2.1）。 */
export interface WorktreeInfo {
  /** worktree 的绝对路径 */
  path: string;
  /** HEAD 指向的 commit sha */
  head: string;
  /** 短 sha，便于 UI 展示 */
  shortHead: string;
  /** 形如 main / origin/main；游离头时为 null */
  branch: string | null;
  isBare: boolean;
  isDetached: boolean;
  isLocked: boolean;
  /** 是否为主工作区（git worktree list 的第一项） */
  isMain: boolean;
  /** 创建时间（秒级时间戳）；主工作区为 0，前端固定排第一 */
  createdAt: number;
}

/** 应用级设置（appConfigDir/settings.json）。 */
export interface AppSettings {
  /** 文件状态 / 贮藏视图左侧列表占比，0.2 ~ 0.7 */
  splitRatio: number;
  /** 提交详情浮层高度占比，0.2 ~ 0.85 */
  commitDetailRatio: number;
  /** 拉取策略：merge（默认）/ rebase / ff-only */
  pullStrategy: PullStrategy;
}

/** 拉取策略：与编辑器一致，默认 merge。 */
export type PullStrategy = 'merge' | 'rebase' | 'ff-only';

/** pull / pull_remote_branch 的结果。 */
export interface PullOutcome {
  status: 'up-to-date' | 'fast-forwarded' | 'merged' | 'rebased' | 'conflict';
  ahead: number;
  behind: number;
}

/** open_repo 的返回值。 */
export interface RepoInfo {
  /** 被打开目录所属工作区的绝对路径 */
  rootPath: string;
  /** 仓库名（取 main 工作区目录名，而非被打开的 worktree 名） */
  name: string;
  /** 当前分支；游离头时为 null */
  currentBranch: string | null;
  /** 当前 HEAD 的短 sha；空仓库时为 null */
  headShortHash: string | null;
  isDetached: boolean;
  isBare: boolean;
}

export interface BranchInfo {
  /** 展示名，如 main、origin/main */
  name: string;
  /** 完整引用名，如 refs/heads/main */
  fullName: string;
  isHead: boolean;
  /** 目标 commit 短 sha */
  target: string;
  /** 上游分支短名，如 origin/main */
  upstream: string | null;
}

export interface BranchList {
  local: BranchInfo[];
  remote: BranchInfo[];
  tags: string[];
}

/** 创建 worktree 的三种模式（技术方案 4.2.1）。 */
export type WorktreeMode = 'existing' | 'new' | 'detached';

/** create_worktree 的入参（repoPath 由 store 补齐）。 */
export interface CreateWorktreeInput {
  repoPath: string;
  /** 目标目录的绝对路径 */
  target: string;
  mode: WorktreeMode;
  /** existing：要检出的已有分支；detached：要查看的 revision */
  branch?: string | null;
  /** new：新分支名 */
  newBranch?: string | null;
  /** new / detached：起点，缺省 HEAD */
  startPoint?: string | null;
}

/** Rust 端 AppError 的序列化形态。 */
export interface AppErrorPayload {
  code: string;
  message: string;
  detail?: string;
}

/** DAG 中的一段连线，坐标是车道号（技术方案 4.1）。 */
export interface GraphLine {
  fromLane: number;
  toLane: number;
  /** 十六进制色值，来自 lanePalette */
  color: string;
}

/**
 * 提交历史的一行（技术方案 5.2）。
 *
 * refs 使用 `kind:name` 编码，便于前端区分图标：
 * `branch:main` / `remote:origin/main` / `tag:v0.1.0`。
 */
export interface CommitNode {
  hash: string;
  shortHash: string;
  parents: string[];
  author: string;
  /** Unix 时间戳（秒） */
  timestamp: number;
  message: string;
  refs: string[];
  laneIndex: number;
  laneColor: string;
  lines: GraphLine[];
}

/** 工作区里的一条改动（技术方案 5.2 `get_workspace_status`）。 */
export interface FileStatus {
  /** 相对工作区根目录的路径 */
  path: string;
  /** 重命名 / 复制时的旧路径 */
  oldPath: string | null;
  /** added / modified / deleted / renamed / typechange / conflicted / untracked */
  status: string;
  /** true 表示暂存区（Index），false 表示工作区 */
  staged: boolean;
}

/** 一条贮藏（技术方案 5.2 `get_stashes`）。 */
export interface StashInfo {
  index: number;
  message: string;
  /** Unix 时间戳（秒） */
  timestamp: number;
  hash: string;
}

/** Diff 中的一行。 */
export interface DiffLine {
  /** context / add / del */
  kind: 'context' | 'add' | 'del';
  oldNumber: number | null;
  newNumber: number | null;
  content: string;
}

/** Diff 中的一个 hunk。 */
export interface DiffHunk {
  /** 形如 @@ -12,7 +12,9 @@ */
  header: string;
  lines: DiffLine[];
}

/** 单个文件的 Diff。 */
export interface FileDiff {
  path: string;
  oldPath: string | null;
  hunks: DiffHunk[];
  isBinary: boolean;
  added: number;
  deleted: number;
  /** 超过后端行数上限时被截断 */
  truncated: boolean;
}

/** 提交 / 贮藏详情里的一个变更文件。 */
export interface CommitFile {
  path: string;
  oldPath: string | null;
  status: string;
  added: number;
  deleted: number;
}

/** 进行中的合并 / 变基状态（Rust 侧从工作区 gitdir 读取）。 */
export interface OperationState {
  kind: 'none' | 'merge' | 'rebase' | 'cherry-pick' | 'revert' | string;
  inProgress: boolean;
  branch: string | null;
  upstream: string | null;
  conflicted: string[];
  canContinue: boolean;
  canAbort: boolean;
  canSkip: boolean;
  progress: string | null;
  message: string | null;
}

/** merge / rebase 的结果：clean 表示已完成，conflicts 表示停在冲突态。 */
export interface SyncOutcome {
  status: 'clean' | 'conflicts' | string;
  state: OperationState;
}

/** 三栏合并里的一个对齐块。 */
export interface ConflictChunk {
  kind: 'same' | 'ours' | 'theirs' | 'both' | 'conflict';
  baseStart: number;
  oursStart: number;
  theirsStart: number;
  baseLines: string[];
  oursLines: string[];
  theirsLines: string[];
}

/** 冲突文件的三方内容；oursLabel / theirsLabel 在 rebase 下是本末倒置的，必须用这里的标签。 */
export interface ConflictFile {
  path: string;
  isBinary: boolean;
  oursTotal: number;
  theirsTotal: number;
  baseTotal: number;
  trailingNewline: boolean;
  truncated: boolean;
  oursLabel: string;
  theirsLabel: string;
  chunks: ConflictChunk[];
}

/** Phase 6：项目列表项（持久化在 appConfigDir/projects.json） */
export interface ProjectEntry {
  path: string;
  name: string;
  lastOpenedAt: number;
}

/** 「打开目录」的候选工具。kind: terminal | app | command */
export interface OpenWithEntry {
  id: string;
  label: string;
  kind: string;
  target: string;
  args: string[];
}

export interface OpenWithOption extends OpenWithEntry {
  installed: boolean;
}
