import { useCallback, useEffect, useState } from 'react';
import { App, Button, Spin, Tooltip } from 'antd';
import { ColumnWidthOutlined } from '@ant-design/icons';

import { workspaceApi } from '@/api/git';
import { formatErrorDetail, normalizeError } from '@/api/errors';
import { fileStatusMeta } from '@/lib/fileStatus';
import { useRepoStore } from '@/stores/useRepoStore';
import type { CommitFile, FileDiff } from '@/api/types';
import { DiffView } from './DiffView';
import { DiffModal } from './DiffModal';
import { SplitPane } from './SplitPane';
import { useT } from '@/i18n';

/**
 * 左栏选中某个贮藏时的视图：左侧文件清单、右侧内嵌单栏 Diff；
 * 行尾按钮才打开两栏对比弹窗。
 */
export function StashView({ index }: { index: number }) {
  const { message } = App.useApp();
  const t = useT();
  const worktreePath = useRepoStore((state) => state.currentWorktreePath);

  const [files, setFiles] = useState<CommitFile[]>([]);
  const [selected, setSelected] = useState<CommitFile | null>(null);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [loading, setLoading] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const [modalFile, setModalFile] = useState<CommitFile | null>(null);

  const openDiff = useCallback(
    async (file: CommitFile) => {
      if (!worktreePath) return;
      setSelected(file);
      setDiff(null);
      setDiffLoading(true);
      try {
        setDiff(await workspaceApi.getStashFileDiff(worktreePath, index, file.path));
      } catch (failure) {
        message.error(formatErrorDetail(normalizeError(failure)));
      } finally {
        setDiffLoading(false);
      }
    },
    [index, message, worktreePath],
  );

  useEffect(() => {
    if (!worktreePath) return;
    let cancelled = false;
    setLoading(true);
    setFiles([]);
    setSelected(null);
    setDiff(null);
    void (async () => {
      try {
        const next = await workspaceApi.getStashFiles(worktreePath, index);
        if (cancelled) return;
        setFiles(next);
        if (next.length > 0) await openDiff(next[0]);
      } catch (failure) {
        if (!cancelled) message.error(formatErrorDetail(normalizeError(failure)));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [index, message, openDiff, worktreePath]);

  if (!worktreePath) return null;

  const list = (
    <div className="stash-files">
      {loading ? (
        <div className="workspace-view__status">
          <Spin size="small" />
          <span>{t('stash.loading')}</span>
        </div>
      ) : files.length === 0 ? (
        <div className="file-group__empty">{t('stash.empty')}</div>
      ) : (
        files.map((file) => {
          const meta = fileStatusMeta(file.status);
          return (
            <div
              key={file.path}
              className={`file-row${selected?.path === file.path ? ' is-selected' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => void openDiff(file)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  void openDiff(file);
                }
              }}
            >
              <span className={`file-row__badge file-row__badge--${meta.tone}`} title={meta.label}>
                {meta.letter}
              </span>
              <span className="file-row__path">{file.path}</span>
              <span className="file-row__stat file-row__stat--add">+{file.added}</span>
              <span className="file-row__stat file-row__stat--del">-{file.deleted}</span>
              <span className="file-row__actions" onClick={(event) => event.stopPropagation()}>
                <Tooltip title={t('workspace.openDiff')}>
                  <Button
                    type="text"
                    size="small"
                    icon={<ColumnWidthOutlined />}
                    onClick={() => setModalFile(file)}
                  />
                </Tooltip>
              </span>
            </div>
          );
        })
      )}
    </div>
  );

  return (
    <div className="workspace-view">
      <SplitPane
        left={list}
        right={
          <div className="workspace-preview">
            <DiffView diff={diff} loading={diffLoading} emptyText={t('stash.previewEmpty')} />
          </div>
        }
      />
      <DiffModal
        worktreePath={worktreePath}
        file={modalFile}
        stashIndex={index}
        onClose={() => setModalFile(null)}
      />
    </div>
  );
}
