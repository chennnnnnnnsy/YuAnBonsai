import { create } from 'zustand';
import { gitApi } from '@/api/git';
import { normalizeError } from '@/api/errors';
import type {
  AppErrorPayload,
  BranchList,
  CreateWorktreeInput,
  RepoInfo,
  WorktreeInfo,
} from '@/api/types';

const LAST_REPO_KEY = 'bonsaiyuan:last-repo-path';

const EMPTY_BRANCHES: BranchList = { local: [], remote: [], tags: [] };

/** 新建 worktree 的入参：repoPath 由 store 补齐，switchTo 决定建完是否切过去。 */
export type CreateWorktreeOptions = Omit<CreateWorktreeInput, 'repoPath'> & {
  switchTo?: boolean;
};

/** 基线分支的挑选顺序：有 trunk 就用 trunk，否则退回当前分支。 */
function pickBaseBranch(branches: BranchList, currentBranch: string | null): string | null {
  const preferred = ['main', 'master', 'develop', 'dev'];
  for (const name of preferred) {
    if (branches.local.some((b) => b.name === name)) {
      return name;
    }
  }
  return currentBranch ?? branches.local[0]?.name ?? null;
}

interface RepoState {
  /** 主工作区路径（多 worktree 时固定指向 main worktree） */
  currentRepoPath: string | null;
  /** 当前上下文的工作区路径 */
  currentWorktreePath: string | null;
  currentBranch: string | null;
  /** 对比基线，顶部 ⤴ 展示的分支 */
  baseBranch: string | null;
  worktrees: WorktreeInfo[];
  repo: RepoInfo | null;
  branches: BranchList;
  loading: boolean;
  error: AppErrorPayload | null;

  openRepo(path: string, options?: { silent?: boolean }): Promise<boolean>;
  selectWorktree(path: string): Promise<void>;
  refreshWorktrees(): Promise<void>;
  refreshBranches(): Promise<void>;
  /**
   * 重新读取当前工作区的 HEAD。
   * 合并 / 变基会移动 HEAD（变基中途还会处于 detached 状态），
   * 只刷 worktree 列表是不够的，顶部的当前分支会停在旧值。
   */
  refreshHead(): Promise<void>;
  /**
   * 以下是 Phase 3 的写操作。它们不往全局 error 里塞东西：
   * 触发点都在弹窗或下拉里，调用方需要就地展示失败原因（例如脏工作区的二次确认）。
   * 返回 null 表示成功，否则返回可展示的错误负载。
   */
  createWorktree(options: CreateWorktreeOptions): Promise<AppErrorPayload | null>;
  removeWorktree(path: string, force: boolean): Promise<AppErrorPayload | null>;
  checkoutBranch(branch: string): Promise<AppErrorPayload | null>;
  setBaseBranch(branch: string | null): void;
  restoreLastRepo(): Promise<void>;
  clearError(): void;
}

export const useRepoStore = create<RepoState>((set, get) => ({
  currentRepoPath: null,
  currentWorktreePath: null,
  currentBranch: null,
  baseBranch: null,
  worktrees: [],
  repo: null,
  branches: EMPTY_BRANCHES,
  loading: false,
  error: null,

  openRepo: async (path, options) => {
    if (!path) return false;
    set({ loading: true, error: null });
    try {
      const repo = await gitApi.openRepo(path);
      const worktrees = await gitApi.getWorktrees(repo.rootPath);
      const branches = await gitApi.getBranches(repo.rootPath);
      const mainWorktree = worktrees.find((w) => w.isMain);

      set({
        repo,
        worktrees,
        branches,
        currentWorktreePath: repo.rootPath,
        currentRepoPath: mainWorktree?.path ?? repo.rootPath,
        currentBranch: repo.currentBranch,
        baseBranch: pickBaseBranch(branches, repo.currentBranch),
        loading: false,
      });

      try {
        localStorage.setItem(LAST_REPO_KEY, repo.rootPath);
      } catch {
        // 隐私模式下 localStorage 可能不可写，忽略即可，不影响主流程。
      }
      return true;
    } catch (error) {
      // 自动恢复上次仓库时静默失败：仓库被移动或删除是很常见的，不该一启动就弹错。
      set({ loading: false, error: options?.silent ? null : normalizeError(error) });
      return false;
    }
  },

  selectWorktree: async (path) => {
    if (!path || path === get().currentWorktreePath) return;
    await get().openRepo(path);
  },

  refreshWorktrees: async () => {
    const { currentRepoPath } = get();
    if (!currentRepoPath) return;
    try {
      const worktrees = await gitApi.getWorktrees(currentRepoPath);
      set({ worktrees });
    } catch (error) {
      set({ error: normalizeError(error) });
    }
  },

  refreshBranches: async () => {
    const { currentWorktreePath } = get();
    if (!currentWorktreePath) return;
    try {
      const branches = await gitApi.getBranches(currentWorktreePath);
      set({ branches });
    } catch (error) {
      set({ error: normalizeError(error) });
    }
  },
  refreshHead: async () => {
    const { currentWorktreePath, currentRepoPath } = get();
    if (!currentWorktreePath) return;
    try {
      const repo = await gitApi.openRepo(currentWorktreePath);
      const worktrees = await gitApi.getWorktrees(currentRepoPath ?? repo.rootPath);
      if (get().currentWorktreePath !== currentWorktreePath) return;
      const current = worktrees.find((item) => item.path === currentWorktreePath);
      set({
        repo,
        worktrees,
        currentBranch: current?.branch ?? null,
      });
    } catch (error) {
      set({ error: normalizeError(error) });
    }
  },

  setBaseBranch: (branch) => set({ baseBranch: branch }),

  createWorktree: async (options) => {
    const { currentRepoPath } = get();
    if (!currentRepoPath) {
      return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    }

    set({ loading: true });
    try {
      const { switchTo, ...rest } = options;
      const created = await gitApi.createWorktree({ ...rest, repoPath: currentRepoPath });
      await get().refreshWorktrees();
      await get().refreshBranches();
      set({ loading: false });

      // 建完直接切进去更符合"立即可用"的预期；需要留在原地时显式传 switchTo: false。
      if (switchTo !== false) {
        await get().selectWorktree(created.path);
      }
      return null;
    } catch (error) {
      set({ loading: false });
      return normalizeError(error);
    }
  },

  removeWorktree: async (path, force) => {
    const { currentRepoPath, currentWorktreePath } = get();
    if (!currentRepoPath) {
      return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    }

    set({ loading: true });
    try {
      const remaining = await gitApi.removeWorktree(currentRepoPath, path, force);
      set({ worktrees: remaining, loading: false });

      // 删掉的正好是当前工作区：退回到主工作区（理论上主工作区不会是删除目标）。
      const stillExists = remaining.some(
        (worktree) => worktree.path === currentWorktreePath,
      );
      if (!stillExists) {
        const fallback = remaining.find((worktree) => worktree.isMain) ?? remaining[0] ?? null;
        if (fallback) {
          await get().openRepo(fallback.path);
        } else {
          set({
            repo: null,
            currentRepoPath: null,
            currentWorktreePath: null,
            currentBranch: null,
            branches: EMPTY_BRANCHES,
          });
        }
      } else {
        await get().refreshBranches();
      }
      return null;
    } catch (error) {
      set({ loading: false });
      return normalizeError(error);
    }
  },

  checkoutBranch: async (branch) => {
    const { currentWorktreePath, currentBranch, currentRepoPath } = get();
    if (!currentWorktreePath) {
      return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    }
    if (branch === currentBranch) return null;

    set({ loading: true });
    try {
      const repo = await gitApi.checkoutBranch(currentWorktreePath, branch);
      const branches = await gitApi.getBranches(currentWorktreePath);
      const worktrees = await gitApi.getWorktrees(currentRepoPath ?? currentWorktreePath);
      const previousBase = get().baseBranch;
      const baseStillExists =
        previousBase !== null && branches.local.some((item) => item.name === previousBase);

      set({
        repo,
        branches,
        worktrees,
        currentBranch: repo.currentBranch,
        baseBranch: baseStillExists
          ? previousBase
          : pickBaseBranch(branches, repo.currentBranch),
        loading: false,
      });
      return null;
    } catch (error) {
      set({ loading: false });
      return normalizeError(error);
    }
  },

  restoreLastRepo: async () => {
    let lastPath: string | null = null;
    try {
      lastPath = localStorage.getItem(LAST_REPO_KEY);
    } catch {
      lastPath = null;
    }
    if (!lastPath) return;

    const restored = await get().openRepo(lastPath, { silent: true });
    if (!restored) {
      try {
        localStorage.removeItem(LAST_REPO_KEY);
      } catch {
        // 忽略：storage 不可用时无需处理。
      }
    }
  },

  clearError: () => set({ error: null }),
}));

/** 当前上下文对应的 worktree 记录（找不到时返回 null）。 */
export function useActiveWorktree(): WorktreeInfo | null {
  return useRepoStore((state) => state.worktrees.find((w) => w.path === state.currentWorktreePath) ?? null);
}
