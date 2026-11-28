import { create } from 'zustand';
import { operationApi } from '@/api/git';
import { normalizeError } from '@/api/errors';
import { useRepoStore } from '@/stores/useRepoStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { AppErrorPayload, OperationState, SyncOutcome } from '@/api/types';

/**
 * Phase 5：合并 / 变基的进行中状态。
 *
 * 与 Phase 3 的 worktree 写操作保持一致：失败不写全局 error，返回 `AppErrorPayload`
 * 让触发点（ActionBar / 状态横幅）就地提示。成功或进入冲突态后统一刷新
 * 分支、工作区与提交历史。
 */
interface OperationStoreState {
  state: OperationState | null;
  loading: boolean;
  /** 正在执行的动作：merge / rebase / continue / abort / skip */
  busy: string | null;
  error: AppErrorPayload | null;

  load(): Promise<void>;
  merge(branch: string): Promise<SyncOutcome | null>;
  rebase(upstream: string): Promise<SyncOutcome | null>;
  continueOp(): Promise<SyncOutcome | null>;
  abortOp(): Promise<SyncOutcome | null>;
  skipOp(): Promise<SyncOutcome | null>;
  clear(): void;
}

function worktreePath(): string | null {
  return useRepoStore.getState().currentWorktreePath;
}

/** 合并 / 变基会同时改变 HEAD、分支与工作区，三处都要刷。 */
function refreshEverything(): void {
  const path = worktreePath();
  useWorkspaceStore.getState().notifyRepoChanged();
  void useRepoStore.getState().refreshHead();
  void useRepoStore.getState().refreshBranches();
  if (path) void useOperationStore.getState().load();
}

export const useOperationStore = create<OperationStoreState>((set) => ({
  state: null,
  loading: false,
  busy: null,
  error: null,

  load: async () => {
    const path = worktreePath();
    if (!path) {
      set({ state: null, loading: false, error: null });
      return;
    }
    set({ loading: true });
    try {
      const state = await operationApi.getState(path);
      if (worktreePath() !== path) return;
      set({ state, loading: false, error: null });
    } catch (error) {
      if (worktreePath() !== path) return;
      set({ loading: false, error: normalizeError(error) });
    }
  },

  merge: async (branch) => {
    const path = worktreePath();
    if (!path) return null;
    set({ busy: 'merge', error: null });
    try {
      const outcome = await operationApi.mergeBranch(path, branch, true);
      set({ state: outcome.state, busy: null });
      refreshEverything();
      return outcome;
    } catch (error) {
      const failure = normalizeError(error);
      set({ busy: null, error: failure });
      return null;
    }
  },

  rebase: async (upstream) => {
    const path = worktreePath();
    if (!path) return null;
    set({ busy: 'rebase', error: null });
    try {
      const outcome = await operationApi.rebaseOnto(path, upstream);
      set({ state: outcome.state, busy: null });
      refreshEverything();
      return outcome;
    } catch (error) {
      const failure = normalizeError(error);
      set({ busy: null, error: failure });
      return null;
    }
  },

  continueOp: async () => {
    const path = worktreePath();
    if (!path) return null;
    set({ busy: 'continue', error: null });
    try {
      const outcome = await operationApi.continueOperation(path);
      set({ state: outcome.state, busy: null });
      refreshEverything();
      return outcome;
    } catch (error) {
      const failure = normalizeError(error);
      set({ busy: null, error: failure });
      return null;
    }
  },

  abortOp: async () => {
    const path = worktreePath();
    if (!path) return null;
    set({ busy: 'abort', error: null });
    try {
      const outcome = await operationApi.abortOperation(path);
      set({ state: outcome.state, busy: null });
      refreshEverything();
      return outcome;
    } catch (error) {
      const failure = normalizeError(error);
      set({ busy: null, error: failure });
      return null;
    }
  },

  skipOp: async () => {
    const path = worktreePath();
    if (!path) return null;
    set({ busy: 'skip', error: null });
    try {
      const outcome = await operationApi.skipOperation(path);
      set({ state: outcome.state, busy: null });
      refreshEverything();
      return outcome;
    } catch (error) {
      const failure = normalizeError(error);
      set({ busy: null, error: failure });
      return null;
    }
  },

  clear: () => set({ state: null, loading: false, busy: null, error: null }),
}));
