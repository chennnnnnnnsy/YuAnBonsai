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
  FolderOpenOutlined,
  InboxOutlined,
  TagOutlined,
} from '@ant-design/icons';

import { useRepoStore } from '@/stores/useRepoStore';
import { useNavStore } from '@/stores/useNavStore';
import { useOperationStore } from '@/stores/useOperationStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useT } from '@/i18n';
import { normalizeError } from '@/api/errors';
import { openWithApi } from '@/api/git';
import { localNameForRemote } from '@/lib/gitRefs';
import type { OpenWithOption } from '@/api/types';

export function ActionBar() {
  const t = useT();
  const { message, modal } = App.useApp();
  const selection = useNavStore((state) => state.selection);
  const resetNav = useNavStore((state) => state.reset);

  const branches = useRepoStore((state) => state.branches);
  const currentBranch = useRepoStore((state) => state.currentBranch);
  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);
  const worktrees = useRepoStore((state) => state.worktrees);
  const selectBranch = useRepoStore((state) => state.selectBranch);
  const createBranch = useRepoStore((state) => state.createBranch);
  const deleteBranch = useRepoStore((state) => state.deleteBranch);
  const deleteBranchWithWorktree = useRepoStore((state) => state.deleteBranchWithWorktree);
  const renameBranch = useRepoStore((state) => state.renameBranch);

  const mergeBranch = useOperationStore((state) => state.merge);
  const rebaseOnto = useOperationStore((state) => state.rebase);
  const applyStash = useWorkspaceStore((state) => state.stashApply);
  const popStash = useWorkspaceStore((state) => state.stashPop);
  const dropStash = useWorkspaceStore((state) => state.stashDrop);

  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSource, setMergeSource] = useState<string | undefined>();
  const [rebaseOpen, setRebaseOpen] = useState(false);
  const [rebaseUpstream, setRebaseUpstream] = useState<string | undefined>();
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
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
  const localForRemote = remoteRef ? localNameForRemote(remoteRef) : null;
  const localExists = Boolean(localForRemote && branches.local.some((b) => b.name === localForRemote));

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
    const tags = branches.tags.map((tag) => ({
      value: tag,
      label: (
        <span className="merge-option">
          <TagOutlined /> {tag}
        </span>
      ),
    }));
    return [
      { label: t('sidebar.localBranches'), options: local },
      { label: t('sidebar.remoteBranches'), options: remote },
      ...(tags.length > 0 ? [{ label: t('sidebar.tags'), options: tags }] : []),
    ];
  }, [branches, localBranchName, t]);

  const rebaseOptions = useMemo(() => {
    const remotePrefix = localBranchName ? `origin/${localBranchName}` : '';
    const remoteMatch = branches.remote.find((branch) => branch.name === remotePrefix);
    return [
      ...(remoteMatch ? [{ value: remoteMatch.name, label: remoteMatch.name }] : []),
      ...branches.local
        .filter((branch) => branch.name !== localBranchName)
        .map((branch) => ({ value: branch.name, label: branch.name })),
    ];
  }, [branches, localBranchName]);

  /** 只列「还没被任何工作区绑定」的本地分支：绑定中的分支请从工作区列表进入。 */
  const filteredBranches = useMemo(() => {
    const keyword = branchFilter.trim().toLowerCase();
    const used = new Set(worktrees.map((item) => item.branch).filter(Boolean) as string[]);
    return branches.local.filter(
      (branch) =>
        !used.has(branch.name) && (!keyword || branch.name.toLowerCase().includes(keyword)),
    );
  }, [branches.local, branchFilter, worktrees]);

  const pickBranch = async (name: string) => {
    setBranchMenuOpen(false);
    setBranchFilter('');
    const result = await selectBranch(name);
    if (result && result !== true) {
      message.error(result.message);
      return;
    }
    useNavStore.getState().select({ type: 'LOCAL_BRANCH', name });
  };

  const handleMerge = () => {
    if (!mergeSource) return;
    modal.confirm({
      title: t('merge.title'),
      content: t('merge.noFfNote'),
      okText: t('merge.start'),
      cancelText: t('common.cancel'),
      onOk: async () => {
        setMergeOpen(false);
        const outcome = await mergeBranch(mergeSource);
        if (outcome) {
          setMergeSource(undefined);
          message.success(outcome.status);
        } else {
          const error = useOperationStore.getState().error;
          if (error) message.error(error.message);
        }
      },
    });
  };

  const handleRebase = () => {
    if (!rebaseUpstream) return;
    modal.confirm({
      title: t('rebase.title', { upstream: rebaseUpstream ?? '' }),
      content: (
        <Space direction="vertical" size={6}>
          <Typography.Paragraph className="danger-text">
            {t('rebase.warning')}
          </Typography.Paragraph>
          <Typography.Paragraph type="secondary">{t('rebase.body')}</Typography.Paragraph>
        </Space>
      ),
      okText: t('rebase.start'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      onOk: async () => {
        setRebaseOpen(false);
        const outcome = await rebaseOnto(rebaseUpstream);
        if (outcome) {
          setRebaseUpstream(undefined);
          message.success(outcome.status);
        } else {
          const error = useOperationStore.getState().error;
          if (error) message.error(error.message);
        }
      },
    });
  };

  const handleRename = async () => {
    if (!localBranchName) return;
    const value = renameValue.trim();
    if (!value) return;
    setBusy(true);
    const error = await renameBranch(localBranchName, value);
    setBusy(false);
    if (error) {
      message.error(error.message);
      return;
    }
    setRenameOpen(false);
    useNavStore.getState().select({ type: 'LOCAL_BRANCH', name: value });
    message.success(t('branch.renamed', { name: value }));
  };

  const runDelete = async (force: boolean) => {
    if (!localBranchName) return;
    setBusy(true);
    const error = await deleteBranch(localBranchName, force);
    setBusy(false);
    if (!error) {
      message.success(t('branch.deleted', { name: localBranchName }));
      resetNav();
      return;
    }
    if (!force && ['BRANCH_NOT_MERGED', 'WORKTREE_DIRTY', 'WORKTREE_LOCKED'].includes(error.code)) {
      modal.confirm({
        title: t('branch.forceDeleteTitle'),
        content: (
          <Typography.Paragraph type="danger">
            {t('branch.forceDeleteBody', { name: localBranchName })}
          </Typography.Paragraph>
        ),
        okText: t('branch.forceDelete'),
        okButtonProps: { danger: true },
        cancelText: t('common.cancel'),
        onOk: () => runDelete(true),
      });
      return;
    }
    message.error(error.message);
  };

  const handleDelete = () => {
    if (!localBranchName) return;
    const bound = worktrees.find((item) => !item.isMain && item.branch === localBranchName);
    modal.confirm({
      title: bound
        ? t('branch.deleteWithWorktreeTitle', { name: localBranchName })
        : t('branch.deleteTitle', { name: localBranchName }),
      content: (
        <Typography.Paragraph type="danger">
          {bound ? t('branch.deleteWithWorktreeBody') : t('branch.deleteBody')}
        </Typography.Paragraph>
      ),
      okText: t('branch.deleteOk'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      onOk: async () => {
        if (!bound) {
          await runDelete(false);
          return;
        }
        setBusy(true);
        const error = await deleteBranchWithWorktree(localBranchName, true);
        setBusy(false);
        if (error) {
          message.error(error.message);
          return;
        }
        message.success(t('branch.deleted', { name: localBranchName }));
        resetNav();
      },
    });
  };

  const createLocalFromRemote = async () => {
    if (!remoteRef || !localForRemote || localExists) return;
    setBusy(true);
    const error = await createBranch(localForRemote, remoteRef, true);
    setBusy(false);
    if (error) {
      message.error(error.message);
      return;
    }
    message.success(t('branch.createdLocal', { name: localForRemote }));
    useNavStore.getState().select({ type: 'LOCAL_BRANCH', name: localForRemote });
  };

  const openWithMenu = {
    items: openWith.map((item) => ({ key: item.id, label: t('openWith.using', { name: item.label }) })),
    onClick: async ({ key }: { key: string }) => {
      if (!currentWorktreePath) return;
      const option = openWith.find((item) => item.id === key);
      if (!option) return;
      const entry = {
        id: option.id,
        label: option.label,
        kind: option.kind,
        target: option.target,
        args: option.args,
      };
      try {
        await openWithApi.open(entry, currentWorktreePath);
      } catch (error) {
        message.error(normalizeError(error).message);
      }
    },
  };

  const branchMenu = (
    <div className="branch-menu">
      <Input
        autoFocus
        size="small"
        allowClear
        placeholder={t('branch.searchPlaceholder')}
        value={branchFilter}
        onChange={(event) => setBranchFilter(event.target.value)}
      />
      <div className="branch-menu__list">
        {filteredBranches.length === 0 && (
          <div className="branch-menu__empty">{t('worktree.noFreeBranches')}</div>
        )}
        {filteredBranches.map((branch) => (
          <button
            key={branch.name}
            type="button"
            className={`branch-menu__item${branch.name === localBranchName ? ' is-current' : ''}`}
            onClick={() => void pickBranch(branch.name)}
          >
            <span className="branch-menu__label">
              {branch.name === currentBranch ? <CheckOutlined /> : <BranchesOutlined />}
              {branch.name}
            </span>
            {branch.name === localBranchName && <span className="branch-menu__tag">{t('branch.currentTag')}</span>}
          </button>
        ))}
      </div>
    </div>
  );

  const branchDisplay = localBranchName ? (
    canSwitchBranch ? (
      <Popover
        open={branchMenuOpen}
        onOpenChange={(open) => {
          setBranchMenuOpen(open);
          if (!open) setBranchFilter('');
        }}
        content={branchMenu}
        trigger="click"
        placement="bottomLeft"
        arrow={false}
      >
        <button type="button" className="action-bar__branch action-bar__branch--button">
          <BranchesOutlined />
          <span>{localBranchName}</span>
          <DownOutlined className="action-bar__caret" />
        </button>
      </Popover>
    ) : (
      <span className="action-bar__branch">
        <BranchesOutlined />
        <span>{localBranchName}</span>
      </span>
    )
  ) : remoteRef ? (
    <span className="action-bar__branch">
      <CloudOutlined />
      <span>{remoteRef}</span>
    </span>
  ) : stashIndex !== null ? (
    <span className="action-bar__branch">
      <InboxOutlined />
      <span>{t('stash.title', { ref: `stash@{${stashIndex}}` })}</span>
    </span>
  ) : null;

  const branchActions = localBranchName ? (
    <Space size={4} className="action-bar__buttons action-bar__buttons--inline">
      <Button
        size="small"
        disabled={!canSwitchBranch && localBranchName !== currentBranch}
        onClick={() => {
          setMergeSource(undefined);
          setMergeOpen(true);
        }}
      >
        {t('action.merge')}
      </Button>
      <Tooltip title={localBranchName !== currentBranch ? t('rebase.onlyCurrent') : undefined}>
        <Button
          size="small"
          disabled={localBranchName !== currentBranch}
          onClick={() => {
            setRebaseUpstream(undefined);
            setRebaseOpen(true);
          }}
        >
          {t('action.rebase')}
        </Button>
      </Tooltip>
      <Button
        size="small"
        onClick={() => {
          setRenameValue(localBranchName);
          setRenameOpen(true);
        }}
      >
        {t('branch.rename')}
      </Button>
      {!isMainBranch && (
        <Button size="small" danger onClick={handleDelete} loading={busy}>
          {t('branch.delete')}
        </Button>
      )}
      {openWith.length > 0 && (
        <Dropdown menu={openWithMenu} trigger={['click']}>
          <Button size="small">
            <FolderOpenOutlined /> {t('openWith.button')} <DownOutlined />
          </Button>
        </Dropdown>
      )}
    </Space>
  ) : null;

  return (
    <div className="action-bar">
      <div className="action-bar__identity">{branchDisplay}</div>

      {branchActions}

      {remoteRef && (
        <Space size={8} className="action-bar__buttons action-bar__buttons--end">
          <Tooltip title={localExists ? t('branch.localExists') : undefined}>
            <span>
              <Button
                type="primary"
                size="small"
                disabled={localExists}
                loading={busy}
                onClick={() => void createLocalFromRemote()}
              >
                {t('branch.createLocal')}
              </Button>
            </span>
          </Tooltip>
        </Space>
      )}

      {stashIndex !== null && (
        <Space size={8} className="action-bar__buttons action-bar__buttons--end">
          <Button size="small" onClick={() => void applyStash(stashIndex)}>
            {t('stash.apply')}
          </Button>
          <Button type="primary" size="small" onClick={() => void popStash(stashIndex)}>
            {t('stash.pop')}
          </Button>
          <Popconfirm
            title={t('stash.dropTitle', { ref: `stash@{${stashIndex}}` })}
            description={t('stash.dropBody')}
            okButtonProps={{ danger: true }}
            okText={t('common.delete')}
            cancelText={t('common.cancel')}
            onConfirm={async () => {
              const error = await dropStash(stashIndex);
              if (error) message.error(error.message);
              else resetNav();
            }}
          >
            <Button size="small" danger>
              {t('stash.drop')}
            </Button>
          </Popconfirm>
        </Space>
      )}

      <Modal
        open={mergeOpen}
        title={t('merge.title')}
        onCancel={() => setMergeOpen(false)}
        onOk={handleMerge}
        okText={t('merge.start')}
        cancelText={t('common.cancel')}
        okButtonProps={{ disabled: !mergeSource }}
      >
        <Typography.Paragraph type="secondary">{t('merge.confirmBody')}</Typography.Paragraph>
        <Select
          className="merge-source"
          style={{ width: '100%' }}
          showSearch
          filterOption={(input, option) =>
            String((option as { value?: string } | undefined)?.value ?? '')
              .toLowerCase()
              .includes(input.trim().toLowerCase())
          }
          placeholder={t('merge.sourcePlaceholder')}
          value={mergeSource}
          onChange={setMergeSource}
          options={mergeOptions}
        />
      </Modal>

      <Modal
        open={rebaseOpen}
        title={t('rebase.title')}
        onCancel={() => setRebaseOpen(false)}
        onOk={handleRebase}
        okText={t('rebase.start')}
        okButtonProps={{ danger: true, disabled: !rebaseUpstream }}
        cancelText={t('common.cancel')}
      >
        <Typography.Paragraph type="danger" strong>
          {t('rebase.warning')}
        </Typography.Paragraph>
        <Typography.Paragraph type="secondary">{t('rebase.body')}</Typography.Paragraph>
        <Select
          className="merge-source"
          style={{ width: '100%' }}
          showSearch
          filterOption={(input, option) =>
            String((option as { value?: string } | undefined)?.value ?? '')
              .toLowerCase()
              .includes(input.trim().toLowerCase())
          }
          placeholder={t('rebase.upstreamLabel')}
          value={rebaseUpstream}
          onChange={setRebaseUpstream}
          options={rebaseOptions}
        />
      </Modal>

      <Modal
        open={renameOpen}
        title={t('branch.renameTitle', { name: localBranchName ?? '' })}
        onCancel={() => setRenameOpen(false)}
        onOk={() => void handleRename()}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        okButtonProps={{ disabled: !renameValue.trim() }}
      >
        <Input
          value={renameValue}
          onChange={(event) => setRenameValue(event.target.value)}
          placeholder={t('branch.namePlaceholder')}
          onPressEnter={() => void handleRename()}
        />
      </Modal>
    </div>
  );
}
