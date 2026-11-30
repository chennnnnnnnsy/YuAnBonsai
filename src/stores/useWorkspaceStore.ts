import { create } from 'zustand';
import { workspaceApi } from '@/api/git';
import { normalizeError } from '@/api/errors';
import { useRepoStore } from '@/stores/useRepoStore';
import type { AppErrorPayload, FileStatus, StashInfo } from '@/api/types';

/**
 * Phase 4 的工作区状态。
 *
 * 写操作同样返回 `AppErrorPayload | null` 而不是写全局 error：
 * 暂存 / 提交的触发点就在右栏，失败原因应该贴着按钮显示，而不是飘到窗口角落。
 * 提交成功后会推进 `revision`，提交历史（虚拟列表）据此重新拉取。
 */
interface WorkspaceState {
  files: FileStatus[];
  stashes: StashInfo[];
  loading: boolean;
  error: AppErrorPayload | null;
  /** 每次产生新提交就自增，驱动提交历史刷新 */
  revision: number;

  load(): Promise<void>;
  refresh(): Promise<void>;
  stage(file: FileStatus): Promise<AppErrorPayload | null>;
  unstage(file: FileStatus): Promise<AppErrorPayload | null>;
  stageAll(): Promise<AppErrorPayload | null>;
  unstageAll(): Promise<AppErrorPayload | null>;
  discardAll(): Promise<AppErrorPayload | null>;
  discardFile(file: FileStatus): Promise<AppErrorPayload | null>;
  commit(message: string): Promise<AppErrorPayload | null>;
  stashSave(message?: string): Promise<AppErrorPayload | null>;
  stashApply(index: number): Promise<AppErrorPayload | null>;
  stashPop(index: number): Promise<AppErrorPayload | null>;
  stashDrop(index: number): Promise<AppErrorPayload | null>;
  stashDropMany(indices: number[]): Promise<AppErrorPayload | null>;
  /** 合并 / 变基 / 检出后调用：推进 revision 让提交历史重拉，并刷新文件列表 */
  notifyRepoChanged(): void;
}

function worktreePath(): string | null {
  return useRepoStore.getState().currentWorktreePath;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  files: [],
  stashes: [],
  loading: false,
  error: null,
  revision: 0,

  load: async () => {
    const path = worktreePath();
    if (!path) {
      set({ files: [], stashes: [], loading: false, error: null });
      return;
    }

    set({ loading: true, error: null });
    try {
      const [files, stashes] = await Promise.all([
        workspaceApi.getWorkspaceStatus(path),
        workspaceApi.getStashes(path),
      ]);
      // 期间用户可能切了工作区，晚到的响应直接丢弃
      if (worktreePath() !== path) return;
      set({ files, stashes, loading: false });
    } catch (error) {
      if (worktreePath() !== path) return;
      set({ loading: false, error: normalizeError(error) });
    }
  },

  refresh: async () => {
    await get().load();
  },

  notifyRepoChanged: () => {
    set((state) => ({ revision: state.revision + 1 }));
    void get().load();
  },

  stage: async (file) => {
    const path = worktreePath();
    if (!path) return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    try {
      await workspaceApi.stageFile(path, file.path);
      await get().refresh();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  unstage: async (file) => {
    const path = worktreePath();
    if (!path) return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    try {
      await workspaceApi.unstageFile(path, file.path);
      await get().refresh();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  stageAll: async () => {
    const path = worktreePath();
    if (!path) return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    try {
      await workspaceApi.stageAll(path);
      await get().refresh();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  unstageAll: async () => {
    const path = worktreePath();
    if (!path) return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    try {
      await workspaceApi.unstageAll(path);
      await get().refresh();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  discardAll: async () => {
    const path = worktreePath();
    if (!path) return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    try {
      await workspaceApi.discardAll(path, true);
      await get().refresh();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  discardFile: async (file) => {
    const path = worktreePath();
    if (!path) return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    try {
      await workspaceApi.discardFile(path, file.path, file.status === 'untracked');
      await get().refresh();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  commit: async (message) => {
    const path = worktreePath();
    if (!path) return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    try {
      await workspaceApi.commit(path, message);
      await get().refresh();
      await useRepoStore.getState().refreshBranches();
      set((state) => ({ revision: state.revision + 1 }));
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  stashSave: async (message) => {
    const path = worktreePath();
    if (!path) return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    try {
      await workspaceApi.stashSave(path, message);
      await get().refresh();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  stashApply: async (index) => {
    const path = worktreePath();
    if (!path) return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    try {
      await workspaceApi.stashApply(path, index);
      await get().refresh();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  stashPop: async (index) => {
    const path = worktreePath();
    if (!path) return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    try {
      await workspaceApi.stashPop(path, index);
      await get().refresh();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  stashDrop: async (index) => {
    const path = worktreePath();
    if (!path) return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    try {
      await workspaceApi.stashDrop(path, index);
      await get().refresh();
      return null;
    } catch (error) {
      return normalizeError(error);
    }
  },

  stashDropMany: async (indices) => {
    const path = worktreePath();
    if (!path) return { code: 'INVALID_ARGUMENT', message: '请先打开一个仓库' };
    // stash 编号随删除前移，必须从大到小删，否则会删错条目。
    const ordered = [...new Set(indices)].sort((a, b) => b - a);
    try {
      for (const index of ordered) {
        await workspaceApi.stashDrop(path, index);
      }
      await get().refresh();
      return null;
    } catch (error) {
      await get().refresh();
      return normalizeError(error);
    }
  },
}));
