import { useEffect, useRef } from 'react';
import { App as AntdApp, Spin } from 'antd';
import { TopNav } from '@/components/layout/TopNav';
import { Sidebar } from '@/components/layout/Sidebar';
import { RightPane } from '@/components/layout/RightPane';
import { useRepoStore } from '@/stores/useRepoStore';
import { formatErrorDetail } from '@/api/errors';

/** 把 store 里的 IPC 错误统一弹成 Antd notification（技术方案 5.3 注）。 */
function ErrorToaster() {
  const error = useRepoStore((state) => state.error);
  const clearError = useRepoStore((state) => state.clearError);
  const { notification } = AntdApp.useApp();

  useEffect(() => {
    if (!error) return;
    notification.error({
      key: 'repo-error',
      message: '操作失败',
      description: (
        <span style={{ whiteSpace: 'pre-wrap' }}>{formatErrorDetail(error)}</span>
      ),
      duration: 6,
    });
    clearError();
  }, [clearError, error, notification]);

  return null;
}

export default function App() {
  const restoreLastRepo = useRepoStore((state) => state.restoreLastRepo);
  const loading = useRepoStore((state) => state.loading);
  const bootstrapped = useRef(false);

  useEffect(() => {
    // React StrictMode 会双跑 effect，这里用 ref 保证只恢复一次上次的仓库。
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    void restoreLastRepo();
  }, [restoreLastRepo]);

  return (
    <div className="app-shell">
      <TopNav />
      <div className="app-body">
        <Sidebar />
        <RightPane />
      </div>
      {loading && (
        <div className="app-loading" role="status">
          <Spin size="small" /> <span>正在读取仓库…</span>
        </div>
      )}
      <ErrorToaster />
    </div>
  );
}
