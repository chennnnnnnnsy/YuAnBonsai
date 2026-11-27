import { useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, Form, Input, Modal, Radio, Select, Typography } from 'antd';
import { useRepoStore } from '@/stores/useRepoStore';
import { deriveWorktreeTarget, isAbsolutePath, validateBranchName } from '@/lib/worktree';
import { formatErrorDetail } from '@/api/errors';
import type { AppErrorPayload, WorktreeMode } from '@/api/types';

interface CreateWorktreeModalProps {
  open: boolean;
  onClose: () => void;
}

interface FormValues {
  mode: WorktreeMode;
  /** existing：要检出的已有分支 */
  branch?: string;
  /** new：新分支名 */
  newBranch?: string;
  /** new / detached：起点 */
  startPoint?: string;
  target: string;
}

const MODE_OPTIONS: { label: string; value: WorktreeMode }[] = [
  { label: '已有分支', value: 'existing' },
  { label: '新建分支', value: 'new' },
  { label: '游离头', value: 'detached' },
];

/**
 * 「新建 Worktree」表单（技术方案 4.2.1 的三种模式）。
 *
 * 前端只负责：推导推荐路径、做轻量必填校验、把后端错误码翻译成表单里的 Alert。
 * 分支是否已被占用、目标目录是否可用，最终都由 Rust 端判定。
 */
export function CreateWorktreeModal({ open, onClose }: CreateWorktreeModalProps) {
  const { message } = App.useApp();
  const [form] = Form.useForm<FormValues>();
  const repo = useRepoStore((state) => state.repo);
  const repoPath = useRepoStore((state) => state.currentRepoPath);
  const worktrees = useRepoStore((state) => state.worktrees);
  const branches = useRepoStore((state) => state.branches);
  const createWorktree = useRepoStore((state) => state.createWorktree);

  const [error, setError] = useState<AppErrorPayload | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [targetTouched, setTargetTouched] = useState(false);

  const mode = Form.useWatch('mode', form) ?? 'existing';
  const branch = Form.useWatch('branch', form);
  const newBranch = Form.useWatch('newBranch', form);
  const startPoint = Form.useWatch('startPoint', form);

  /** 已被任一 worktree 检出的分支不能再被检出（Git 的硬约束）。 */
  const usedBranches = useMemo(
    () => new Set(worktrees.map((worktree) => worktree.branch).filter(Boolean) as string[]),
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
      options.push({ label: 'HEAD（当前提交）', value: 'HEAD' });
    }
    return options;
  }, [branches.local, branches.tags, mode]);

  /** 推荐路径的"关键词"：决定目录名后缀。 */
  const derivedKey =
    mode === 'new' ? newBranch?.trim() : mode === 'existing' ? branch : startPoint;

  // 只在每次打开时重置一次；分支切换不该把用户填了一半的表单冲掉。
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
    setTargetTouched(false);
    setError(null);
    // repoPath 变化说明仓库刚加载完（或切换了工作区），需要重新填默认值。
  }, [open, form, repoPath]);

  // 用户没手动改过路径时，跟随分支自动推导。
  useEffect(() => {
    if (!open || targetTouched) return;
    if (!derivedKey || !repoPath) return;
    form.setFieldValue('target', deriveWorktreeTarget(repoPath, derivedKey));
  }, [derivedKey, form, open, repoPath, targetTouched]);

  const handleSubmit = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }

    if (!isAbsolutePath(values.target.trim())) {
      setError({ code: 'INVALID_ARGUMENT', message: '目标路径必须是以 / 开头的绝对路径' });
      return;
    }

    if (values.mode === 'new') {
      const invalid = validateBranchName(values.newBranch ?? '');
      if (invalid) {
        setError({ code: 'INVALID_BRANCH_NAME', message: invalid });
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    const failure = await createWorktree({
      mode: values.mode,
      target: values.target.trim(),
      branch: values.mode === 'existing' ? values.branch ?? null : null,
      newBranch: values.mode === 'new' ? values.newBranch?.trim() ?? null : null,
      startPoint:
        values.mode === 'new'
          ? (values.startPoint ?? 'HEAD')
          : values.mode === 'detached'
            ? (values.startPoint ?? 'HEAD')
            : null,
    });
    setSubmitting(false);

    if (failure) {
      setError(failure);
      return;
    }
    message.success('工作区已创建并切换');
    onClose();
  };

  return (
    <Modal
      open={open}
      title={repo ? `新建 Worktree · ${repo.name}` : '新建 Worktree'}
      width={600}
      onCancel={onClose}
      destroyOnHidden
      footer={[
        <Button key="cancel" onClick={onClose} disabled={submitting}>
          取消
        </Button>,
        <Button key="submit" type="primary" loading={submitting} onClick={handleSubmit}>
          创建
        </Button>,
      ]}
    >
      {error && (
        <Alert
          type="error"
          showIcon
          className="worktree-form__alert"
          message={error.message}
          description={error.detail ? <pre className="worktree-form__detail">{formatErrorDetail(error)}</pre> : undefined}
        />
      )}

      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item name="mode" label="创建方式">
          <Radio.Group optionType="button" buttonStyle="solid" options={MODE_OPTIONS} />
        </Form.Item>

        {mode === 'existing' && (
          <Form.Item
            name="branch"
            label="检出的分支"
            rules={[{ required: true, message: '请选择一个分支' }]}
            extra={
              freeBranches.length === 0
                ? '所有本地分支都已被其它工作区检出，请改用「新建分支」。'
                : '只列出当前未被占用的分支。'
            }
          >
            <Select
              showSearch
              placeholder="选择一个本地分支"
              options={freeBranches.map((item) => ({ label: item.name, value: item.name }))}
            />
          </Form.Item>
        )}

        {mode === 'new' && (
          <>
            <Form.Item
              name="newBranch"
              label="新分支名"
              rules={[{ required: true, message: '请填写新分支名' }]}
            >
              <Input placeholder="feature/my-feature" autoComplete="off" />
            </Form.Item>
            <Form.Item name="startPoint" label="起点" extra="新分支从该提交创建（默认当前分支）。">
              <Select showSearch options={startPointOptions} />
            </Form.Item>
          </>
        )}

        {mode === 'detached' && (
          <Form.Item
            name="startPoint"
            label="检出的提交"
            extra="游离头工作区不占用分支，适合临时查看历史或跑一次性验证。"
          >
            <Select showSearch options={startPointOptions} />
          </Form.Item>
        )}

        <Form.Item
          name="target"
          label="目标目录"
          rules={[{ required: true, message: '请填写目标目录' }]}
          extra={
            <span>
              推荐与仓库同级；父目录必须已存在，目标目录本身必须不存在。
              {derivedKey && (
                <Typography.Link
                  style={{ marginLeft: 8 }}
                  onClick={() => {
                    setTargetTouched(false);
                    form.setFieldValue('target', deriveWorktreeTarget(repoPath ?? '', derivedKey));
                  }}
                >
                  使用推荐路径
                </Typography.Link>
              )}
            </span>
          }
        >
          <Input
            onChange={() => setTargetTouched(true)}
            spellCheck={false}
            autoComplete="off"
            placeholder="/Users/you/codes/repo-feature-x"
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
