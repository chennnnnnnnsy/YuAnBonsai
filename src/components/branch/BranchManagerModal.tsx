import { useMemo, useState } from 'react';
import { App, Button, Checkbox, Empty, Input, Modal, Space, Tag, Tooltip, Typography } from 'antd';
import { CloudOutlined, DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';

import { useT } from '@/i18n';
import { basename } from '@/lib/path';
import { localNameForRemote } from '@/lib/gitRefs';
import { useRepoStore } from '@/stores/useRepoStore';
import type { AppErrorPayload, BranchInfo } from '@/api/types';
import { NewBranchModal } from './BranchModals';

interface BranchManagerModalProps {
  open: boolean;
  onClose(): void;
}

/** 删除时能用 force 解决的错误码。 */
const FORCEABLE = new Set(['BRANCH_NOT_MERGED', 'WORKTREE_DIRTY', 'WORKTREE_LOCKED']);

export function BranchManagerModal({ open, onClose }: BranchManagerModalProps) {
  const t = useT();
  const { message, modal } = App.useApp();
  const branches = useRepoStore((state) => state.branches);
  const worktrees = useRepoStore((state) => state.worktrees);
  const currentBranch = useRepoStore((state) => state.currentBranch);
  const deleteBranch = useRepoStore((state) => state.deleteBranch);
  const deleteBranchWithWorktree = useRepoStore((state) => state.deleteBranchWithWorktree);
  const renameBranch = useRepoStore((state) => state.renameBranch);
  const createBranch = useRepoStore((state) => state.createBranch);

  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [renameTarget, setRenameTarget] = useState<BranchInfo | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [creatingRemote, setCreatingRemote] = useState<string | null>(null);

  const mainBranch = useMemo(
    () => worktrees.find((item) => item.isMain)?.branch ?? null,
    [worktrees],
  );

  /** 每个分支绑定的工作区（主工作区也绑定，但删除规则不同）。 */
  const boundTo = useMemo(() => {
    const map = new Map<string, { path: string; isMain: boolean }>();
    for (const worktree of worktrees) {
      if (worktree.branch) {
        map.set(worktree.branch, { path: worktree.path, isMain: worktree.isMain });
      }
    }
    return map;
  }, [worktrees]);

  const filteredLocal = useMemo(() => {
    const value = keyword.trim().toLowerCase();
    if (!value) return branches.local;
    return branches.local.filter((branch) => branch.name.toLowerCase().includes(value));
  }, [branches.local, keyword]);

  const filteredRemote = useMemo(() => {
    const value = keyword.trim().toLowerCase();
    if (!value) return branches.remote;
    return branches.remote.filter((branch) => branch.name.toLowerCase().includes(value));
  }, [branches.remote, keyword]);

  const removable = branches.local.filter((branch) => branch.name !== mainBranch);
  const selectableNames = removable
    .filter((branch) => filteredLocal.some((item) => item.name === branch.name))
    .map((branch) => branch.name);
  const allChecked = selectableNames.length > 0 && selected.length === selectableNames.length;

  const toggle = (name: string, checked: boolean) => {
    setSelected((prev) =>
      checked ? Array.from(new Set([...prev, name])) : prev.filter((item) => item !== name),
    );
  };

  const runDelete = async (name: string, force: boolean): Promise<AppErrorPayload | null> => {
    const bound = boundTo.get(name);
    if (bound && !bound.isMain) return deleteBranchWithWorktree(name, force);
    return deleteBranch(name, force);
  };

  const deleteOne = (branch: BranchInfo) => {
    const bound = boundTo.get(branch.name);
    const confirmingBound = Boolean(bound && !bound.isMain);
    modal.confirm({
      title: t('branch.deleteTitle'),
      okText: t('common.delete'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      content: confirmingBound ? (
        <Typography.Paragraph type="danger" strong style={{ marginBottom: 0 }}>
          {t('branch.deleteWithWorktree', { path: bound?.path ?? '' })}
        </Typography.Paragraph>
      ) : (
        t('branch.deleteConfirm', { name: branch.name })
      ),
      onOk: async () => {
        setBusy(true);
        const failure = await runDelete(branch.name, false);
        setBusy(false);
        if (!failure) {
          message.success(t('common.delete'));
          setSelected((prev) => prev.filter((item) => item !== branch.name));
          return;
        }
        if (!FORCEABLE.has(failure.code)) {
          message.error(`${failure.message}${failure.detail ? ` — ${failure.detail}` : ''}`);
          return;
        }
        modal.confirm({
          title: t('branch.forceDeleteTitle'),
          content: (
            <div>
              <Typography.Paragraph>
                {t('branch.forceDeleteBody', { name: branch.name })}
              </Typography.Paragraph>
              {failure.detail && (
                <Typography.Paragraph type="danger" strong style={{ marginBottom: 0 }}>
                  {failure.detail}
                </Typography.Paragraph>
              )}
            </div>
          ),
          okText: t('branch.forceDelete'),
          okButtonProps: { danger: true },
          cancelText: t('common.cancel'),
          onOk: async () => {
            const forced = await runDelete(branch.name, true);
            if (forced) message.error(forced.message);
            else {
              message.success(t('common.delete'));
              setSelected((prev) => prev.filter((item) => item !== branch.name));
            }
          },
        });
      },
    });
  };

  const deleteSelected = () => {
    if (selected.length === 0) return;
    modal.confirm({
      title: t('branch.batchDeleteTitle'),
      content: t('branch.batchDeleteBody', { count: selected.length }),
      okText: t('common.delete'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      onOk: async () => {
        setBusy(true);
        const forceable: string[] = [];
        let removed = 0;
        for (const name of selected) {
          const failure = await runDelete(name, false);
          if (!failure) removed += 1;
          else if (FORCEABLE.has(failure.code)) forceable.push(name);
          else message.error(`${name}: ${failure.message}`);
        }
        setBusy(false);
        if (removed > 0) message.success(t('common.delete'));
        setSelected(forceable);
        if (forceable.length === 0) return;
        modal.confirm({
          title: t('branch.batchDeleteTitle'),
          content: (
            <div>
              <Typography.Paragraph type="danger" strong style={{ marginBottom: 0 }}>
                {t('branch.forceDeleteBody', { name: forceable.join(', ') })}
              </Typography.Paragraph>
            </div>
          ),
          okText: t('branch.forceDelete'),
          okButtonProps: { danger: true },
          cancelText: t('common.cancel'),
          onOk: async () => {
            for (const name of forceable) {
              const failure = await runDelete(name, true);
              if (failure) message.error(`${name}: ${failure.message}`);
            }
            setSelected([]);
          },
        });
      },
    });
  };

  const submitRename = async () => {
    if (!renameTarget) return;
    const next = renameValue.trim();
    if (!next) return;
    setBusy(true);
    const failure = await renameBranch(renameTarget.name, next);
    setBusy(false);
    if (failure) {
      message.error(`${failure.message}${failure.detail ? ` — ${failure.detail}` : ''}`);
      return;
    }
    setRenameTarget(null);
    message.success(t('branch.renameTitle'));
  };

  const createLocalFromRemote = async (remoteName: string) => {
    const localName = localNameForRemote(remoteName);
    if (branches.local.some((branch) => branch.name === localName)) {
      message.warning(t('branch.localExists'));
      return;
    }
    setCreatingRemote(remoteName);
    const failure = await createBranch(localName, remoteName);
    setCreatingRemote(null);
    if (failure) {
      message.error(`${failure.message}${failure.detail ? ` — ${failure.detail}` : ''}`);
      return;
    }
    message.success(t('branch.createdLocal', { name: localName }));
  };

  return (
    <>
      <Modal
        open={open}
        title={t('branch.manageTitle')}
        onCancel={onClose}
        width={820}
        footer={
          <Space>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              {t('branch.newTitleShort')}
            </Button>
            <Button danger disabled={selected.length === 0} loading={busy} onClick={deleteSelected}>
              {t('branch.batchDelete', { count: selected.length })}
            </Button>
          </Space>
        }
      >
        <div className="branch-manager__toolbar branch-manager__toolbar--stacked">
          <Input
            allowClear
            size="small"
            className="manager-search"
            placeholder={t('branch.searchPlaceholder')}
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Typography.Text type="secondary" className="branch-manager__hint">
            {t('branch.manageHint')}
          </Typography.Text>
        </div>

        <div className="manager-section">
          <div className="manager-section__head">
            <Checkbox
              checked={allChecked}
              indeterminate={selected.length > 0 && !allChecked}
              disabled={selectableNames.length === 0}
              onChange={(event) => setSelected(event.target.checked ? selectableNames : [])}
            >
              {t('branch.localBranches')}
            </Checkbox>
            <span className="manager-section__count">{filteredLocal.length}</span>
          </div>

          {filteredLocal.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('branch.localBranches')} />
          ) : (
            <div className="branch-manager__list">
              {filteredLocal.map((branch) => {
                const bound = boundTo.get(branch.name);
                const isMainBranch = branch.name === mainBranch;
                const isHead = isMainBranch && currentBranch === branch.name;
                return (
                  <div className="branch-manager__row" key={branch.name}>
                    <Checkbox
                      checked={selected.includes(branch.name)}
                      disabled={isMainBranch}
                      onChange={(event) => toggle(branch.name, event.target.checked)}
                    />
                    <div className="branch-manager__name">
                      <span>{branch.name}</span>
                      {isHead && (
                        <Tag color="green" bordered={false}>
                          HEAD
                        </Tag>
                      )}
                      {isMainBranch && <Tag bordered={false}>{t('branch.currentBranch')}</Tag>}
                      {bound && !bound.isMain && (
                        <Tag bordered={false}>
                          {t('branch.boundTo', { name: basename(bound.path) })}
                        </Tag>
                      )}
                      {!bound && <Tag bordered={false}>{t('branch.unbound')}</Tag>}
                    </div>
                    <Space size={4}>
                      <Button
                        size="small"
                        icon={<EditOutlined />}
                        onClick={() => {
                          setRenameTarget(branch);
                          setRenameValue(branch.name);
                        }}
                      >
                        {t('branch.rename')}
                      </Button>
                      <Tooltip title={isMainBranch ? t('branch.currentNoDelete') : undefined}>
                        <Button
                          size="small"
                          danger
                          icon={<DeleteOutlined />}
                          disabled={isMainBranch}
                          onClick={() => deleteOne(branch)}
                        >
                          {t('branch.delete')}
                        </Button>
                      </Tooltip>
                    </Space>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="manager-section">
          <div className="manager-section__head">
            <span>{t('sidebar.remoteBranches')}</span>
            <span className="manager-section__count">{filteredRemote.length}</span>
          </div>
          {filteredRemote.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('sidebar.remoteBranches')} />
          ) : (
            <div className="branch-manager__list">
              {filteredRemote.map((branch) => {
                const localName = localNameForRemote(branch.name);
                const exists = branches.local.some((item) => item.name === localName);
                return (
                  <div className="branch-manager__row" key={branch.fullName}>
                    <CloudOutlined className="branch-manager__remote-icon" />
                    <div className="branch-manager__name">
                      <span>{branch.name}</span>
                    </div>
                    <Tooltip title={exists ? t('branch.localExists') : undefined}>
                      <span>
                        <Button
                          size="small"
                          disabled={exists}
                          loading={creatingRemote === branch.name}
                          onClick={() => void createLocalFromRemote(branch.name)}
                        >
                          {t('branch.createLocal')}
                        </Button>
                      </span>
                    </Tooltip>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={renameTarget !== null}
        title={t('branch.renameTitle')}
        onCancel={() => setRenameTarget(null)}
        okText={t('common.confirm')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        destroyOnHidden
        onOk={() => void submitRename()}
      >
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Typography.Text type="secondary">{t('branch.renameLabel')}</Typography.Text>
          <Input
            autoFocus
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            onPressEnter={() => void submitRename()}
          />
        </Space>
      </Modal>

      <NewBranchModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </>
  );
}
