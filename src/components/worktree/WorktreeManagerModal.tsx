import { useMemo, useState } from 'react';
import { App, Button, Input, Modal, Tag, Tooltip, Typography } from 'antd';
import { DeleteOutlined, LockOutlined, PlusOutlined } from '@ant-design/icons';
import { useRepoStore } from '@/stores/useRepoStore';
import { useT } from '@/i18n';
import { basename } from '@/lib/path';
import type { AppErrorPayload, WorktreeInfo } from '@/api/types';
import { CreateWorktreeModal } from './CreateWorktreeModal';

interface WorktreeManagerModalProps {
  open: boolean;
  onClose(): void;
}

export function WorktreeManagerModal({ open, onClose }: WorktreeManagerModalProps) {
  const t = useT();
  const { message, modal } = App.useApp();
  const worktrees = useRepoStore((state) => state.worktrees);
  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);
  const removeWorktree = useRepoStore((state) => state.removeWorktree);
  const [pending, setPending] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [keyword, setKeyword] = useState('');

  const filtered = useMemo(() => {
    const value = keyword.trim().toLowerCase();
    if (!value) return worktrees;
    return worktrees.filter(
      (worktree) =>
        basename(worktree.path).toLowerCase().includes(value) ||
        (worktree.branch ?? '').toLowerCase().includes(value) ||
        worktree.path.toLowerCase().includes(value),
    );
  }, [worktrees, keyword]);

  const remove = async (worktree: WorktreeInfo, force: boolean): Promise<AppErrorPayload | null> => {
    setPending(worktree.path);
    const failure = await removeWorktree(worktree.path, force);
    setPending(null);
    if (!failure) {
      message.success(
        t('worktree.removeBody', { name: basename(worktree.path) }).replace(/[?？]/g, ''),
      );
    }
    return failure;
  };

  const confirmRemove = (worktree: WorktreeInfo) => {
    modal.confirm({
      title: t('worktree.removeTitle'),
      content: t('worktree.removeBody', { name: basename(worktree.path) }),
      okText: t('common.delete'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      onOk: async () => {
        const failure = await remove(worktree, false);
        if (!failure) return;
        if (failure.code !== 'WORKTREE_DIRTY' && failure.code !== 'WORKTREE_LOCKED') {
          message.error(`${failure.message}${failure.detail ? ` — ${failure.detail}` : ''}`);
          return;
        }
        // 只有「能靠 force 解决」的两类错误才升级为强制删除确认。
        modal.confirm({
          title: t('worktree.removeTitle'),
          content: (
            <div>
              <Typography.Paragraph>
                {failure.code === 'WORKTREE_DIRTY' ? t('worktree.removeDirty') : t('worktree.removeLocked')}
              </Typography.Paragraph>
              <Typography.Paragraph type="danger" strong style={{ marginBottom: 0 }}>
                {failure.detail}
              </Typography.Paragraph>
            </div>
          ),
          okText: t('worktree.forceRemove'),
          okButtonProps: { danger: true },
          cancelText: t('common.cancel'),
          onOk: async () => {
            const forced = await remove(worktree, true);
            if (forced) message.error(forced.message);
          },
        });
      },
    });
  };

  return (
    <Modal open={open} title={t('worktree.manageTitle')} footer={null} onCancel={onClose} width={600}>
      <Input
        allowClear
        size="small"
        className="manager-search"
        placeholder={t('worktree.searchPlaceholder')}
        value={keyword}
        onChange={(event) => setKeyword(event.target.value)}
      />
      <div className="worktree-list">
        {filtered.map((worktree) => {
          const isCurrent = worktree.path === currentWorktreePath;
          return (
            <div className="worktree-row" key={worktree.path}>
              <div className="worktree-row__main">
                <div className="worktree-row__name">
                  {basename(worktree.path)}
                  {worktree.isMain && (
                    <Tag bordered={false}>{t('worktree.mainBadge')}</Tag>
                  )}
                  {isCurrent && (
                    <Tag color="green" bordered={false}>
                      {t('worktree.currentBadge')}
                    </Tag>
                  )}
                  {worktree.isLocked && (
                    <Tag icon={<LockOutlined />} bordered={false}>
                      {t('worktree.lockedBadge')}
                    </Tag>
                  )}
                </div>
                <div className="worktree-row__branch">
                  {worktree.branch ?? (worktree.isDetached ? t('worktree.detached') : '—')}
                  <span className="worktree-row__hash">{worktree.shortHead}</span>
                </div>
                <div className="worktree-row__path">{worktree.path}</div>
              </div>
              <Tooltip title={worktree.isMain ? t('worktree.mainHint') : undefined}>
                <Button
                  danger
                  icon={<DeleteOutlined />}
                  disabled={worktree.isMain}
                  loading={pending === worktree.path}
                  onClick={() => confirmRemove(worktree)}
                >
                  {t('common.delete')}
                </Button>
              </Tooltip>
            </div>
          );
        })}
      </div>
      <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
        {t('worktree.mainHint')}
      </Typography.Paragraph>
      <div className="worktree-modal__footer">
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
          {t('sidebar.newWorktree')}
        </Button>
        <Button onClick={onClose}>{t('common.close')}</Button>
      </div>
      <CreateWorktreeModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </Modal>
  );
}
