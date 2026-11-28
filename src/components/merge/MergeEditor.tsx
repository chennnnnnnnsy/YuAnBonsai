import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, Empty, Spin, Tooltip } from 'antd';
import { CheckOutlined, ReloadOutlined } from '@ant-design/icons';
import { operationApi } from '@/api/git';
import { formatErrorDetail, normalizeError } from '@/api/errors';
import { useRepoStore } from '@/stores/useRepoStore';
import { useT } from '@/i18n';
import type { ConflictChunk, ConflictFile } from '@/api/types';

/**
 * 行级三栏合并。
 *
 * 左 / 右是「我方 / 对方」的完整原文，中间是最终写回工作区的内容。
 * Rust 侧把两个版本对齐成 chunk（same / ours / theirs / both / conflict），
 * 这里只做两件事：让用户给每个 conflict chunk 选一边，然后把结果拼起来写回。
 *
 * 注意标签：rebase 时 ours 是上游、theirs 是待重放的提交，与 merge 正好相反，
 * 所以界面文案一律来自 `sideLabel(file.oursLabel, t)` / `sideLabel(file.theirsLabel, t)`。
 */
type Choice = 'ours' | 'theirs' | 'both' | null;

function initialChoice(chunk: ConflictChunk): Choice {
  switch (chunk.kind) {
    case 'theirs':
      return 'theirs';
    case 'both':
      return 'both';
    case 'conflict':
      return null;
    default:
      return 'ours';
  }
}

function linesFor(chunk: ConflictChunk, choice: Choice): string[] {
  if (chunk.kind === 'theirs') return chunk.theirsLines;
  if (chunk.kind === 'both') return [...chunk.oursLines, ...chunk.theirsLines];
  if (chunk.kind === 'conflict' && choice === null) return [];
  if (choice === 'theirs') return chunk.theirsLines;
  if (choice === 'both') return [...chunk.oursLines, ...chunk.theirsLines];
  return chunk.oursLines;
}

/** 冲突块的一边可能是空的（纯新增 / 纯删除），行数取三者最大值保证行对齐。 */
function rowsOf(chunk: ConflictChunk, choice: Choice) {
  const result = linesFor(chunk, choice);
  const count = Math.max(chunk.oursLines.length, chunk.theirsLines.length, result.length, 1);
  return Array.from({ length: count }, (_, index) => ({
    ours: chunk.oursLines[index],
    oursNumber: index < chunk.oursLines.length ? chunk.oursStart + index + 1 : null,
    theirs: chunk.theirsLines[index],
    theirsNumber: index < chunk.theirsLines.length ? chunk.theirsStart + index + 1 : null,
    result: result[index],
  }));
}

const SIDE_KEY: Record<string, string> = {
  current: 'merge.role.current',
  incoming: 'merge.role.incoming',
  upstream: 'merge.role.upstream',
  replay: 'merge.role.replay',
};

/** 后端只给角色键（current / incoming / upstream / replay），语言由前端决定。 */
function sideLabel(role: string, t: (key: string) => string): string {
  return t(SIDE_KEY[role] ?? role);
}

export function MergeEditor({
  path,
  onResolved,
  hideTitle = false,
}: {
  path: string;
  onResolved(): void;
  /** 弹窗里标题已经显示路径，隐藏内嵌标题避免重复。 */
  hideTitle?: boolean;
}) {
  const { message } = App.useApp();
  const t = useT();
  const worktreePath = useRepoStore((state) => state.currentWorktreePath);

  const [file, setFile] = useState<ConflictFile | null>(null);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!worktreePath) return;
    setLoading(true);
    setError(null);
    try {
      const next = await operationApi.getConflictFile(worktreePath, path);
      setFile(next);
      setChoices(next.chunks.map(initialChoice));
    } catch (failure) {
      setError(formatErrorDetail(normalizeError(failure)));
    } finally {
      setLoading(false);
    }
  }, [path, worktreePath]);

  useEffect(() => {
    void load();
  }, [load]);

  const unresolved = useMemo(
    () =>
      file
        ? file.chunks.reduce(
            (count, chunk, index) =>
              count + (chunk.kind === 'conflict' && choices[index] === null ? 1 : 0),
            0,
          )
        : 0,
    [file, choices],
  );

  const pick = (index: number, choice: Choice) => {
    setChoices((prev) => prev.map((value, i) => (i === index ? choice : value)));
  };

  const pickAll = (choice: Choice) => {
    setChoices((prev) =>
      prev.map((value, index) =>
        file?.chunks[index]?.kind === 'conflict' ? choice : value,
      ),
    );
  };

  const save = async () => {
    if (!worktreePath || !file) return;
    const lines = file.chunks.flatMap((chunk, index) => linesFor(chunk, choices[index] ?? null));
    const content = lines.length === 0 ? '' : lines.join('\n') + (file.trailingNewline ? '\n' : '');
    setSaving(true);
    try {
      await operationApi.saveConflictResolution(worktreePath, file.path, content);
      message.success(t('merge.resolved', { path: file.path }));
      onResolved();
    } catch (failure) {
      message.error(formatErrorDetail(normalizeError(failure)));
    } finally {
      setSaving(false);
    }
  };

  /** 二进制或超长文件不做行级合并，只能整文件选一边。 */
  const takeWholeSide = async (side: 'ours' | 'theirs') => {
    if (!worktreePath || !file) return;
    setSaving(true);
    try {
      await operationApi.resolveSide(worktreePath, file.path, side);
      message.success(t('merge.applied', { label: side === 'ours' ? sideLabel(file.oursLabel, t) : sideLabel(file.theirsLabel, t) }));
      onResolved();
    } catch (failure) {
      message.error(formatErrorDetail(normalizeError(failure)));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="merge-editor merge-editor--status">
        <Spin size="small" />
        <span>{t('merge.reading')}</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="merge-editor merge-editor--status">
        <Alert type="error" showIcon message={t('merge.loadFailed')} description={error} />
        <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()}>
          {t('merge.retry')}
        </Button>
      </div>
    );
  }

  if (!file) {
    return (
      <div className="merge-editor merge-editor--status">
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('merge.pickFile')} />
      </div>
    );
  }

  if (file.isBinary || file.truncated) {
    return (
      <div className="merge-editor merge-editor--status">
        <Alert
          type="warning"
          showIcon
          message={file.isBinary ? t('merge.binaryNoMerge') : t('merge.tooLongNoMerge')}
          description={t('merge.wholeSideHint')}
        />
        <div className="merge-editor__binary-actions">
          <Button onClick={() => void takeWholeSide('ours')} loading={saving}>
            {t('merge.takeSide', { label: sideLabel(file.oursLabel, t) })}
          </Button>
          <Button onClick={() => void takeWholeSide('theirs')} loading={saving}>
            {t('merge.takeSide', { label: sideLabel(file.theirsLabel, t) })}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="merge-editor">
      <header className="merge-editor__header">
        {!hideTitle && (
          <div className="merge-editor__title" title={file.path}>
            {file.path}
          </div>
        )}
        <div className="merge-editor__actions">
          <Tooltip title={t('merge.useAllHint', { label: sideLabel(file.oursLabel, t) })}>
            <Button size="small" onClick={() => pickAll('ours')}>
              {t('merge.useAll', { label: sideLabel(file.oursLabel, t) })}
            </Button>
          </Tooltip>
          <Tooltip title={t('merge.useAllHint', { label: sideLabel(file.theirsLabel, t) })}>
            <Button size="small" onClick={() => pickAll('theirs')}>
              {t('merge.useAll', { label: sideLabel(file.theirsLabel, t) })}
            </Button>
          </Tooltip>
          <Tooltip title={unresolved > 0 ? t('merge.unresolvedChunks', { count: unresolved }) : undefined}>
            <span>
              <Button
                type="primary"
                size="small"
                icon={<CheckOutlined />}
                loading={saving}
                disabled={unresolved > 0}
                onClick={() => void save()}
              >
                {t('merge.saveResolved')}
              </Button>
            </span>
          </Tooltip>
        </div>
      </header>

      <div className="merge-editor__legend">
        <span className="merge-legend merge-legend--ours">{sideLabel(file.oursLabel, t)}</span>
        <span className="merge-legend merge-legend--result">{t('merge.result')}</span>
        <span className="merge-legend merge-legend--theirs">{sideLabel(file.theirsLabel, t)}</span>
      </div>

      <div className="merge-editor__body">
        {file.chunks.map((chunk, index) => (
          <ChunkBlock
            key={`${chunk.kind}-${chunk.baseStart}-${index}`}
            chunk={chunk}
            choice={choices[index] ?? null}
            onChoose={(choice) => pick(index, choice)}
          />
        ))}
      </div>

      <footer className="merge-editor__footer">
        <span>
          {t('merge.chunksTotal', { total: file.chunks.length })}
          {unresolved > 0 ? t('merge.chunksPending', { count: unresolved }) : t('merge.chunksDone')}
        </span>
        <span className="merge-editor__footer-hint">
          {t('merge.footerHint')}
        </span>
      </footer>
    </div>
  );
}

function ChunkBlock({
  chunk,
  choice,
  onChoose,
}: {
  chunk: ConflictChunk;
  choice: Choice;
  onChoose(choice: Choice): void;
}) {
  const t = useT();
  const rows = rowsOf(chunk, choice);
  const unresolved = chunk.kind === 'conflict' && choice === null;
  const needsChoice = chunk.kind === 'conflict';

  return (
    <section
      className={`merge-chunk merge-chunk--${chunk.kind}${unresolved ? ' is-unresolved' : ''}`}
    >
      {needsChoice && (
        <div className="merge-chunk__toolbar">
          <span className="merge-chunk__badge">{t('merge.conflictBadge')}</span>
          <Button
            size="small"
            type={choice === 'ours' ? 'primary' : 'default'}
            onClick={() => onChoose('ours')}
          >
            {t('merge.useOurs')}
          </Button>
          <Button
            size="small"
            type={choice === 'theirs' ? 'primary' : 'default'}
            onClick={() => onChoose('theirs')}
          >
            {t('merge.useTheirs')}
          </Button>
          <Button
            size="small"
            type={choice === 'both' ? 'primary' : 'default'}
            onClick={() => onChoose('both')}
          >
            {t('merge.useBoth')}
          </Button>
        </div>
      )}

      <div className="merge-chunk__rows">
        {rows.map((row, index) => (
          <div className="merge-row" key={index}>
            <div className="merge-cell merge-cell--ours">
              <span className="merge-cell__num">{row.oursNumber ?? ''}</span>
              <span className="merge-cell__text">{row.ours}</span>
            </div>
            <div className="merge-cell merge-cell--result">
              <span className="merge-cell__num" />
              <span className="merge-cell__text">
                {unresolved && index === 0 ? (
                  <span className="merge-cell__pending">{t('merge.pendingRow')}</span>
                ) : (
                  row.result
                )}
              </span>
            </div>
            <div className="merge-cell merge-cell--theirs">
              <span className="merge-cell__num">{row.theirsNumber ?? ''}</span>
              <span className="merge-cell__text">{row.theirs}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
