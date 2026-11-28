import { useMemo, useState } from 'react';
import {
  App,
  Button,
  Dropdown,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd';
import {
  BranchesOutlined,
  CloudOutlined,
  DownOutlined,
  MoreOutlined,
  TagOutlined,
} from '@ant-design/icons';
import { useRepoStore, useWorktreeForBranch } from '@/stores/useRepoStore';
import { useNavStore } from '@/stores/useNavStore';
import { useOperationStore } from '@/stores/useOperationStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useViewStore } from '@/stores/useViewStore';
import { useT } from '@/i18n';
import { formatErrorDetail } from '@/api/errors';
import { hasLocalBranch, localNameForRemote } from '@/lib/gitRefs';
import type { AppErrorPayload } from '@/api/types';

export function ActionBar() {
  const t = useT();
  const { modal, message } = App.useApp();
  const selection = useNavStore((state) => state.selection);
  const resetNav = useNavStore((state) => state.reset);

  const branches = useRepoStore((state) => state.branches);
  const currentBranch = useRepoStore((state) => state.currentBranch);
  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);
  const worktrees = useRepoStore((state) => state.worktrees);
  const isDetached = useRepoStore((state) => state.isDetached);
  const selectBranch = useRepoStore((state) => state.selectBranch);
  const checkoutRemote = useRepoStore((state) => state.checkoutRemote);
  const deleteBranch = useRepoStore((state) => state.deleteBranch);
  const renameBranch = useRepoStore((state) => state.renameBranch);

  const mergeBranch = useOperationStore((state) => state.merge);
  const rebaseOnto = useOperationStore((state) => state.rebase);
  const applyStash = useWorkspaceStore((state) => state.stashApply);
  const popStash = useWorkspaceStore((state) => state.stashPop);
  const dropStash = useWorkspaceStore((state) => state.stashDrop);
  const setMainView = useViewStore((state) => state.setMainView);
  const setSelectedFile = useViewStore((state) => state.selectFile);

  const [mergeSource, setMergeSource] = useState<string | undefined>();
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [remoteCheckoutOpen, setRemoteCheckoutOpen] = useState(false);
  const [remoteCheckoutName, setRemoteCheckoutName] = useState('');
  const [busy, setBusy] = useState(false);

  // 除主工作区外，已绑定分支的工作区不允许切换分支（后端同样会拦）。
  const activeWorktree = worktrees.find((item) => item.path === currentWorktreePath);
  const canSwitchBranch = !activeWorktree || activeWorktree.isMain;

  const localBranchName = selection?.type === 'LOCAL_BRANCH' ? selection.name : null;
  const remoteRef = selection?.type === 'REMOTE_BRANCH' ? selection.name : null;
  const stashIndex = selection?.type === 'STASH' ? selection.index : null;
  const branchWorktree = useWorktreeForBranch(localBranchName);

  const mergeOptions = useMemo(() => {
    const local = branches.local
      .filter((branch) => branch.name !== localBranchName)
      .map((branch) => ({
        value: branch.name,
        label: (
          <span className="merge-option">
            <BranchesOutlined /> {branch.name}
          </span>
        ),
      }));
    const remote = branches.remote.map((branch) => ({
      value: branch.name,
      label: (
        <span className="merge-option">
          <CloudOutlined /> {branch.name}
        </span>
      ),
    }));
    return [
      { label: t('sidebar.localBranches'), options: local },
      { label: t('sidebar.remoteBranches'), options: remote },
    ];
  }, [branches, localBranchName, t]);

  if (!currentWorktreePath || !selection) return null;

  const runMerge = async () => {
    if (!mergeSource) return;
    setBusy(true);
    const outcome = await mergeBranch(mergeSource);
    setBusy(false);
    if (!outcome) {
      const error = useOperationStore.getState().error;
      if (error) message.error(`${error.message}${error.detail ? ` — ${error.detail}` : ''}`);
      return;
    }
    if (outcome.status === 'conflicted') {
      setMainView('FILE_LIST');
      setSelectedFile(null);
      message.warning(t('merge.conflict'));
    } else {
      message.success(t('merge.done'));
    }
    setMergeSource(undefined);
  };

  const runRebase = (upstream: string) => {
    modal.confirm({
      title: t('rebase.title'),
      content: (
        <div className="operation-confirm">
          <Typography.Paragraph>{t('rebase.body')}</Typography.Paragraph>
          <Typography.Paragraph type="danger" strong>
            {t('rebase.warning')}
          </Typography.Paragraph>
        </div>
      ),
      okText: t('rebase.start'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      onOk: async () => {
        const outcome = await rebaseOnto(upstream);
        if (!outcome) return;
        if (outcome.status === 'conflicted') {
          setMainView('FILE_LIST');
          message.warning(t('merge.conflict'));
        } else {
          message.success(t('rebase.title'));
        }
      },
    });
  };

  const runDelete = (name: string, force = false) => {
    modal.confirm({
      title: t('branch.deleteTitle', { name }),
      content: force ? t('branch.forceDelete') : t('branch.deleteMergedOnly'),
      okText: t('common.delete'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      onOk: async () => {
        const failure = await deleteBranch(name, force);
        if (!failure) {
          message.success(t('branch.delete', { name }));
          if (localBranchName === name) resetNav();
          return;
        }
        if (!force && failure.code === 'BRANCH_NOT_MERGED') {
          runDelete(name, true);
        } else {
          message.error(`${failure.message}${failure.detail ? ` — ${failure.detail}` : ''}`);
        }
      },
    });
  };

  const titleNode = (() => {
    if (localBranchName) {
      return (
        <span className="action-title">
          <BranchesOutlined />{' '}
          {t(localBranchName === currentBranch && !isDetached ? 'branch.current' : 'branch.local')} ·{' '}
          {localBranchName}
          {localBranchName === currentBranch && !isDetached && (
            <Tag color="green" bordered={false}>
              HEAD
            </Tag>
          )}
        </span>
      );
    }
    if (remoteRef) {
      return (
        <span className="action-title">
          <CloudOutlined /> {remoteRef}
        </span>
      );
    }
    if (selection.type === 'TAG') {
      return (
        <span className="action-title">
          <TagOutlined /> {selection.name}
        </span>
      );
    }
    return (
      <span className="action-title">
        <TagOutlined /> {t('stash.title', { ref: `stash@${stashIndex ?? 0}` })}
      </span>
    );
  })();

  const subtitle = (() => {
    if (localBranchName) {
      return localBranchName === currentBranch
        ? t('branch.hintCurrent')
        : branchWorktree
          ? t('branch.inUse', { name: branchWorktree.isMain ? t('nav.mainWorktree') : branchWorktree.branch ?? '' })
          : t('branch.hintOther');
    }
    if (remoteRef) {
      return hasLocalBranch(branches, remoteRef)
        ? t('branch.inUse', { name: localNameForRemote(remoteRef) })
        : t('branch.hintRemote');
    }
    if (selection.type === 'TAG') return t('sidebar.tags');
    return t('stash.heading');
  })();

  const otherItems = localBranchName
    ? [
        {
          key: 'rebase',
          label: t('branch.rebase'),
          disabled: localBranchName !== currentBranch,
        },
        {
          key: 'rename',
          label: t('branch.rename'),
        },
        {
          key: 'delete',
          label: t('branch.delete'),
          danger: true,
        },
      ]
    : [];

  return (
    <div className="action-bar">
      <div className="action-bar__heading">
        <div className="action-bar__title">{titleNode}</div>
        <div className="action-bar__subtitle">{subtitle}</div>
      </div>

      <div className="action-bar__buttons">
        {localBranchName && (
          <>
            {localBranchName !== currentBranch && (
              <Button
                type="primary"
                disabled={!branchWorktree && !canSwitchBranch}
                onClick={async () => {
                  const result = await selectBranch(localBranchName);
                  if (result && typeof result === 'object') {
                    message.error(result.message);
                  }
                }}
                title={!branchWorktree && !canSwitchBranch ? t('worktree.cannotSwitch') : undefined}
              >
                {t('branch.checkout')}
              </Button>
            )}
            <Space.Compact>
              <Select
                className="merge-source"
                value={mergeSource}
                onChange={setMergeSource}
                options={mergeOptions}
                placeholder={t('merge.sourcePlaceholder')}
                showSearch
                optionFilterProp="value"
                style={{ width: 220 }}
              />
              <Popconfirm
                title={mergeSource ? `${mergeSource} → ${localBranchName}` : t('merge.title')}
                description={t('merge.noFfNote')}
                okText={t('merge.start')}
                cancelText={t('common.cancel')}
                disabled={!mergeSource}
                onConfirm={() => void runMerge()}
              >
                <Button type="primary" ghost disabled={!mergeSource} loading={busy}>
                  {t('branch.merge')}
                </Button>
              </Popconfirm>
            </Space.Compact>
            <Dropdown
              menu={{
                items: otherItems,
                onClick: ({ key }) => {
                  if (key === 'rebase') runRebase(localBranchName);
                  if (key === 'rename') {
                    setRenameValue(localBranchName);
                    setRenameOpen(true);
                  }
                  if (key === 'delete') runDelete(localBranchName);
                },
              }}
              trigger={['click']}
            >
              <Button icon={<MoreOutlined />}>
                {t('branch.other')} <DownOutlined />
              </Button>
            </Dropdown>
          </>
        )}

        {remoteRef && !hasLocalBranch(branches, remoteRef) && (
          <Button
            type="primary"
            onClick={() => {
              setRemoteCheckoutName(localNameForRemote(remoteRef));
              setRemoteCheckoutOpen(true);
            }}
          >
            {t('branch.checkoutAsLocal')}
          </Button>
        )}

        {stashIndex !== null && (
          <>
            <Button onClick={() => void applyStash(stashIndex)}>{t('stash.apply')}</Button>
            <Button type="primary" onClick={() => void popStash(stashIndex)}>
              {t('stash.pop')}
            </Button>
            <Popconfirm
              title={t('stash.dropTitle')}
              description={t('stash.dropBody', { ref: `stash@{${stashIndex}}` })}
              okText={t('common.delete')}
              okButtonProps={{ danger: true }}
              cancelText={t('common.cancel')}
              onConfirm={() => void dropStash(stashIndex)}
            >
              <Button danger>{t('stash.drop')}</Button>
            </Popconfirm>
          </>
        )}
      </div>

      <Modal
        open={renameOpen}
        title={t('branch.renameTitle')}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        onCancel={() => setRenameOpen(false)}
        onOk={async () => {
          if (!localBranchName || !renameValue.trim()) return;
          setBusy(true);
          const failure = await renameBranch(localBranchName, renameValue.trim());
          setBusy(false);
          if (failure) {
            message.error(`${failure.message}${failure.detail ? ` — ${failure.detail}` : ''}`);
            return;
          }
          useNavStore.getState().select({ type: 'LOCAL_BRANCH', name: renameValue.trim() });
          setRenameOpen(false);
        }}
      >
        <Input
          value={renameValue}
          onChange={(event) => setRenameValue(event.target.value)}
          onPressEnter={() => {
            const button = document.querySelector<HTMLButtonElement>('.ant-modal-footer .ant-btn-primary');
            button?.click();
          }}
        />
      </Modal>

      <Modal
        open={remoteCheckoutOpen}
        title={t('branch.checkoutAsLocal')}
        okText={t('branch.checkout')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        onCancel={() => setRemoteCheckoutOpen(false)}
        onOk={async () => {
          if (!remoteRef || !remoteCheckoutName.trim()) return;
          setBusy(true);
          const failure: AppErrorPayload | null = await checkoutRemote(
            remoteRef,
            remoteCheckoutName.trim(),
          );
          setBusy(false);
          if (failure) {
            message.error(formatErrorDetail(failure));
            return;
          }
          useNavStore.getState().select({ type: 'LOCAL_BRANCH', name: remoteCheckoutName.trim() });
          setRemoteCheckoutOpen(false);
        }}
      >
        <Typography.Paragraph type="secondary">{t('branch.hintRemote')}</Typography.Paragraph>
        <Input
          value={remoteCheckoutName}
          onChange={(event) => setRemoteCheckoutName(event.target.value)}
        />
      </Modal>
    </div>
  );
}
