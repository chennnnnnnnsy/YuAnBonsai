import { useEffect, useRef } from 'react';
import { App as AntdApp, Spin } from 'antd';
import { TopNav } from '@/components/layout/TopNav';
import { Sidebar } from '@/components/layout/Sidebar';
import { RightPane } from '@/components/layout/RightPane';
import { useRepoStore } from '@/stores/useRepoStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { formatErrorDetail } from '@/api/errors';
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
        <span style={{ whiteSpace: 'pre-wrap' }}>{formatErrorDetail(payload)}</span>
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
