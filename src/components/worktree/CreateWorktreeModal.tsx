import { useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, Form, Input, Modal, Radio, Select, Typography } from 'antd';
import { useRepoStore } from '@/stores/useRepoStore';
import type { CreateWorktreeInput, WorktreeMode } from '@/api/types';
import {
  deriveDetachedTarget,
  deriveWorktreeTarget,
  isAbsolutePath,
  validateBranchName,
} from '@/lib/worktree';
import { useT } from '@/i18n';
import { formatErrorDetail } from '@/api/errors';
import type { AppErrorPayload } from '@/api/types';

interface FormValues {
  mode: WorktreeMode;
  branch?: string;
  newBranch?: string;
  startPoint?: string;
  target: string;
}

export function CreateWorktreeModal({ open, onClose }: { open: boolean; onClose(): void }) {
  const t = useT();
  const { message } = App.useApp();
  const [form] = Form.useForm<FormValues>();
  const repo = useRepoStore((state) => state.repo);
  const branches = useRepoStore((state) => state.branches);
  const worktrees = useRepoStore((state) => state.worktrees);
  const createWorktree = useRepoStore((state) => state.createWorktree);
  const repoPath = useRepoStore((state) => state.currentRepoPath);
  const [mode, setMode] = useState<WorktreeMode>('existing');
  const [newBranch, setNewBranch] = useState('');
  const [startPoint, setStartPoint] = useState('HEAD');
  const [targetTouched, setTargetTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<AppErrorPayload | null>(null);

  /** 已被任一 worktree 检出的分支不能再被检出（Git 的硬约束）。 */
  const usedBranches = useMemo(
    () => new Set(worktrees.map((item) => item.branch).filter(Boolean) as string[]),
    [worktrees],
  );

  const freeBranches = useMemo(
    () => branches.local.filter((item) => !usedBranches.has(item.name)),
    [branches.local, usedBranches],
  );

  const startPointOptions = useMemo(() => {
    const options = branches.local.map((item) => ({ label: item.name, value: item.name }));
    if (mode === 'detached') {
      options.push(...branches.tags.map((tag) => ({ label: `tag: ${tag}`, value: tag })));
    }
    if (!options.some((option) => option.value === 'HEAD')) {
      options.push({ label: t('worktree.headOption'), value: 'HEAD' });
    }
    return options;
  }, [branches.local, branches.tags, mode, t]);

  useEffect(() => {
    if (!open) return;
    const state = useRepoStore.getState();
    const used = new Set(
      state.worktrees.map((worktree) => worktree.branch).filter(Boolean) as string[],
    );
    const free = state.branches.local.filter((item) => !used.has(item.name));
    const firstFree = free[0]?.name ?? state.branches.local[0]?.name ?? '';
    form.setFieldsValue({
      mode: 'existing',
      branch: firstFree,
      newBranch: '',
      startPoint: state.currentBranch ?? firstFree ?? 'HEAD',
      target: firstFree ? deriveWorktreeTarget(state.currentRepoPath ?? '', firstFree) : '',
    });
    setMode('existing');
    setNewBranch('');
    setStartPoint(state.currentBranch ?? firstFree ?? 'HEAD');
    setTargetTouched(false);
    setError(null);
  }, [open, form, repoPath]);

  // 用户没手动改过路径时，跟随模式 / 分支推导；游离头用「项目名-随机后缀」。
  useEffect(() => {
    if (!open || targetTouched || !repoPath) return;
    if (mode === 'detached') {
      if (startPoint) form.setFieldValue('target', deriveDetachedTarget(repoPath));
      return;
    }
    const key = mode === 'new' ? newBranch.trim() : form.getFieldValue('branch');
    if (key) form.setFieldValue('target', deriveWorktreeTarget(repoPath, key));
  }, [mode, newBranch, startPoint, open, repoPath, targetTouched, form]);

  const handleSubmit = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    if (!isAbsolutePath(values.target.trim())) {
      setError({ code: 'INVALID_ARGUMENT', message: t('worktree.absolutePath') });
      return;
    }
    if (values.mode === 'new') {
      const invalid = validateBranchName(values.newBranch ?? '');
      if (invalid) {
        setError({ code: 'INVALID_BRANCH_NAME', message: invalid });
        return;
      }
    }

    const input: CreateWorktreeInput = {
      repoPath: repoPath ?? '',
      mode: values.mode,
      target: values.target.trim(),
      branch: values.mode === 'existing' ? (values.branch ?? null) : null,
      newBranch: values.mode === 'new' ? (values.newBranch?.trim() ?? null) : null,
      startPoint:
        values.mode === 'new' || values.mode === 'detached'
          ? (values.startPoint ?? 'HEAD')
          : null,
    };

    setSubmitting(true);
    setError(null);
    const failure = await createWorktree(input);
    setSubmitting(false);
    if (failure) {
      setError(failure);
      return;
    }
    message.success(t('worktree.created'));
    onClose();
  };

  return (
    <Modal
      open={open}
      title={repo ? `${t('worktree.createTitle')} · ${repo.name}` : t('worktree.createTitle')}
      width={620}
      onCancel={onClose}
      destroyOnHidden
      footer={
        <div className="worktree-modal__footer">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="primary" loading={submitting} onClick={() => void handleSubmit()}>
            {t('common.create')}
          </Button>
        </div>
      }
    >
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item name="mode" label={t('worktree.modeLabel')}>
          <Radio.Group
            optionType="button"
            buttonStyle="solid"
            onChange={(event) => setMode(event.target.value as WorktreeMode)}
            options={[
              { label: t('worktree.existing'), value: 'existing' },
              { label: t('worktree.newBranch'), value: 'new' },
              { label: t('worktree.detached'), value: 'detached' },
            ]}
          />
        </Form.Item>

        {mode === 'existing' && (
          <Form.Item
            name="branch"
            label={t('worktree.branchLabel')}
            rules={[{ required: true, message: t('worktree.branchRequired') }]}
            extra={
              freeBranches.length === 0
                ? t('worktree.noFreeBranches')
                : t('worktree.freeBranchHint')
            }
          >
            <Select
              placeholder={t('worktree.placeholderBranch')}
              options={freeBranches.map((item) => ({ label: item.name, value: item.name }))}
            />
          </Form.Item>
        )}

        {mode === 'new' && (
          <>
            <Form.Item
              name="newBranch"
              label={t('worktree.newBranchLabel')}
              rules={[{ required: true, message: t('worktree.newBranchRequired') }]}
            >
              <Input
                placeholder="feature/xxx"
                onChange={(event) => setNewBranch(event.target.value)}
              />
            </Form.Item>
            <Form.Item
              name="startPoint"
              label={t('worktree.startPointLabel')}
              extra={t('worktree.startPointExtra')}
            >
              <Select options={startPointOptions} showSearch onChange={setStartPoint} />
            </Form.Item>
          </>
        )}

        {mode === 'detached' && (
          <Form.Item
            name="startPoint"
            label={t('worktree.commitLabel')}
            extra={t('worktree.detachedHint')}
          >
            <Select options={startPointOptions} showSearch onChange={setStartPoint} />
          </Form.Item>
        )}

        <Form.Item
          name="target"
          label={t('worktree.pathLabel')}
          rules={[{ required: true, message: t('worktree.pathRequired') }]}
          extra={
            <span>
              {t('worktree.pathHint')}{' '}
              <Typography.Link
                onClick={() => {
                  if (!repoPath) return;
                  const next =
                    mode === 'detached'
                      ? deriveDetachedTarget(repoPath)
                      : deriveWorktreeTarget(repoPath, newBranch || form.getFieldValue('branch') || 'worktree');
                  form.setFieldValue('target', next);
                  setTargetTouched(false);
                }}
              >
                {t('worktree.suggestPath')}
              </Typography.Link>
            </span>
          }
        >
          <Input onChange={() => setTargetTouched(true)} placeholder="/Users/you/codes/repo-feature" />
        </Form.Item>

        {error && (
          <Alert
            type="error"
            showIcon
            message={error.message}
            description={formatErrorDetail(error)}
          />
        )}

        {mode === 'existing' && freeBranches.length === 0 && (
          <Alert type="warning" showIcon message={t('worktree.noFreeBranches')} />
        )}
      </Form>
    </Modal>
  );
}
