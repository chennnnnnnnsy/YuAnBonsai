import { useState } from 'react';
import { Alert, App, Button, Modal, Tag } from 'antd';
import { DeleteOutlined, ExclamationCircleOutlined } from '@ant-design/icons';
import { useRepoStore } from '@/stores/useRepoStore';
import { basename } from '@/lib/path';
import { formatErrorDetail } from '@/api/errors';
import type { AppErrorPayload, WorktreeInfo } from '@/api/types';

interface WorktreeManagerModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * 工作区管理（技术方案 4.2.2 的删除防呆）。
 *
 * 两步删除：
 * 1. 先不带 force 请求，让后端给出真实判定（脏 / 锁定 / 主工作区）；
 * 2. 只有 `WORKTREE_DIRTY` 或 `WORKTREE_LOCKED` 才升级成"强制删除"确认，
 *    其余错误就地展示，不诱导用户去点危险按钮。
 */
export function WorktreeManagerModal({ open, onClose }: WorktreeManagerModalProps) {
  const { message } = App.useApp();
  const worktrees = useRepoStore((state) => state.worktrees);
  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);
  const removeWorktree = useRepoStore((state) => state.removeWorktree);

  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [error, setError] = useState<AppErrorPayload | null>(null);
  const [pending, setPending] = useState<{ worktree: WorktreeInfo; error: AppErrorPayload } | null>(
    null,
  );

  const handleRemove = async (worktree: WorktreeInfo, force: boolean) => {
    setBusyPath(worktree.path);
    setError(null);
    const failure = await removeWorktree(worktree.path, force);
    setBusyPath(null);

    if (!failure) {
      setPending(null);
      message.success(`已删除工作区 ${basename(worktree.path)}`);
      return;
    }

    // 只有"能靠 force 解决"的两类错误才升级为强制删除确认。
    if (!force && (failure.code === 'WORKTREE_DIRTY' || failure.code === 'WORKTREE_LOCKED')) {
      setPending({ worktree, error: failure });
      return;
    }

    setPending(null);
    setError(failure);
  };

  return (
    <>
      <Modal
        open={open}
        title="管理工作区（Worktree）"
        width={680}
        footer={null}
        onCancel={onClose}
        destroyOnHidden
      >
        {error && (
          <Alert
            type="error"
            showIcon
            className="worktree-form__alert"
            message={error.message}
            description={error.detail ? <pre className="worktree-form__detail">{error.detail}</pre> : undefined}
          />
        )}

        <div className="worktree-list">
          {worktrees.map((worktree) => {
            const isCurrent = worktree.path === currentWorktreePath;
            return (
              <div className="worktree-row" key={worktree.path}>
                <div className="worktree-row__main">
                  <div className="worktree-row__name">
                    {worktree.path.split(/[\\/]/).filter(Boolean).pop()}
                    {worktree.isMain && (
                      <Tag bordered={false} color="default">
                        主工作区
                      </Tag>
                    )}
                    {isCurrent && (
                      <Tag bordered={false} color="green">
                        当前
                      </Tag>
                    )}
                    {worktree.isLocked && (
                      <Tag bordered={false} color="orange">
                        已锁定
                      </Tag>
                    )}
                  </div>
                  <div className="worktree-row__meta">
                    <span>{worktree.branch ?? 'detached HEAD'}</span>
                    <span className="worktree-row__hash">{worktree.shortHead || '—'}</span>
                  </div>
                  <div className="worktree-row__path" title={worktree.path}>
                    {worktree.path}
                  </div>
                </div>
                <Button
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  disabled={worktree.isMain || busyPath !== null}
                  loading={busyPath === worktree.path}
                  onClick={() => handleRemove(worktree, false)}
                >
                  删除
                </Button>
              </div>
            );
          })}
        </div>

        <p className="worktree-modal__hint">
          主工作区不可删除；删除前会检查未提交改动，被拦下时可选择强制删除。
        </p>
      </Modal>

      <Modal
        open={pending !== null}
        title={
          <span>
            <ExclamationCircleOutlined style={{ color: '#C08552', marginRight: 8 }} />
            确认强制删除？
          </span>
        }
        okText="强制删除"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        confirmLoading={busyPath !== null}
        onCancel={() => setPending(null)}
        onOk={() => pending && handleRemove(pending.worktree, true)}
      >
        {pending && (
          <>
            <p>{pending.error.message}</p>
            {pending.error.detail && (
              <pre className="worktree-form__detail">{formatErrorDetail(pending.error)}</pre>
            )}
            <p className="worktree-modal__hint">
              强制删除会丢弃该工作区里未提交的改动，且不可恢复。
            </p>
          </>
        )}
      </Modal>
    </>
  );
}
