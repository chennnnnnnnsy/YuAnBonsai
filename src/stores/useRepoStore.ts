import { create } from 'zustand';
import { branchApi, gitApi } from '@/api/git';
import { normalizeError } from '@/api/errors';
import type {
  AppErrorPayload,
  BranchList,
  CreateWorktreeInput,
  RepoInfo,
  WorktreeInfo,
} from '@/api/types';

const LAST_REPO_KEY = 'yuanbonsai:last-repo-path';

const EMPTY_BRANCHES: BranchList = { local: [], remote: [], tags: [] };

/** 新建 worktree 的入参：repoPath 由 store 补齐，switchTo 决定建完是否切过去。 */
export type CreateWorktreeOptions = Omit<CreateWorktreeInput, 'repoPath'> & {
  switchTo?: boolean;
};

interface RepoState {
  /** 主工作区路径（多 worktree 时固定指向 main worktree） */
  currentRepoPath: string | null;
  /** 当前上下文的工作区路径（提交历史、文件状态都基于它） */
  currentWorktreePath: string | null;
  currentBranch: string | null;
  isDetached: boolean;
  worktrees: WorktreeInfo[];
  repo: RepoInfo | null;
  branches: BranchList;
  loading: boolean;
  error: AppErrorPayload | null;

  openRepo(path: string, options?: { silent?: boolean }): Promise<boolean>;
  selectWorktree(path: string): Promise<void>;
  /** 点左栏分支：切到绑定它的工作区（一个分支最多绑定一个 worktree）。 */
  selectBranch(branch: string): Promise<boolean | AppErrorPayload | null>;
  refreshWorktrees(): Promise<void>;
  refreshBranches(): Promise<void>;
  refreshHead(): Promise<void>;
  createWorktree(options: CreateWorktreeOptions): Promise<AppErrorPayload | null>;
  removeWorktree(path: string, force: boolean): Promise<AppErrorPayload | null>;
  checkoutBranch(branch: string): Promise<AppErrorPayload | null>;
  checkoutRemote(remoteRef: string, localName: string): Promise<AppErrorPayload | null>;
  createBranch(name: string, startPoint?: string, track?: boolean): Promise<AppErrorPayload | null>;
  deleteBranch(name: string, force: boolean): Promise<AppErrorPayload | null>;
  /** 删除绑定了其他工作区的分支：工作区一起删。 */
  deleteBranchWithWorktree(branch: string, force: boolean): Promise<AppErrorPayload | null>;
  renameBranch(oldName: string, newName: string): Promise<AppErrorPayload | null>;
  createTag(name: string, message?: string, target?: string): Promise<AppErrorPayload | null>;
  restoreLastRepo(): Promise<void>;
  clearError(): void;
}

export const useRepoStore = create<RepoState>((set, get) => ({
  currentRepoPath: null,
  currentWorktreePath: null,
  currentBranch: null,
  isDetached: false,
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
      const mainWorktree = worktrees.find((item) => item.isMain);
      const current = worktrees.find((item) => item.path === repo.rootPath);

      set({
        repo,
        worktrees,
        branches,
        currentWorktreePath: repo.rootPath,
        currentRepoPath: mainWorktree?.path ?? repo.rootPath,
        currentBranch: repo.currentBranch,
        isDetached: repo.isDetached || Boolean(current?.isDetached),
        loading: false,
      });

      try {
        localStorage.setItem(LAST_REPO_KEY, repo.rootPath);
      } catch {
        // 隐私模式下 localStorage 可能不可写，忽略即可，不影响主流程。
      }
      return true;
    } catch (error) {
      set({ loading: false, error: options?.silent ? null : normalizeError(error) });
      return false;
    }
  },

  selectWorktree: async (path) => {
    if (!path || path === get().currentWorktreePath) return;
    await get().openRepo(path);
  },

  selectBranch: async (branch) => {
    const state = get();
    const target = state.worktrees.find((item) => item.branch === branch);
    if (target) {
      if (target.path === state.currentWorktreePath) return true;
      const ok = await state.openRepo(target.path, { silent: true });
      return ok ? true : get().error;
    }
    // 没有工作区绑定的分支：在主工作区里直接 checkout。
    return state.checkoutBranch(branch);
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
        currentBranch: current?.branch ?? repo.currentBranch,
        isDetached: Boolean(current?.isDetached) || repo.isDetached,
      });
    } catch (error) {
      set({ error: normalizeError(error) });
    }
  },

  createWorktree: async (options) => {
    const { currentRepoPath } = get();
    if (!currentRepoPath) {
      return { code: 'INVALID_ARGUMENT', message: 'No repository open' };
    }

    set({ loading: true });
    try {
      const { switchTo, ...rest } = options;
      const created = await gitApi.createWorktree({ ...rest, repoPath: currentRepoPath });
      await get().refreshWorktrees();
      await get().refreshBranches();
      set({ loading: false });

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
      return { code: 'INVALID_ARGUMENT', message: 'No repository open' };
    }

    set({ loading: true });
    try {
      const remaining = await gitApi.removeWorktree(currentRepoPath, path, force);
      set({ worktrees: remaining, loading: false });

      const stillExists = remaining.some((worktree) => worktree.path === currentWorktreePath);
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
            isDetached: false,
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
    const { currentWorktreePath, currentBranch } = get();
    if (!currentWorktreePath) {
      return { code: 'INVALID_ARGUMENT', message: 'No repository open' };
    }
    if (branch === currentBranch) return null;

    set({ loading: true });
    try {
      const repo = await gitApi.checkoutBranch(currentWorktreePath, branch);
      await get().refreshBranches();
      await get().refreshWorktrees();
      set({
        repo,
        currentBranch: repo.currentBranch,
        isDetached: repo.isDetached,
        loading: false,
      });
      return null;
    } catch (error) {
      set({ loading: false });
      return normalizeError(error);
    }
  },

  checkoutRemote: async (remoteRef, localName) => {
    const { currentWorktreePath } = get();
    if (!currentWorktreePath) {
      return { code: 'INVALID_ARGUMENT', message: 'No repository open' };
    }
    set({ loading: true });
    try {
      const repo = await branchApi.checkoutRemote(currentWorktreePath, remoteRef, localName);
      await get().refreshBranches();
      await get().refreshWorktrees();
      set({ repo, currentBranch: repo.currentBranch, isDetached: false, loading: false });
      return null;
    } catch (error) {
      set({ loading: false });
      return normalizeError(error);
    }
  },

  createBranch: async (name, startPoint, track) => {
    const { currentWorktreePath } = get();
    if (!currentWorktreePath) return { code: 'INVALID_ARGUMENT', message: 'No repository open' };
    try {
      await branchApi.createBranch(currentWorktreePath, name, startPoint, track);
      await get().refreshBranches();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  deleteBranch: async (name, force) => {
    const { currentWorktreePath } = get();
    if (!currentWorktreePath) return { code: 'INVALID_ARGUMENT', message: 'No repository open' };
    try {
      await branchApi.deleteBranch(currentWorktreePath, name, force);
      await get().refreshBranches();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  deleteBranchWithWorktree: async (branch, force) => {
    const { currentRepoPath, currentWorktreePath } = get();
    const repoPath = currentRepoPath ?? currentWorktreePath;
    if (!repoPath) return { code: 'INVALID_ARGUMENT', message: 'No repository open' };
    try {
      await branchApi.deleteBranchWithWorktree(repoPath, branch, force);
      await get().refreshBranches();
      await get().refreshWorktrees();
      // 当前工作区可能被一起删掉了，回退到主工作区
      const state = get();
      const stillThere = state.worktrees.some((item) => item.path === state.currentWorktreePath);
      if (!stillThere) {
        const main = state.worktrees.find((item) => item.isMain);
        if (main) await get().selectWorktree(main.path);
        else await get().openRepo(repoPath, { silent: true });
      }
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  renameBranch: async (oldName, newName) => {
    const { currentWorktreePath } = get();
    if (!currentWorktreePath) return { code: 'INVALID_ARGUMENT', message: 'No repository open' };
    try {
      await branchApi.renameBranch(currentWorktreePath, oldName, newName);
      await get().refreshBranches();
      await get().refreshWorktrees();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  createTag: async (name, message, target) => {
    const { currentWorktreePath } = get();
    if (!currentWorktreePath) return { code: 'INVALID_ARGUMENT', message: 'No repository open' };
    try {
      await branchApi.createTag(currentWorktreePath, name, message, target);
      await get().refreshBranches();
      return null;
    } catch (error) {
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
  return useRepoStore(
    (state) => state.worktrees.find((w) => w.path === state.currentWorktreePath) ?? null,
  );
}

/** 按分支名找绑定它的工作区（主工作区也参与）。 */
export function useWorktreeForBranch(branch: string | null): WorktreeInfo | null {
  return useRepoStore((state) =>
    branch ? (state.worktrees.find((w) => w.branch === branch) ?? null) : null,
  );
}
