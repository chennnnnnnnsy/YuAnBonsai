import { useCallback } from 'react';
import { App as AntdApp } from 'antd';
import { open as openDirectoryDialog } from '@tauri-apps/plugin-dialog';
import { useRepoStore } from '@/stores/useRepoStore';
import { normalizeError } from '@/api/errors';

/**
 * 「打开仓库」的统一入口：弹出系统目录选择框 -> open_repo -> 刷新 store。
 * 失败时由 store 写入 error，App 顶层的 ErrorToaster 负责弹 notification。
 */
export function useOpenRepo() {
  const openRepo = useRepoStore((state) => state.openRepo);
  const { notification } = AntdApp.useApp();

  return useCallback(async () => {
    try {
      const selected = await openDirectoryDialog({
        directory: true,
        multiple: false,
        title: '选择 Git 仓库目录',
      });
      if (typeof selected !== 'string') return;
      await openRepo(selected);
    } catch (error) {
      const payload = normalizeError(error);
      notification.error({
        message: '无法打开目录选择器',
        description: payload.message,
      });
    }
  }, [notification, openRepo]);
}
