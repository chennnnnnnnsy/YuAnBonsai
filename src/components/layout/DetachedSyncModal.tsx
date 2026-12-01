import { useEffect, useState } from 'react';
import { Alert, App, Button, Input, Modal, Select, Space, Typography } from 'antd';
import { settingsApi, workspaceApi } from '@/api/git';
import { useRepoStore } from '@/stores/useRepoStore';
import { useNavStore } from '@/stores/useNavStore';
import { useT } from '@/i18n';
import { formatErrorDetail } from '@/api/errors';
import { remoteBranchShortName, remoteNameOf, remoteNames } from '@/lib/gitRefs';
import { randomSuffix } from '@/lib/worktree';
import type { AppErrorPayload, PullStrategy } from '@/api/types';

interface DetachedSyncModalProps {
  mode: 'pull' | 'push' | null;
  onClose(): void;
}

/**
 * 游离头工作区的网络操作：无分支可依，必须让用户显式选远端 / 分支。
 * Push 只允许「新建分支 → 推送 → 绑定」，不提供直推已有远程分支的选项。
 */
export function DetachedSyncModal({ mode, onClose }: DetachedSyncModalProps) {
  const t = useT();
  const { message } = App.useApp();
  const branches = useRepoStore((state) => state.branches);
  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);
  const refreshHead = useRepoStore((state) => state.refreshHead);
  const refreshBranches = useRepoStore((state) => state.refreshBranches);
  const selectNav = useNavStore((state) => state.select);

  const remotes = remoteNames(branches);
  const [remote, setRemote] = useState(remotes[0] ?? 'origin');
  const [remoteBranch, setRemoteBranch] = useState<string | undefined>();
  const [newBranch, setNewBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const [pullStrategy, setPullStrategy] = useState<PullStrategy>('merge');
  const [error, setError] = useState<AppErrorPayload | null>(null);

  useEffect(() => {
    if (!mode) return;
    void settingsApi
      .getSettings()
      .then((settings) => setPullStrategy(settings.pullStrategy))
      .catch(() => undefined);
    setRemote(remotes[0] ?? 'origin');
    setError(null);
    const candidates = branches.remote.filter((branch) => remoteNameOf(branch.name) === (remotes[0] ?? 'origin'));
    setRemoteBranch(candidates[0] ? remoteBranchShortName(candidates[0].name) : undefined);
    setNewBranch(`detached-${randomSuffix(5)}`);
    // remotes 是派生数组，跟随 branches 变化即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, branches.remote]);

  const branchesOfRemote = branches.remote
    .filter((branch) => remoteNameOf(branch.name) === remote)
    .map((branch) => remoteBranchShortName(branch.name));

  const submit = async () => {
    if (!currentWorktreePath) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === 'pull') {
        if (!remoteBranch) return;
        const outcome = await workspaceApi.pullRemoteBranch(
          currentWorktreePath,
          remote,
          remoteBranch,
          pullStrategy,
        );
        await refreshHead();
        message.success(t(`pull.${outcome.status === 'conflict' ? 'conflict' : 'fastForwarded'}`));
      } else {
        if (!newBranch.trim()) return;
        await workspaceApi.pushNewBranch(currentWorktreePath, newBranch.trim(), remote);
        await refreshHead();
        await refreshBranches();
        selectNav({ type: 'LOCAL_BRANCH', name: newBranch.trim() });
        message.success(t('detached.push'));
      }
      onClose();
    } catch (caught) {
      setError(
        (caught as { payload?: AppErrorPayload }).payload ??
          ({ code: 'NETWORK_FAILED', message: String(caught) } as AppErrorPayload),
      );
    } finally {
      setBusy(false);
    }
  };

  const isPush = mode === 'push';

  return (
    <Modal
      open={Boolean(mode)}
      title={isPush ? t('detached.pushTitle') : t('detached.pullTitle')}
      onCancel={onClose}
      footer={null}
      destroyOnHidden
      width={480}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Typography.Text type="secondary">
          {isPush ? t('detached.pushWarning') : t('detached.pullBody')}
        </Typography.Text>
        {isPush && <Alert type="warning" showIcon message={t('detached.pushWarning')} />}

        <div>
          <Typography.Text type="secondary">{t('detached.remote')}</Typography.Text>
          <Select
            style={{ width: '100%', marginTop: 6 }}
            value={remote}
            onChange={(value) => {
              setRemote(value);
              const next = branches.remote
                .filter((branch) => remoteNameOf(branch.name) === value)
                .map((branch) => remoteBranchShortName(branch.name));
              setRemoteBranch(next[0]);
            }}
            options={remotes.map((name) => ({ value: name, label: name }))}
          />
        </div>

        {isPush ? (
          <div>
            <Typography.Text type="secondary">{t('detached.newBranchName')}</Typography.Text>
            <Input
              style={{ marginTop: 6 }}
              value={newBranch}
              onChange={(event) => setNewBranch(event.target.value)}
            />
          </div>
        ) : (
          <div>
            <Typography.Text type="secondary">{t('detached.remoteBranch')}</Typography.Text>
            <Select
              style={{ width: '100%', marginTop: 6 }}
              value={remoteBranch}
              onChange={setRemoteBranch}
              options={branchesOfRemote.map((name) => ({ value: name, label: name }))}
              placeholder={t('detached.remoteBranch')}
            />
          </div>
        )}

        {error && (
          <Alert
            type="error"
            showIcon
            message={error.message}
            description={formatErrorDetail(error)}
          />
        )}

        <Space style={{ justifyContent: 'flex-end', width: '100%' }}>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            type="primary"
            danger={isPush}
            loading={busy}
            disabled={isPush ? !newBranch.trim() : !remoteBranch}
            onClick={submit}
          >
            {isPush ? t('detached.push') : t('detached.pull')}
          </Button>
        </Space>
      </Space>
    </Modal>
  );
}
