import { useCallback, useEffect, useState } from 'react';
import { App, Spin } from 'antd';
import { workspaceApi } from '@/api/git';
import { formatErrorDetail, normalizeError } from '@/api/errors';
import { fileStatusMeta } from '@/lib/fileStatus';
import { formatDateTime } from '@/lib/time';
import { useRepoStore } from '@/stores/useRepoStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { CommitFile, FileDiff } from '@/api/types';
import { DiffView } from './DiffView';
import { useT } from '@/i18n';

/**
 * 左栏选中某个贮藏时的视图：文件清单 + Diff + 恢复/弹出/删除。
 */
export function StashView({ index }: { index: number }) {
  const { message } = App.useApp();
  const t = useT();
  const worktreePath = useRepoStore((state) => state.currentWorktreePath);
  const stashes = useWorkspaceStore((state) => state.stashes);

  const [files, setFiles] = useState<CommitFile[]>([]);
  const [selected, setSelected] = useState<CommitFile | null>(null);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [loading, setLoading] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);

  const stash = stashes.find((item) => item.index === index) ?? null;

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

  return (
    <div className="workspace-view">
      <div className="workspace-view__list">
        <header className="stash-header">
          <div className="stash-header__title" title={stash?.message}>
            {stash?.message ?? `stash@{${index}}`}
          </div>
          <div className="stash-header__meta">
            {stash ? formatDateTime(stash.timestamp) : ''}
            {stash && (
              <>
                {' · '}
                <code>{stash.hash.slice(0, 7)}</code>
              </>
            )}
          </div>
        </header>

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
              </div>
            );
          })
        )}
      </div>

      <div className="workspace-view__diff">
        <DiffView diff={diff} loading={diffLoading} />
      </div>
    </div>
  );
}
