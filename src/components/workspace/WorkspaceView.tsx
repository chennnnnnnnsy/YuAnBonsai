import { useCallback, useEffect, useState } from 'react';
import { App, Alert, Empty, Spin, Tooltip } from 'antd';
import { PlusOutlined, MinusOutlined } from '@ant-design/icons';
import { workspaceApi } from '@/api/git';
import { formatErrorDetail, normalizeError } from '@/api/errors';
import { fileStatusMeta } from '@/lib/fileStatus';
import { useRepoStore } from '@/stores/useRepoStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useOperationStore } from '@/stores/useOperationStore';
import { MergeEditor } from '@/components/merge/MergeEditor';
import type { FileDiff, FileStatus } from '@/api/types';
import { DiffView } from './DiffView';

/**
 * 工作区视图：上半部是 Staged / Unstaged 两组文件，下半部是选中文件的 Diff。
 *
 * 列表本身很小（几十到几百行），用普通 DOM 足矣；性能红线针对的是提交历史那种
 * 上万行的大列表，那里才必须虚拟滚动。
 */
export function WorkspaceView() {
  const { message } = App.useApp();
  const worktreePath = useRepoStore((state) => state.currentWorktreePath);
  const files = useWorkspaceStore((state) => state.files);
  const loading = useWorkspaceStore((state) => state.loading);
  const error = useWorkspaceStore((state) => state.error);
  const load = useWorkspaceStore((state) => state.load);
  const stage = useWorkspaceStore((state) => state.stage);
  const unstage = useWorkspaceStore((state) => state.unstage);
  const reloadOperation = useOperationStore((state) => state.load);

  const [selected, setSelected] = useState<FileStatus | null>(null);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);

  useEffect(() => {
    void load();
  }, [worktreePath, load]);

  // 刷新后选中的那条改动可能已经不存在（被提交 / 被取消暂存）
  useEffect(() => {
    if (!selected) return;
    const stillThere = files.some(
      (file) => file.path === selected.path && file.staged === selected.staged,
    );
    if (!stillThere) {
      setSelected(null);
      setDiff(null);
    }
  }, [files, selected]);

  const openDiff = useCallback(
    async (file: FileStatus) => {
      if (!worktreePath) return;
      setSelected(file);
      setDiff(null);
      // 冲突文件走三栏合并，不读普通 Diff
      if (file.status === 'conflicted') {
        setDiffLoading(false);
        return;
      }
      setDiffLoading(true);
      try {
        const next = await workspaceApi.getFileDiff(worktreePath, file.path, file.staged);
        setDiff(next);
      } catch (failure) {
        message.error(formatErrorDetail(normalizeError(failure)));
      } finally {
        setDiffLoading(false);
      }
    },
    [message, worktreePath],
  );

  const toggleStage = useCallback(
    async (file: FileStatus) => {
      const failure = file.staged ? await unstage(file) : await stage(file);
      if (failure) {
        message.error(formatErrorDetail(failure));
        return;
      }
      // 暂存状态翻转后，同一条改动要按新的 staged 值重新读 Diff
      if (selected && selected.path === file.path) {
        await openDiff({ ...file, staged: !file.staged });
      }
    },
    [openDiff, selected, stage, unstage, message],
  );

  const conflictResolved = useCallback(async () => {
    await load();
    await reloadOperation();
  }, [load, reloadOperation]);

  const conflicted = files.filter((file) => file.status === 'conflicted');

  const staged = files.filter((file) => file.status !== 'conflicted' && file.staged);
  const unstaged = files.filter((file) => file.status !== 'conflicted' && !file.staged);

  return (
    <div className="workspace-view">
      <div className="workspace-view__list">
        {error && (
          <Alert
            type="error"
            showIcon
            className="workspace-view__alert"
            message={error.message}
            description={error.detail}
          />
        )}

        {loading && files.length === 0 ? (
          <div className="workspace-view__status">
            <Spin size="small" />
            <span>正在读取工作区状态…</span>
          </div>
        ) : files.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="工作区是干净的，没有未提交的改动"
            className="workspace-view__empty"
          />
        ) : (
          <>
            {conflicted.length > 0 && (
              <FileGroup
                title="冲突"
                hint="逐个选中，用三栏合并挑选保留的行；全部解决后点顶部「继续」"
                files={conflicted}
                selected={selected}
                onOpen={openDiff}
                onToggle={toggleStage}
                showToggle={false}
                tone="conflict"
              />
            )}
            <FileGroup
              title="已暂存"
              hint="这些改动会进入下一次提交"
              files={staged}
              selected={selected}
              onOpen={openDiff}
              onToggle={toggleStage}
            />
            <FileGroup
              title="未暂存"
              hint="工作区里的改动，暂存后才会被提交"
              files={unstaged}
              selected={selected}
              onOpen={openDiff}
              onToggle={toggleStage}
            />
          </>
        )}
      </div>

      <div className="workspace-view__diff">
        {selected?.status === 'conflicted' ? (
          <MergeEditor path={selected.path} onResolved={() => void conflictResolved()} />
        ) : (
          <DiffView diff={diff} loading={diffLoading} />
        )}
      </div>
    </div>
  );
}

function FileGroup({
  title,
  hint,
  files,
  selected,
  onOpen,
  onToggle,
  showToggle = true,
  tone,
}: {
  title: string;
  hint: string;
  files: FileStatus[];
  selected: FileStatus | null;
  onOpen(file: FileStatus): void;
  onToggle(file: FileStatus): void;
  showToggle?: boolean;
  tone?: 'conflict';
}) {
  return (
    <section className={`file-group${tone ? ` file-group--${tone}` : ''}`}>
      <header className="file-group__header">
        <span className="file-group__title">{title}</span>
        <span className="file-group__count">{files.length}</span>
        <span className="file-group__hint">{hint}</span>
      </header>

      {files.length === 0 ? (
        <div className="file-group__empty">无</div>
      ) : (
        files.map((file) => {
          const meta = fileStatusMeta(file.status);
          const active =
            selected !== null && selected.path === file.path && selected.staged === file.staged;
          return (
            <div
              key={`${file.path}-${file.staged ? 'staged' : 'worktree'}`}
              className={`file-row${active ? ' is-selected' : ''}`}
              role="button"
              tabIndex={0}
              title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
              onClick={() => onOpen(file)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onOpen(file);
                }
              }}
            >
              <span className={`file-row__badge file-row__badge--${meta.tone}`} title={meta.label}>
                {meta.letter}
              </span>
              <span className="file-row__path">{file.path}</span>
              {file.oldPath && <span className="file-row__old">{file.oldPath}</span>}
              {showToggle && (
              <Tooltip title={file.staged ? '取消暂存' : '暂存此文件'}>
                <button
                  type="button"
                  className="file-row__action"
                  aria-label={file.staged ? '取消暂存' : '暂存'}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggle(file);
                  }}
                >
                  {file.staged ? <MinusOutlined /> : <PlusOutlined />}
                </button>
              </Tooltip>
              )}
            </div>
          );
        })
      )}
    </section>
  );
}
