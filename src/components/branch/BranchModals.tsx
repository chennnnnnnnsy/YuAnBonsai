import { useEffect, useState } from 'react';
import { Alert, App, Button, Checkbox, Input, Modal, Select, Space, Typography } from 'antd';
import { useRepoStore } from '@/stores/useRepoStore';
import { useT } from '@/i18n';
import { formatErrorDetail } from '@/api/errors';
import { branchNameError } from '@/lib/worktree';
import type { AppErrorPayload } from '@/api/types';

interface NewBranchModalProps {
  open: boolean;
  /** 默认起点（通常是左栏选中的分支或当前 HEAD）。 */
  startPoint?: string;
  onClose(): void;
}

export function NewBranchModal({ open, startPoint, onClose }: NewBranchModalProps) {
  const t = useT();
  const { message } = App.useApp();
  const branches = useRepoStore((state) => state.branches);
  const createBranch = useRepoStore((state) => state.createBranch);
  const [name, setName] = useState('');
  const [from, setFrom] = useState<string | undefined>(startPoint);
  const [track, setTrack] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppErrorPayload | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setFrom(startPoint);
    setTrack(false);
    setError(null);
  }, [open, startPoint]);

  const nameError = name.trim().length > 0 ? branchNameError(name) : null;

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    const failure = await createBranch(trimmed, from, track);
    setBusy(false);
    if (failure) {
      setError(failure);
      return;
    }
    message.success(t('branch.created', { name: trimmed }));
    onClose();
  };

  const isRemoteStart = branches.remote.some((branch) => branch.name === from);

  const options = [
    {
      label: t('sidebar.localBranches'),
      options: branches.local.map((branch) => ({ value: branch.name, label: branch.name })),
    },
    ...(branches.remote.length > 0
      ? [
          {
            label: t('sidebar.remoteBranches'),
            options: branches.remote.map((branch) => ({
              value: branch.name,
              label: branch.name,
            })),
          },
        ]
      : []),
    ...(branches.tags.length > 0
      ? [
          {
            label: t('sidebar.tags'),
            options: branches.tags.map((tag) => ({ value: tag, label: `tag: ${tag}` })),
          },
        ]
      : []),
  ];

  return (
    <Modal
      open={open}
      title={t('branch.newTitle')}
      onCancel={onClose}
      footer={null}
      destroyOnHidden
      width={460}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <div>
          <Typography.Text type="secondary">{t('branch.nameLabel')}</Typography.Text>
          <Input
            autoFocus
            style={{ marginTop: 6 }}
            value={name}
            placeholder="feature/xxx"
            status={nameError ? 'error' : undefined}
            onChange={(event) => setName(event.target.value)}
            onPressEnter={() => void submit()}
          />
          {nameError && <Typography.Text type="danger">{t(nameError)}</Typography.Text>}
        </div>
        <div>
          <Typography.Text type="secondary">{t('branch.startPointLabel')}</Typography.Text>
          <Select
            style={{ width: '100%', marginTop: 6 }}
            value={from}
            options={options}
            showSearch
            placeholder={t('sidebar.head')}
            onChange={(value) => {
              setFrom(value);
              setTrack(false);
            }}
          />
          {isRemoteStart && (
            <Checkbox
              style={{ marginTop: 8 }}
              checked={track}
              onChange={(event) => setTrack(event.target.checked)}
            >
              {t('branch.trackUpstream')}
            </Checkbox>
          )}
        </div>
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
            loading={busy}
            disabled={!name.trim() || nameError !== null}
            onClick={() => void submit()}
          >
            {t('common.create')}
          </Button>
        </Space>
      </Space>
    </Modal>
  );
}

interface NewTagModalProps {
  open: boolean;
  target?: string;
  onClose(): void;
}

export function NewTagModal({ open, target, onClose }: NewTagModalProps) {
  const t = useT();
  const { message } = App.useApp();
  const createTag = useRepoStore((state) => state.createTag);
  const [name, setName] = useState('');
  const [messageText, setMessageText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppErrorPayload | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setMessageText('');
    setError(null);
  }, [open]);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    const failure = await createTag(trimmed, messageText.trim() || undefined, target);
    setBusy(false);
    if (failure) {
      setError(failure);
      return;
    }
    message.success(t('tag.newTitle'));
    onClose();
  };

  return (
    <Modal
      open={open}
      title={t('tag.newTitle')}
      onCancel={onClose}
      footer={null}
      destroyOnHidden
      width={460}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <div>
          <Typography.Text type="secondary">{t('tag.nameLabel')}</Typography.Text>
          <Input
            autoFocus
            style={{ marginTop: 6 }}
            value={name}
            placeholder="v1.0.0"
            onChange={(event) => setName(event.target.value)}
            onPressEnter={() => void submit()}
          />
        </div>
        <div>
          <Typography.Text type="secondary">
            {t('tag.messageLabel')}（{t('common.optional')}）
          </Typography.Text>
          <Input.TextArea
            style={{ marginTop: 6 }}
            autoSize={{ minRows: 2, maxRows: 4 }}
            value={messageText}
            onChange={(event) => setMessageText(event.target.value)}
          />
          <Typography.Text type="secondary">{t('tag.annotatedHint')}</Typography.Text>
        </div>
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
          <Button type="primary" loading={busy} disabled={!name.trim()} onClick={() => void submit()}>
            {t('common.create')}
          </Button>
        </Space>
      </Space>
    </Modal>
  );
}
