import { useCallback, useEffect, useMemo, useState } from 'react';
import { App, Button, Input, Popconfirm, Space, Spin, Tooltip, Typography } from 'antd';
import {
  CheckOutlined,
  ColumnWidthOutlined,
  FileTextOutlined,
  MergeCellsOutlined,
  PlusOutlined,
  RollbackOutlined,
  UndoOutlined,
} from '@ant-design/icons';

import { workspaceApi } from '@/api/git';
import { formatErrorDetail, normalizeError } from '@/api/errors';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useRepoStore } from '@/stores/useRepoStore';
import { useOperationStore } from '@/stores/useOperationStore';
import { useT } from '@/i18n';
import { DiffModal } from '@/components/workspace/DiffModal';
import { DiffView } from '@/components/workspace/DiffView';
import { MergeModal } from '@/components/workspace/MergeModal';
import { SplitPane } from '@/components/workspace/SplitPane';
import type { FileDiff, FileStatus } from '@/api/types';

const STATUS_LETTER: Record<string, string> = {
  added: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R',
  typechange: 'T',
  conflicted: '!',
  untracked: 'U',
};

const STATUS_CLASS: Record<string, string> = {
  added: 'file-row__badge--add',
  untracked: 'file-row__badge--add',
  deleted: 'file-row__badge--del',
  conflicted: 'file-row__badge--conflict',
  renamed: 'file-row__badge--rename',
  typechange: 'file-row__badge--rename',
  modified: 'file-row__badge--mod',
};

interface GroupProps {
  title: string;
  hint?: string;
  count: number;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

function Group({ title, hint, count, actions, children }: GroupProps) {
  return (
    <section className="file-group">
      <header className="file-group__head">
        <span className="file-group__title">{title}</span>
        <span className="file-group__count">{count}</span>
        {hint && <span className="file-group__hint">{hint}</span>}
        <span className="file-group__actions">{actions}</span>
      </header>
      {children}
    </section>
  );
}

interface RowProps {
  file: FileStatus;
  selected?: boolean;
  onOpen(): void;
  trailing: React.ReactNode;
}

function Row({ file, selected, onOpen, trailing }: RowProps) {
  return (
    <div
      className={`file-row${selected ? ' is-selected' : ''}`}
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      <span className={`file-row__badge ${STATUS_CLASS[file.status] ?? ''}`}>
        {STATUS_LETTER[file.status] ?? '?'}
      </span>
      <span
        className="file-row__path"
        title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
      >
        {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
      </span>
      <span className="file-row__actions" onClick={(event) => event.stopPropagation()}>
        {trailing}
      </span>
    </div>
  );
}

interface WorkspaceViewProps {
  branch: string;
}

export function WorkspaceView({ branch }: WorkspaceViewProps) {
  const t = useT();
  const { message, modal } = App.useApp();
  const files = useWorkspaceStore((state) => state.files);
  const loading = useWorkspaceStore((state) => state.loading);
  const stage = useWorkspaceStore((state) => state.stage);
  const unstage = useWorkspaceStore((state) => state.unstage);
  const stageAll = useWorkspaceStore((state) => state.stageAll);
  const unstageAll = useWorkspaceStore((state) => state.unstageAll);
  const discardAll = useWorkspaceStore((state) => state.discardAll);
  const discardFile = useWorkspaceStore((state) => state.discardFile);
  const commit = useWorkspaceStore((state) => state.commit);
  const stashSave = useWorkspaceStore((state) => state.stashSave);
  const worktreePath = useRepoStore((state) => state.currentWorktreePath);

  const operation = useOperationStore((state) => state.state);
  const loadOperation = useOperationStore((state) => state.load);
  const continueOp = useOperationStore((state) => state.continueOp);
  const abortOp = useOperationStore((state) => state.abortOp);

  const [messageText, setMessageText] = useState('');
  const [busy, setBusy] = useState(false);
  const [previewFile, setPreviewFile] = useState<FileStatus | null>(null);
  const [previewDiff, setPreviewDiff] = useState<FileDiff | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [diffFile, setDiffFile] = useState<FileStatus | null>(null);
  const [mergePath, setMergePath] = useState<string | null>(null);

  useEffect(() => {
    void loadOperation();
  }, [worktreePath, loadOperation]);

  const { conflictFiles, staged, unstaged } = useMemo(() => {
    const conflicts = files.filter((file) => file.status === 'conflicted');
    const stagedFiles = files.filter((file) => file.staged && file.status !== 'conflicted');
    const unstagedFiles = files.filter((file) => !file.staged && file.status !== 'conflicted');
    return { conflictFiles: conflicts, staged: stagedFiles, unstaged: unstagedFiles };
  }, [files]);

  const openPreview = useCallback(
    async (file: FileStatus) => {
      if (!worktreePath) return;
      setPreviewFile(file);
      setPreviewDiff(null);
      setPreviewLoading(true);
      try {
        setPreviewDiff(await workspaceApi.getFileDiff(worktreePath, file.path, file.staged));
      } catch (error) {
        message.error(formatErrorDetail(normalizeError(error)));
      } finally {
        setPreviewLoading(false);
      }
    },
    [message, worktreePath],
  );

  // 刷新后选中的文件可能已经不存在，清掉预览避免展示过期内容。
  useEffect(() => {
    if (previewFile && !files.some((file) => file.path === previewFile.path && file.staged === previewFile.staged)) {
      setPreviewFile(null);
      setPreviewDiff(null);
    }
  }, [files, previewFile]);

  const canCommit = staged.length > 0 && messageText.trim().length > 0;

  const handleCommit = async () => {
    if (!canCommit) return;
    setBusy(true);
    const failure = await commit(messageText.trim());
    setBusy(false);
    if (failure) {
      message.error(`${failure.message}${failure.detail ? ` — ${failure.detail}` : ''}`);
      return;
    }
    setMessageText('');
    message.success(t('workspace.committed'));
    void loadOperation();
  };

  const handleStash = async () => {
    setBusy(true);
    const failure = await stashSave(messageText.trim() || undefined);
    setBusy(false);
    if (failure) {
      message.error(`${failure.message}${failure.detail ? ` — ${failure.detail}` : ''}`);
      return;
    }
    setMessageText('');
    message.success(t('stash.created'));
  };

  const confirmDiscardAll = () => {
    modal.confirm({
      title: t('workspace.discardAllTitle'),
      okText: t('workspace.discardAll'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      content: (
        <div className="discard-confirm">
          <Typography.Paragraph type="danger" strong style={{ marginBottom: 0 }}>
            {t('workspace.discardAllBody')}
          </Typography.Paragraph>
        </div>
      ),
      onOk: async () => {
        const failure = await discardAll();
        if (failure) message.error(failure.message);
      },
    });
  };

  const confirmDiscardFile = (file: FileStatus) => {
    modal.confirm({
      title: t('workspace.discardFileTitle'),
      okText: t('workspace.discard'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      content: (
        <div className="discard-confirm">
          <Typography.Paragraph type="danger" strong style={{ marginBottom: 0 }}>
            {t('workspace.discardFileBody', { path: file.path })}
          </Typography.Paragraph>
        </div>
      ),
      onOk: async () => {
        const failure = await discardFile(file);
        if (failure) message.error(failure.message);
      },
    });
  };

  if (!worktreePath) return null;

  const listPane = (
    <div className={`workspace-groups${files.length === 0 ? ' workspace-groups--empty' : ''}`}>
      {loading && files.length === 0 && (
        <div className="workspace-loading">
          <Spin />
        </div>
      )}

      {operation?.inProgress && (
        <Group
          title={t('workspace.conflicts')}
          hint={
            conflictFiles.length > 0
              ? t('workspace.unresolved', { count: conflictFiles.length })
              : t('workspace.conflictHint')
          }
          count={conflictFiles.length}
          actions={
            <Space size={8}>
              <Button
                size="small"
                type="primary"
                disabled={!operation.canContinue}
                onClick={async () => {
                  const outcome = await continueOp();
                  if (outcome) message.success(t('merge.done'));
                  else {
                    const error = useOperationStore.getState().error;
                    if (error) message.error(error.message);
                  }
                }}
              >
                {t('workspace.continue')}
              </Button>
              {operation.kind === 'rebase' && (
                <Button
                  size="small"
                  disabled={!operation.canSkip}
                  onClick={() => void useOperationStore.getState().skipOp()}
                >
                  {t('workspace.skip')}
                </Button>
              )}
              <Popconfirm
                title={t('workspace.abortTitle')}
                description={t('workspace.abortBody')}
                okText={t('workspace.abort')}
                okButtonProps={{ danger: true }}
                cancelText={t('common.cancel')}
                onConfirm={() => void abortOp()}
              >
                <Button size="small" danger>
                  {t('workspace.abort')}
                </Button>
              </Popconfirm>
            </Space>
          }
        >
          {conflictFiles.map((file) => (
            <Row
              key={`conflict-${file.path}`}
              file={file}
              onOpen={() => setMergePath(file.path)}
              trailing={
                <Tooltip title={t('workspace.openMerge')}>
                  <Button
                    type="text"
                    size="small"
                    icon={<MergeCellsOutlined />}
                    onClick={() => setMergePath(file.path)}
                  />
                </Tooltip>
              }
            />
          ))}
        </Group>
      )}

      <Group
        title={t('workspace.staged')}
        count={staged.length}
        actions={
          staged.length > 0 ? (
            <Tooltip title={t('workspace.unstageAll')}>
              <Button
                type="text"
                size="small"
                icon={<UndoOutlined />}
                onClick={() => void unstageAll()}
              />
            </Tooltip>
          ) : null
        }
      >
        {staged.length === 0 ? (
          <div className="file-group__empty">{t('workspace.noStaged')}</div>
        ) : (
          staged.map((file) => (
            <Row
              key={`staged-${file.path}`}
              file={file}
              selected={previewFile?.path === file.path && previewFile.staged}
              onOpen={() => void openPreview(file)}
              trailing={
                <>
                  <Tooltip title={t('workspace.unstage')}>
                    <Button
                      type="text"
                      size="small"
                      icon={<UndoOutlined />}
                      onClick={() => void unstage(file)}
                    />
                  </Tooltip>
                  <Tooltip title={t('workspace.openDiff')}>
                    <Button
                      type="text"
                      size="small"
                      icon={<ColumnWidthOutlined />}
                      onClick={() => setDiffFile(file)}
                    />
                  </Tooltip>
                  <Tooltip title={t('workspace.discard')}>
                    <Button
                      type="text"
                      size="small"
                      danger
                      icon={<RollbackOutlined />}
                      onClick={() => confirmDiscardFile(file)}
                    />
                  </Tooltip>
                </>
              }
            />
          ))
        )}
      </Group>

      <Group
        title={t('workspace.unstaged')}
        count={unstaged.length}
        actions={
          unstaged.length > 0 ? (
            <>
              <Tooltip title={t('workspace.stageAll')}>
                <Button
                  type="text"
                  size="small"
                  icon={<PlusOutlined />}
                  onClick={() => void stageAll()}
                />
              </Tooltip>
              <Tooltip title={t('workspace.discardAll')}>
                <Button
                  type="text"
                  size="small"
                  danger
                  icon={<RollbackOutlined />}
                  onClick={confirmDiscardAll}
                />
              </Tooltip>
            </>
          ) : null
        }
      >
        {unstaged.length === 0 ? (
          <div className="file-group__empty">{t('workspace.noUnstaged')}</div>
        ) : (
          unstaged.map((file) => (
            <Row
              key={`unstaged-${file.path}`}
              file={file}
              selected={previewFile?.path === file.path && !previewFile.staged}
              onOpen={() => void openPreview(file)}
              trailing={
                <>
                  <Tooltip title={t('workspace.stage')}>
                    <Button
                      type="text"
                      size="small"
                      icon={<CheckOutlined />}
                      onClick={() => void stage(file)}
                    />
                  </Tooltip>
                  <Tooltip title={t('workspace.openDiff')}>
                    <Button
                      type="text"
                      size="small"
                      icon={<ColumnWidthOutlined />}
                      onClick={() => setDiffFile(file)}
                    />
                  </Tooltip>
                </>
              }
            />
          ))
        )}
      </Group>

      {!loading && files.length === 0 && (
        <div className="workspace-empty">
          <FileTextOutlined />
          <span>
            {t('workspace.clean')} · {branch}
          </span>
        </div>
      )}
    </div>
  );

  return (
    <div className="workspace-view">
      <div className="workspace-commit">
        <Input
          value={messageText}
          placeholder={t('workspace.commitMessage')}
          onChange={(event) => setMessageText(event.target.value)}
          onPressEnter={() => void handleCommit()}
          allowClear
        />
        <Button
          type="primary"
          disabled={!canCommit}
          loading={busy}
          onClick={() => void handleCommit()}
        >
          {t('workspace.commit')}
        </Button>
        <Tooltip title={t('workspace.stash')}>
          <Button onClick={() => void handleStash()}>{t('workspace.stash')}</Button>
        </Tooltip>
      </div>

      <SplitPane
        left={listPane}
        right={
          <div className="workspace-preview">
            <DiffView
              diff={previewDiff}
              loading={previewLoading}
              emptyText={t('workspace.previewEmpty')}
            />
          </div>
        }
      />

      <DiffModal worktreePath={worktreePath} file={diffFile} onClose={() => setDiffFile(null)} />
      <MergeModal path={mergePath} onClose={() => setMergePath(null)} />
    </div>
  );
}
