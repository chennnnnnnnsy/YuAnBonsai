import { useEffect, useMemo, useState } from 'react';
import { Alert, Modal, Spin, Typography } from 'antd';
import { workspaceApi } from '@/api/git';
import { normalizeError } from '@/api/errors';
import { useT } from '@/i18n';
import type { CommitFile, FileDiff, FileStatus } from '@/api/types';

interface Cell {
  number: number | null;
  content: string;
  kind: 'context' | 'add' | 'del';
}

type Row = { left?: Cell; right?: Cell; header?: string };

/**
 * 把按顺序排列的 diff 行拼成左右对照：连续删除与连续新增按行号对齐成同一行，
 * 上下文行两侧都出现，hunk 头单独占一行。
 */
function buildRows(diff: FileDiff): Row[] {
  const rows: Row[] = [];
  for (const hunk of diff.hunks) {
    rows.push({ header: hunk.header });
    const lines = hunk.lines;
    let index = 0;
    while (index < lines.length) {
      const line = lines[index];
      if (line.kind === 'context') {
        rows.push({
          left: { number: line.oldNumber, content: line.content, kind: 'context' },
          right: { number: line.newNumber, content: line.content, kind: 'context' },
        });
        index += 1;
        continue;
      }
      const deletions: Cell[] = [];
      const additions: Cell[] = [];
      while (index < lines.length && lines[index].kind !== 'context') {
        const change = lines[index];
        if (change.kind === 'del') {
          deletions.push({ number: change.oldNumber, content: change.content, kind: 'del' });
        } else {
          additions.push({ number: change.newNumber, content: change.content, kind: 'add' });
        }
        index += 1;
      }
      const count = Math.max(deletions.length, additions.length);
      for (let offset = 0; offset < count; offset += 1) {
        rows.push({ left: deletions[offset], right: additions[offset] });
      }
    }
  }
  return rows;
}

interface DiffModalProps {
  worktreePath: string;
  file: FileStatus | CommitFile | null;
  /** 传入时改为读取该贮藏里文件的差异。 */
  stashIndex?: number;
  onClose(): void;
}

export function DiffModal({ worktreePath, file, stashIndex, onClose }: DiffModalProps) {
  const t = useT();
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const untracked =
    stashIndex === undefined && file !== null && 'staged' in file && file.status === 'untracked' && !file.staged;

  useEffect(() => {
    if (!file) {
      setDiff(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    const request =
      stashIndex === undefined
        ? workspaceApi.getFileDiff(worktreePath, file.path, 'staged' in file ? file.staged : false)
        : workspaceApi.getStashFileDiff(worktreePath, stashIndex, file.path);
    request
      .then((next) => {
        if (!cancelled) setDiff(next);
      })
      .catch((caught) => {
        if (!cancelled) setError(normalizeError(caught).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [worktreePath, file, stashIndex]);

  const rows = useMemo(() => (diff ? buildRows(diff) : []), [diff]);

  const title = file ? file.path : t('workspace.openDiff');

  return (
    <Modal
      open={Boolean(file)}
      title={
        <div className="diff-modal__title">
          <span>{title}</span>
          {diff && (
            <span className="diff-modal__stat">
              <span className="diff-stat__add">+{diff.added}</span>
              <span className="diff-stat__del">-{diff.deleted}</span>
            </span>
          )}
        </div>
      }
      onCancel={onClose}
      footer={null}
      width={1180}
      destroyOnHidden
      styles={{ body: { padding: 0 } }}
    >
      <div className="diff-modal">
        {loading && (
          <div className="diff-modal__status">
            <Spin />
          </div>
        )}
        {error && (
          <div className="diff-modal__status">
            <Alert type="error" showIcon message={error} />
          </div>
        )}
        {!loading && !error && diff && diff.isBinary && (
          <div className="diff-modal__status">
            <Typography.Text type="secondary">{t('workspace.binary')}</Typography.Text>
          </div>
        )}
        {!loading && !error && diff && !diff.isBinary && rows.length === 0 && (
          <div className="diff-modal__status">
            <Typography.Text type="secondary">{t('workspace.noDiff')}</Typography.Text>
          </div>
        )}
        {!loading && !error && diff && !diff.isBinary && rows.length > 0 && (
          <>
            {untracked ? (
              <div className="side-diff side-diff--single">
                <div className="side-diff__scroll">
                  {rows.map((row, index) =>
                    row.header ? (
                      <div className="side-diff__hunk" key={`h-${index}`}>
                        {row.header}
                      </div>
                    ) : (
                      <div className="side-diff__row" key={`r-${index}`}>
                        <div className="side-code side-code--add">
                          <span className="side-code__num">{row.right?.number ?? ''}</span>
                          <span className="side-code__text">{row.right?.content ?? ''}</span>
                        </div>
                      </div>
                    ),
                  )}
                </div>
              </div>
            ) : (
              <div className="side-diff">
                <div className="side-diff__head">
                  <span>{t('diff.old')}</span>
                  <span>{t('diff.new')}</span>
                </div>
                <div className="side-diff__scroll">
                  {rows.map((row, index) =>
                    row.header ? (
                      <div className="side-diff__hunk" key={`h-${index}`}>
                        {row.header}
                      </div>
                    ) : (
                      <div className="side-diff__row" key={`r-${index}`}>
                        <div
                          className={`side-code${
                            row.left ? ` side-code--${row.left.kind}` : ' side-code--empty'
                          }`}
                        >
                          <span className="side-code__num">{row.left?.number ?? ''}</span>
                          <span className="side-code__text">{row.left?.content ?? ''}</span>
                        </div>
                        <div
                          className={`side-code${
                            row.right ? ` side-code--${row.right.kind}` : ' side-code--empty'
                          }`}
                        >
                          <span className="side-code__num">{row.right?.number ?? ''}</span>
                          <span className="side-code__text">{row.right?.content ?? ''}</span>
                        </div>
                      </div>
                    ),
                  )}
                </div>
              </div>
            )}
            {diff.truncated && (
              <div className="diff-modal__truncated">{t('workspace.truncated')}</div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
