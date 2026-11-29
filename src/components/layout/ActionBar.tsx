import { useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Dropdown,
  Input,
  Modal,
  Popconfirm,
  Popover,
  Select,
  Space,
  Tooltip,
  Typography,
} from 'antd';
import {
  BranchesOutlined,
  CheckOutlined,
  CloudOutlined,
  DownOutlined,
  TagOutlined,
} from '@ant-design/icons';

import { useRepoStore } from '@/stores/useRepoStore';
import { useNavStore } from '@/stores/useNavStore';
import { useOperationStore } from '@/stores/useOperationStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useViewStore } from '@/stores/useViewStore';
import { useT } from '@/i18n';
import { formatErrorDetail, normalizeError } from '@/api/errors';
import { openWithApi } from '@/api/git';
import { formatDateTime } from '@/lib/time';
import { hasLocalBranch, localNameForRemote } from '@/lib/gitRefs';
import type { AppErrorPayload, OpenWithOption } from '@/api/types';

export function ActionBar() {
  const t = useT();
  const { message, modal } = App.useApp();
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
  const deleteBranchWithWorktree = useRepoStore((state) => state.deleteBranchWithWorktree);
  const renameBranch = useRepoStore((state) => state.renameBranch);

  const mergeBranch = useOperationStore((state) => state.merge);
  const rebaseOnto = useOperationStore((state) => state.rebase);
  const stashes = useWorkspaceStore((state) => state.stashes);
  const applyStash = useWorkspaceStore((state) => state.stashApply);
  const popStash = useWorkspaceStore((state) => state.stashPop);
  const dropStash = useWorkspaceStore((state) => state.stashDrop);
  const setMainView = useViewStore((state) => state.setMainView);
  const setSelectedFile = useViewStore((state) => state.selectFile);

  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSource, setMergeSource] = useState<string | undefined>();
  const [rebaseOpen, setRebaseOpen] = useState(false);
  const [rebaseUpstream, setRebaseUpstream] = useState<string | undefined>();
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [remoteCheckoutOpen, setRemoteCheckoutOpen] = useState(false);
  const [remoteCheckoutName, setRemoteCheckoutName] = useState('');
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [branchFilter, setBranchFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [openWith, setOpenWith] = useState<OpenWithOption[]>([]);

  useEffect(() => {
    let cancelled = false;
    const reload = () => {
      openWithApi
        .list()
        .then((items) => {
          if (!cancelled) setOpenWith(items.filter((item) => item.installed));
        })
        .catch(() => {
          if (!cancelled) setOpenWith([]);
        });
    };
    reload();
    window.addEventListener('bonsai:settings-changed', reload);
    return () => {
      cancelled = true;
      window.removeEventListener('bonsai:settings-changed', reload);
    };
  }, [currentWorktreePath]);

  const activeWorktree = worktrees.find((item) => item.path === currentWorktreePath);
  const mainWorktree = worktrees.find((item) => item.isMain);
  const canSwitchBranch = !activeWorktree || activeWorktree.isMain;

  const localBranchName = selection?.type === 'LOCAL_BRANCH' ? selection.name : null;
  const remoteRef = selection?.type === 'REMOTE_BRANCH' ? selection.name : null;
  const stashIndex = selection?.type === 'STASH' ? selection.index : null;
  const isMainBranch = Boolean(localBranchName && localBranchName === mainWorktree?.branch);

  /** 主工作区下拉：当前分支 + 所有未被其他工作区绑定的本地分支。 */
  const switchOptions = useMemo(() => {
    const bound = new Set(
      worktrees.filter((item) => !item.isMain && item.branch).map((item) => item.branch as string),
    );
    return branches.local
      .filter((branch) => !bound.has(branch.name))
      .map((branch) => ({
        value: branch.name,
        label: branch.name,
      }));
  }, [branches.local, worktrees]);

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

  const rebaseOptions = useMemo(() => {
    const remotePrefix = localBranchName ? `origin/${localBranchName}` : '';
    const remoteMatch = branches.remote.find((branch) => branch.name === remotePrefix);
    const options = [
      ...(remoteMatch ? [{ value: remoteMatch.name, label: remoteMatch.name }] : []),
      ...branches.local
        .filter((branch) => branch.name !== localBranchName)
        .map((branch) => ({ value: branch.name, label: branch.name })),
    ];
    return options;
  }, [branches, localBranchName]);

  if (!currentWorktreePath || !selection) return null;

  const openMerge = () => {
    setMergeSource(undefined);
    setMergeOpen(true);
  };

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
    setMergeOpen(false);
    setMergeSource(undefined);
  };

  const openRebase = () => {
    const preferred = localBranchName ? `origin/${localBranchName}` : undefined;
    const hasPreferred = preferred && branches.remote.some((branch) => branch.name === preferred);
    const fallback = branches.local.find((branch) => branch.name === 'main')?.name;
    setRebaseUpstream(hasPreferred ? preferred : fallback);
    setRebaseOpen(true);
  };

  const runRebase = async () => {
    if (!rebaseUpstream) return;
    setBusy(true);
    const outcome = await rebaseOnto(rebaseUpstream);
    setBusy(false);
    if (!outcome) {
      const error = useOperationStore.getState().error;
      if (error) message.error(`${error.message}${error.detail ? ` — ${error.detail}` : ''}`);
      return;
    }
    if (outcome.status === 'conflicted') {
      setMainView('FILE_LIST');
      message.warning(t('merge.conflict'));
    } else {
      message.success(t('rebase.title'));
    }
    setRebaseOpen(false);
  };

  const runDelete = (name: string, force = false) => {
    const bound = worktrees.find((item) => !item.isMain && item.branch === name);
    modal.confirm({
      title: t('branch.deleteTitle'),
      content: bound ? (
        <Typography.Paragraph type="danger" strong style={{ marginBottom: 0 }}>
          {t('branch.deleteWithWorktree', { path: bound.path })}
        </Typography.Paragraph>
      ) : (
        t('branch.deleteConfirm', { name })
      ),
      okText: t('common.delete'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      onOk: async () => {
        setBusy(true);
        const failure = bound
          ? await deleteBranchWithWorktree(name, force)
          : await deleteBranch(name, force);
        setBusy(false);
        if (!failure) {
          message.success(t('branch.delete'));
          if (localBranchName === name) resetNav();
          return;
        }
        if (!force && (failure.code === 'BRANCH_NOT_MERGED' || failure.code === 'WORKTREE_DIRTY')) {
          modal.confirm({
            title: t('branch.forceDeleteTitle'),
            content: (
              <div>
                <Typography.Paragraph>{t('branch.forceDeleteBody', { name })}</Typography.Paragraph>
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
            onOk: () => runDelete(name, true),
          });
          return;
        }
        message.error(`${failure.message}${failure.detail ? ` — ${failure.detail}` : ''}`);
      },
    });
  };

  const subtitle = (() => {
    if (localBranchName) return null;
    if (remoteRef) return null;
    if (selection.type === 'TAG') return t('sidebar.tags');
    const stash = stashes.find((item) => item.index === stashIndex);
    return stash ? `${stash.message} · ${formatDateTime(stash.timestamp)}` : null;
  })();

  const filteredOptions = switchOptions.filter((option) =>
    option.value.toLowerCase().includes(branchFilter.trim().toLowerCase()),
  );

  const pickBranch = async (name: string) => {
    setBranchMenuOpen(false);
    setBranchFilter('');
    const result = await selectBranch(name);
    if (result && result !== true) {
      message.error(`${result.message}${result.detail ? ` — ${result.detail}` : ''}`);
      return;
    }
    useNavStore.getState().select({ type: 'LOCAL_BRANCH', name });
  };

  const branchSwitch = canSwitchBranch ? (
    <Popover
      open={branchMenuOpen}
      onOpenChange={(open) => {
        setBranchMenuOpen(open);
        if (!open) setBranchFilter('');
      }}
      trigger="click"
      placement="bottomLeft"
      arrow={false}
      content={
        <div className="branch-menu">
          <Input
            size="small"
            allowClear
            autoFocus
            value={branchFilter}
            placeholder={t('branch.filterPlaceholder')}
            onChange={(event) => setBranchFilter(event.target.value)}
          />
          <div className="branch-menu__list">
            {filteredOptions.length === 0 && (
              <div className="branch-menu__empty">{t('common.empty')}</div>
            )}
            {filteredOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className={
                  option.value === localBranchName
                    ? 'branch-menu__item branch-menu__item--active'
                    : 'branch-menu__item'
                }
                onClick={() => void pickBranch(option.value)}
              >
                <span>{option.label}</span>
                {option.value === localBranchName && <CheckOutlined />}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <button type="button" className="action-bar__branch action-bar__branch--button">
        {localBranchName}
        <DownOutlined className="action-bar__caret" />
      </button>
    </Popover>
  ) : (
    <span className="action-bar__branch">{localBranchName}</span>
  );

  return (
    <>
      <div className="action-bar">
        <div className="action-bar__identity">
          {localBranchName ? (
            <>
              <BranchesOutlined className="action-bar__icon" />
              {branchSwitch}
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'merge', label: t('branch.merge') },
                    {
                      key: 'rebase',
                      label: t('branch.rebase'),
                      disabled: localBranchName !== currentBranch || isDetached,
                    },
                    { key: 'rename', label: t('branch.rename') },
                    ...(isMainBranch
                      ? []
                      : [{ key: 'delete', label: t('branch.delete'), danger: true }]),
                  ],
                  onClick: ({ key }) => {
                    if (key === 'merge') openMerge();
                    if (key === 'rebase') openRebase();
                    if (key === 'rename') {
                      setRenameValue(localBranchName);
                      setRenameOpen(true);
                    }
                    if (key === 'delete') runDelete(localBranchName);
                  },
                }}
              >
                <Button type="text" size="small" className="action-bar__menu">
                  {t('branch.other')} <DownOutlined />
                </Button>
              </Dropdown>
            </>
          ) : remoteRef ? (
            <>
              <CloudOutlined className="action-bar__icon" />
              <span className="action-bar__branch">{remoteRef}</span>
            </>
          ) : selection.type === 'TAG' ? (
            <>
              <TagOutlined className="action-bar__icon" />
              <span className="action-bar__branch">{selection.name}</span>
            </>
          ) : (
            <>
              <TagOutlined className="action-bar__icon" />
              <span className="action-bar__branch">
                {t('stash.title', { ref: `stash@${stashIndex ?? 0}` })}
              </span>
            </>
          )}

          {subtitle && <span className="action-bar__subtitle">{subtitle}</span>}

          {openWith.length > 0 && localBranchName && currentWorktreePath && (
            <Dropdown
              trigger={['click']}
              menu={{
                items: openWith.map((item) => ({
                  key: item.id,
                  label: t('openWith.using', { name: item.label }),
                })),
                onClick: ({ key }) => {
                  const item = openWith.find((option) => option.id === key);
                  if (!item) return;
                  void openWithApi.open(item, currentWorktreePath).catch((error: unknown) => {
                    const normalized = normalizeError(error);
                    message.error(
                      `${normalized.message}${normalized.detail ? ` — ${normalized.detail}` : ''}`,
                    );
                  });
                },
              }}
            >
              <Button size="small">{t('openWith.button')} <DownOutlined /></Button>
            </Dropdown>
          )}
        </div>

        <div className="action-bar__buttons">
          {remoteRef && (
            <Tooltip
              title={hasLocalBranch(branches, remoteRef) ? t('branch.localExists') : undefined}
            >
              <span>
                <Button
                  type="primary"
                  disabled={hasLocalBranch(branches, remoteRef)}
                  onClick={() => {
                    setRemoteCheckoutName(localNameForRemote(remoteRef));
                    setRemoteCheckoutOpen(true);
                  }}
                >
                  {t('branch.checkoutAsLocal')}
                </Button>
              </span>
            </Tooltip>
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
      </div>

      <Modal
        open={mergeOpen}
        title={t('branch.mergeTitle')}
        okText={t('branch.merge')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        onCancel={() => setMergeOpen(false)}
        onOk={() => void runMerge()}
        okButtonProps={{ disabled: !mergeSource }}
        destroyOnHidden
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Typography.Text type="secondary">{t('branch.mergeSource')}</Typography.Text>
          <Select
            value={mergeSource}
            onChange={setMergeSource}
            options={mergeOptions}
            placeholder={t('merge.sourcePlaceholder')}
            showSearch
            optionFilterProp="value"
            style={{ width: '100%' }}
          />
          <Typography.Text type="secondary">{t('branch.mergeHint')}</Typography.Text>
        </Space>
      </Modal>

      <Modal
        open={rebaseOpen}
        title={t('rebase.title')}
        okText={t('rebase.start')}
        okButtonProps={{ danger: true, disabled: !rebaseUpstream }}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        onCancel={() => setRebaseOpen(false)}
        onOk={() => void runRebase()}
        destroyOnHidden
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Typography.Text type="secondary">{t('branch.rebaseUpstream')}</Typography.Text>
          <Select
            value={rebaseUpstream}
            onChange={setRebaseUpstream}
            options={rebaseOptions}
            showSearch
            optionFilterProp="value"
            style={{ width: '100%' }}
            placeholder={t('branch.rebaseUpstreamRequired')}
          />
          <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
            {t('branch.rebaseUpstreamHelp')}
          </Typography.Paragraph>
          <Typography.Paragraph type="danger" strong style={{ marginBottom: 0 }}>
            {t('rebase.warning')}
          </Typography.Paragraph>
        </Space>
      </Modal>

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
        destroyOnHidden
      >
        <Input
          value={renameValue}
          onChange={(event) => setRenameValue(event.target.value)}
          onPressEnter={async () => {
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
        />
      </Modal>

      <Modal
        open={remoteCheckoutOpen}
        title={t('branch.checkoutAsLocal')}
        okText={t('branch.checkoutAsLocal')}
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
        destroyOnHidden
      >
        <Typography.Paragraph type="secondary">{t('branch.hintRemote')}</Typography.Paragraph>
        <Input
          value={remoteCheckoutName}
          onChange={(event) => setRemoteCheckoutName(event.target.value)}
        />
      </Modal>
    </>
  );
}
