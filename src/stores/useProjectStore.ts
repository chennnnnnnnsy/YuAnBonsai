import { create } from 'zustand';
import { projectApi } from '@/api/git';
import { normalizeError } from '@/api/errors';
import { useRepoStore } from '@/stores/useRepoStore';
import { useNavStore } from '@/stores/useNavStore';
import { useViewStore } from '@/stores/useViewStore';
import type { AppErrorPayload, ProjectEntry } from '@/api/types';

const LAST_PROJECT_KEY = 'bonsaiyuan:last-project';

interface ProjectState {
  projects: ProjectEntry[];
  /** 当前项目的主工作区绝对路径 */
  currentProjectPath: string | null;
  loading: boolean;
  error: AppErrorPayload | null;

  /** 启动时载入项目列表，并静默恢复上次打开的项目。 */
  bootstrap(): Promise<void>;
  openProject(path: string, options?: { silent?: boolean }): Promise<boolean>;
  removeProject(path: string, deleteDisk: boolean): Promise<AppErrorPayload | null>;
  createProject(path: string): Promise<AppErrorPayload | null>;
  cloneProject(url: string, target: string): Promise<AppErrorPayload | null>;
  clearCurrent(): void;
  clearError(): void;
}

function rememberLast(path: string) {
  try {
    localStorage.setItem(LAST_PROJECT_KEY, path);
  } catch {
    // localStorage 不可用时下次启动退回项目列表第一项。
  }
}

function readLast(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

export const useProjectStore = create<ProjectState>((set, get) => ({
  projects: [],
  currentProjectPath: null,
  loading: false,
  error: null,

  bootstrap: async () => {
    set({ loading: true });
    try {
      const projects = await projectApi.loadProjects();
      set({ projects });

      const last = readLast();
      const candidates = [
        ...(last ? [last] : []),
        ...projects.map((project) => project.path),
      ].filter((path, index, list) => list.indexOf(path) === index);

      for (const path of candidates) {
        const opened = await get().openProject(path, { silent: true });
        if (opened) {
          set({ loading: false });
          return;
        }
      }
      set({ loading: false });
    } catch (error) {
      set({ loading: false, error: normalizeError(error) });
    }
  },

  openProject: async (path, options) => {
    if (!path) return false;
    const opened = await useRepoStore.getState().openRepo(path, { silent: options?.silent });
    if (!opened) return false;

    const repoState = useRepoStore.getState();
    if (repoState.currentBranch && !repoState.isDetached) {
      useNavStore.getState().select({ type: 'LOCAL_BRANCH', name: repoState.currentBranch });
      useViewStore.getState().setMainView('FILE_LIST');
    } else {
      useNavStore.getState().reset();
      useViewStore.getState().setMainView('COMMIT_GRAPH');
    }

    const repoPath = useRepoStore.getState().repo?.rootPath ?? path;
    try {
      const projects = await projectApi.touchProject(repoPath);
      set({ projects, currentProjectPath: repoPath, error: null });
      rememberLast(repoPath);
    } catch (error) {
      // 配置写失败不应该挡住打开仓库本身
      set({ currentProjectPath: repoPath, error: normalizeError(error) });
      rememberLast(repoPath);
    }
    return true;
  },

  removeProject: async (path, deleteDisk) => {
    set({ loading: true });
    try {
      const projects = await projectApi.removeProject(path, deleteDisk);
      set({ projects, loading: false });

      if (get().currentProjectPath === path) {
        const fallback = projects[0];
        if (fallback) {
          await get().openProject(fallback.path, { silent: true });
        } else {
          get().clearCurrent();
        }
      }
      return null;
    } catch (error) {
      set({ loading: false });
      return normalizeError(error);
    }
  },

  createProject: async (path) => {
    set({ loading: true });
    try {
      const entry = await projectApi.initProject(path);
      const projects = await projectApi.loadProjects();
      set({ projects, loading: false });
      await get().openProject(entry.path, { silent: true });
      return null;
    } catch (error) {
      set({ loading: false });
      return normalizeError(error);
    }
  },

  cloneProject: async (url, target) => {
    set({ loading: true });
    try {
      const entry = await projectApi.cloneProject(url, target);
      const projects = await projectApi.loadProjects();
      set({ projects, loading: false });
      await get().openProject(entry.path, { silent: true });
      return null;
    } catch (error) {
      set({ loading: false });
      return normalizeError(error);
    }
  },

  clearCurrent: () => {
    set({ currentProjectPath: null });
    useRepoStore.setState({
      repo: null,
      currentRepoPath: null,
      currentWorktreePath: null,
      currentBranch: null,
      isDetached: false,
      worktrees: [],
      branches: { local: [], remote: [], tags: [] },
      error: null,
    });
    try {
      localStorage.removeItem(LAST_PROJECT_KEY);
    } catch {
      // 忽略
    }
  },

  clearError: () => set({ error: null }),
}));
