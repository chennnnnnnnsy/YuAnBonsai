import { useEffect, useRef } from 'react';
import { App as AntdApp, Spin } from 'antd';
import { TopNav } from '@/components/layout/TopNav';
import { Sidebar } from '@/components/layout/Sidebar';
import { RightPane } from '@/components/layout/RightPane';
import { useRepoStore } from '@/stores/useRepoStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { errorText, formatErrorDetail } from '@/api/errors';
import { watcherApi } from '@/api/git';
import { listen } from '@tauri-apps/api/event';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useNavStore } from '@/stores/useNavStore';
import { useT } from '@/i18n';

/** 把 store 里的 IPC 错误统一弹成 Antd notification（技术方案 5.3 注）。 */
function ErrorToaster() {
  const t = useT();
  const error = useRepoStore((state) => state.error);
  const clearError = useRepoStore((state) => state.clearError);
  const projectError = useProjectStore((state) => state.error);
  const clearProjectError = useProjectStore((state) => state.clearError);
  const { notification } = AntdApp.useApp();

  const payload = error ?? projectError;

  useEffect(() => {
    if (!payload) return;
    notification.error({
      key: 'app-error',
      message: t('error.title'),
      description: (
        <span style={{ whiteSpace: 'pre-wrap' }}>{formatErrorDetail({ ...payload, message: errorText(payload, t) })}</span>
      ),
      duration: 6,
    });
    if (error) clearError();
    if (projectError) clearProjectError();
  }, [payload, error, projectError, clearError, clearProjectError, notification, t]);

  return null;
}

export default function App() {
  const t = useT();
  const bootstrap = useProjectStore((state) => state.bootstrap);
  const loading = useRepoStore((state) => state.loading);
  const bootstrapped = useRef(false);

  useEffect(() => {
    // React StrictMode 会双跑 effect，这里用 ref 保证只恢复一次上次的项目。
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    void bootstrap();
  }, [bootstrap]);

  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);

  // 外部改动：文件变化刷新状态，HEAD/refs 变化刷新分支与提交图。
  useEffect(() => {
    if (!currentWorktreePath) return;
    void watcherApi.watchWorktree(currentWorktreePath).catch(() => {
      // 监听失败不影响主流程（例如裸仓库或权限不足），静默降级为手动刷新。
    });
  }, [currentWorktreePath]);

  useEffect(() => {
    let filesTimer: number | undefined;
    let repoTimer: number | undefined;
    const unlisteners: Array<() => void> = [];
    let disposed = false;

    void listen('workspace://files-changed', () => {
      window.clearTimeout(filesTimer);
      filesTimer = window.setTimeout(() => {
        const store = useWorkspaceStore.getState();
        if (store.files.length >= 0) void store.refresh();
      }, 250);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else unlisteners.push(unlisten);
    });

    void listen('workspace://repo-changed', () => {
      window.clearTimeout(repoTimer);
      repoTimer = window.setTimeout(async () => {
        await useRepoStore.getState().refreshHead();
        void useRepoStore.getState().refreshBranches();
        useWorkspaceStore.getState().notifyRepoChanged();
        // 外部 checkout 后，右栏仍停留在旧分支名上；跟随 HEAD 更新选中项。
        const repo = useRepoStore.getState();
        const nav = useNavStore.getState();
        if (nav.selection?.type === 'LOCAL_BRANCH' && repo.currentBranch && !repo.isDetached) {
          nav.select({ type: 'LOCAL_BRANCH', name: repo.currentBranch });
        }
      }, 250);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else unlisteners.push(unlisten);
    });

    // 兜底：窗口重新聚焦时无条件刷新一次，防止 watch 丢事件。
    let lastFocus = 0;
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocus < 2000) return;
      lastFocus = now;
      void useWorkspaceStore.getState().refresh();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      disposed = true;
      window.clearTimeout(filesTimer);
      window.clearTimeout(repoTimer);
      window.removeEventListener('focus', onFocus);
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, []);

  return (
    <div className="app-shell">
      <TopNav />
      <div className="app-body">
        <Sidebar />
        <RightPane />
      </div>
      {loading && (
        <div className="app-loading" role="status">
          <Spin size="small" /> <span>{t('app.loading')}</span>
        </div>
      )}
      <ErrorToaster />
    </div>
  );
}
