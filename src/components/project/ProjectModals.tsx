import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Space, Typography } from 'antd';
import { FolderOpenOutlined } from '@ant-design/icons';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { useProjectStore } from '@/stores/useProjectStore';
import { useT } from '@/i18n';
import { formatErrorDetail } from '@/api/errors';
import type { AppErrorPayload, ProjectEntry } from '@/api/types';

function useDirectoryPicker() {
  return async () => {
    const picked = await openDialog({ directory: true, multiple: false, title: '选择目录' });
    return typeof picked === 'string' ? picked : null;
  };
}

interface NewProjectModalProps {
  open: boolean;
  onClose(): void;
}

export function NewProjectModal({ open, onClose }: NewProjectModalProps) {
  const t = useT();
  const createProject = useProjectStore((state) => state.createProject);
  const pickDirectory = useDirectoryPicker();
  const [parent, setParent] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppErrorPayload | null>(null);

  useEffect(() => {
    if (open) {
      setParent('');
      setName('');
      setError(null);
    }
  }, [open]);

  const target = parent && name ? `${parent.replace(/\/$/, '')}/${name.trim()}` : '';

  const submit = async () => {
    if (!target) {
      setError({ code: 'INVALID_ARGUMENT', message: t('branch.nameRequired') });
      return;
    }
    setBusy(true);
    const failure = await createProject(target);
    setBusy(false);
    if (failure) {
      setError(failure);
      return;
    }
    onClose();
  };

  return (
    <Modal
      open={open}
      title={t('project.newTitle')}
      onCancel={onClose}
      okText={t('common.create')}
      cancelText={t('common.cancel')}
      confirmLoading={busy}
      okButtonProps={{ disabled: !target }}
      onOk={submit}
      destroyOnHidden
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <div>
          <Typography.Text type="secondary">{t('project.pathLabel')}</Typography.Text>
          <Space.Compact style={{ width: '100%', marginTop: 6 }}>
            <Input
              value={parent}
              placeholder="/Users/you/codes"
              onChange={(event) => setParent(event.target.value)}
            />
            <Button icon={<FolderOpenOutlined />} onClick={async () => {
              const picked = await pickDirectory();
              if (picked) setParent(picked);
            }} />
          </Space.Compact>
        </div>
        <div>
          <Typography.Text type="secondary">{t('branch.nameLabel')}</Typography.Text>
          <Input
            style={{ marginTop: 6 }}
            value={name}
            placeholder="my-repo"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t('project.emptyHint')}
        </Typography.Text>
        {target && <Typography.Text code>{target}</Typography.Text>}
        {error && (
          <Alert
            type="error"
            showIcon
            message={error.message}
            description={formatErrorDetail(error)}
          />
        )}
      </Space>
    </Modal>
  );
}

interface CloneProjectModalProps {
  open: boolean;
  onClose(): void;
}

export function CloneProjectModal({ open, onClose }: CloneProjectModalProps) {
  const t = useT();
  const cloneProject = useProjectStore((state) => state.cloneProject);
  const pickDirectory = useDirectoryPicker();
  const [url, setUrl] = useState('');
  const [parent, setParent] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppErrorPayload | null>(null);

  useEffect(() => {
    if (open) {
      setUrl('');
      setParent('');
      setName('');
      setError(null);
    }
  }, [open]);

  const target = parent && name ? `${parent.replace(/\/$/, '')}/${name.trim()}` : '';

  const submit = async () => {
    if (!url.trim() || !target) return;
    setBusy(true);
    const failure = await cloneProject(url.trim(), target);
    setBusy(false);
    if (failure) {
      setError(failure);
      return;
    }
    onClose();
  };

  return (
    <Modal
      open={open}
      title={t('project.cloneTitle')}
      onCancel={onClose}
      okText={t('common.create')}
      cancelText={t('common.cancel')}
      confirmLoading={busy}
      okButtonProps={{ disabled: !url.trim() || !target }}
      onOk={submit}
      destroyOnHidden
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <div>
          <Typography.Text type="secondary">{t('project.urlLabel')}</Typography.Text>
          <Input
            style={{ marginTop: 6 }}
            value={url}
            placeholder="git@github.com:you/repo.git"
            onChange={(event) => setUrl(event.target.value)}
          />
        </div>
        <div>
          <Typography.Text type="secondary">{t('project.targetLabel')}</Typography.Text>
          <Space.Compact style={{ width: '100%', marginTop: 6 }}>
            <Input
              value={parent}
              placeholder="/Users/you/codes"
              onChange={(event) => setParent(event.target.value)}
            />
            <Button icon={<FolderOpenOutlined />} onClick={async () => {
              const picked = await pickDirectory();
              if (picked) setParent(picked);
            }} />
          </Space.Compact>
          <Input
            style={{ marginTop: 6 }}
            value={name}
            placeholder="repo"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        {target && <Typography.Text code>{target}</Typography.Text>}
        {error && (
          <Alert
            type="error"
            showIcon
            message={error.message}
            description={formatErrorDetail(error)}
          />
        )}
      </Space>
    </Modal>
  );
}

interface RemoveProjectModalProps {
  project: ProjectEntry | null;
  onClose(): void;
}

export function RemoveProjectModal({ project, onClose }: RemoveProjectModalProps) {
  const t = useT();
  const removeProject = useProjectStore((state) => state.removeProject);
  const [deleteDisk, setDeleteDisk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppErrorPayload | null>(null);

  useEffect(() => {
    if (project) {
      setDeleteDisk(false);
      setError(null);
    }
  }, [project]);

  const submit = async () => {
    if (!project) return;
    setBusy(true);
    const failure = await removeProject(project.path, deleteDisk);
    setBusy(false);
    if (failure) {
      setError(failure);
      return;
    }
    onClose();
  };

  return (
    <Modal
      open={Boolean(project)}
      title={t('project.removeTitle')}
      onCancel={onClose}
      okText={t('project.remove')}
      cancelText={t('common.cancel')}
      okButtonProps={{ danger: true }}
      confirmLoading={busy}
      onOk={submit}
      destroyOnHidden
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Typography.Text>
          {t('project.removeBody', { name: project?.name ?? '' })}
        </Typography.Text>
        <Checkbox checked={deleteDisk} onChange={(event) => setDeleteDisk(event.target.checked)}>
          <Typography.Text type="danger">{t('project.deleteDisk')}</Typography.Text>
        </Checkbox>
        {error && (
          <Alert
            type="error"
            showIcon
            message={error.message}
            description={formatErrorDetail(error)}
          />
        )}
      </Space>
    </Modal>
  );
}
