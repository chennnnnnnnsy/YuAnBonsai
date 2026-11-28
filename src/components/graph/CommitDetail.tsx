import { useCallback, useEffect, useState } from 'react';
import { Button, Spin } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import { workspaceApi } from '@/api/git';
import { fileStatusMeta } from '@/lib/fileStatus';
import { formatDateTime, formatRelativeTime } from '@/lib/time';
import type { CommitFile, CommitNode, FileDiff } from '@/api/types';
import { DiffView } from '@/components/workspace/DiffView';
import { useT } from '@/i18n';

/**
 * 提交详情：元信息 + 该提交改动的文件清单 + 选中文件的 Diff。
 * 文件清单来自 `get_commit_files`，Diff 来自 `get_commit_file_diff`（两者都走 git2）。
 */
export function CommitDetail({
  commit,
  worktreePath,
  onClose,
}: {
  commit: CommitNode;
  worktreePath: string | null;
  onClose(): void;
}) {
  const t = useT();
  const [files, setFiles] = useState<CommitFile[]>([]);
  const [selected, setSelected] = useState<CommitFile | null>(null);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [loading, setLoading] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openDiff = useCallback(
    async (file: CommitFile) => {
      if (!worktreePath) return;
      setSelected(file);
      setDiff(null);
      setDiffLoading(true);
      try {
        setDiff(await workspaceApi.getCommitFileDiff(worktreePath, commit.hash, file.path));
        setError(null);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure));
      } finally {
        setDiffLoading(false);
      }
    },
    [commit.hash, worktreePath],
  );

  useEffect(() => {
    if (!worktreePath) return;
    let cancelled = false;
    setFiles([]);
    setSelected(null);
    setDiff(null);
    setError(null);
    setLoading(true);
    void (async () => {
      try {
        const next = await workspaceApi.getCommitFiles(worktreePath, commit.hash);
        if (cancelled) return;
        setFiles(next);
        if (next.length > 0) await openDiff(next[0]);
      } catch (failure) {
        if (!cancelled) {
          setError(failure instanceof Error ? failure.message : String(failure));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [commit.hash, openDiff, worktreePath]);

  return (
    <section className="commit-detail">
      <header className="commit-detail__header">
        <div className="commit-detail__heading">
          <div className="commit-detail__title" title={commit.message}>
            {commit.message}
          </div>
          <div className="commit-detail__meta">
            {commit.author} · {formatDateTime(commit.timestamp)} ·{' '}
            {formatRelativeTime(commit.timestamp)}
          </div>
        </div>
        <Button
          type="text"
          size="small"
          icon={<CloseOutlined />}
          aria-label={t('graph.closeDetail')}
          onClick={onClose}
        />
      </header>

      <div className="commit-detail__facts">
        <span className="commit-detail__label">commit</span>
        <code className="commit-detail__value">{commit.hash}</code>
        {commit.parents.length > 0 && (
          <>
            <span className="commit-detail__label">parent</span>
            <code className="commit-detail__value">{commit.parents.join(' ')}</code>
          </>
        )}
      </div>

      <div className="commit-detail__body">
        <div className="commit-detail__files">
          <div className="file-group__header">
            <span className="file-group__title">{t('graph.changedFiles')}</span>
            <span className="file-group__count">{files.length}</span>
          </div>
          {loading ? (
            <div className="workspace-view__status">
              <Spin size="small" />
            </div>
          ) : files.length === 0 ? (
            <div className="file-group__empty">{t('graph.emptyCommit')}</div>
          ) : (
            files.map((file) => {
              const meta = fileStatusMeta(file.status);
              return (
                <div
                  key={file.path}
                  className={`file-row${selected?.path === file.path ? ' is-selected' : ''}`}
                  role="button"
                  tabIndex={0}
                  title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                  onClick={() => void openDiff(file)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      void openDiff(file);
                    }
                  }}
                >
                  <span
                    className={`file-row__badge file-row__badge--${meta.tone}`}
                    title={meta.label}
                  >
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

        <div className="commit-detail__diff">
          {error ? (
            <div className="diff-view diff-view--status">{error}</div>
          ) : (
            <DiffView diff={diff} loading={diffLoading} emptyText={t('graph.pickFile')} />
          )}
        </div>
      </div>
    </section>
  );
}
