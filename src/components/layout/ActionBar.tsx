import { useState, type ReactNode } from 'react';
import { App, Button, Input, Popconfirm, Tag, Tooltip } from 'antd';
import {
  BranchesOutlined,
  FileTextOutlined,
  InboxOutlined,
  TagOutlined,
  CloudOutlined,
  ExportOutlined,
} from '@ant-design/icons';
import { useNavStore } from '@/stores/useNavStore';
import { useRepoStore } from '@/stores/useRepoStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { PhaseButton } from '@/components/common/PhaseButton';
import { formatErrorDetail } from '@/api/errors';
import { basename } from '@/lib/path';

/**
 * 右栏上半部的动态操作区（技术方案 4.3.2 的 Action Matrix）。
 *
 * 按钮按左栏选中的节点切换：工作区、本地分支、远程分支、标签、贮藏各有自己的
 * 动作集合。Checkout / Commit / Stash / Fetch 已在 Phase 3、Phase 4 接线，
 * 剩下的 Merge / Rebase / 删除标签等仍 disabled，等待后续阶段。
 */
function ActionShell({
  title,
  subtitle,
  extra,
  children,
}: {
  title: ReactNode;
  subtitle: string;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="action-bar">
      <div className="action-bar__context">
        <div className="action-bar__title">
          {title}
          {extra}
        </div>
        <div className="action-bar__subtitle">{subtitle}</div>
      </div>
      {children}
    </div>
  );
}

export function ActionBar() {
  const { message } = App.useApp();
  const selection = useNavStore((state) => state.selection);
  const repo = useRepoStore((state) => state.repo);
  const currentBranch = useRepoStore((state) => state.currentBranch);
  const worktrees = useRepoStore((state) => state.worktrees);
  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);
  const checkoutBranch = useRepoStore((state) => state.checkoutBranch);

  const [commitMessage, setCommitMessage] = useState('');
  const files = useWorkspaceStore((state) => state.files);
  const commit = useWorkspaceStore((state) => state.commit);
  const stashSave = useWorkspaceStore((state) => state.stashSave);
  const stageAll = useWorkspaceStore((state) => state.stageAll);
  const stashApply = useWorkspaceStore((state) => state.stashApply);
  const stashPop = useWorkspaceStore((state) => state.stashPop);
  const stashDrop = useWorkspaceStore((state) => state.stashDrop);

  if (!repo) return null;

  const runStash = async (action: 'apply' | 'pop' | 'drop') => {
    if (selection.type !== 'STASH') return;
    const index = selection.index;
    const failure =
      action === 'apply'
        ? await stashApply(index)
        : action === 'pop'
          ? await stashPop(index)
          : await stashDrop(index);
    if (failure) {
      message.error(formatErrorDetail(failure));
      return;
    }
    message.success(
      action === 'apply' ? '已恢复到工作区' : action === 'pop' ? '已弹出到工作区' : '已删除该贮藏',
    );
  };

  switch (selection.type) {
    case 'WORKSPACE': {
      const stagedCount = files.filter((file) => file.staged).length;

      const handleCommit = async () => {
        const failure = await commit(commitMessage);
        if (failure) {
          message.error(formatErrorDetail(failure));
          return;
        }
        message.success('提交成功');
        setCommitMessage('');
      };

      const handleStash = async () => {
        const failure = await stashSave(commitMessage.trim() || undefined);
        if (failure) {
          message.error(formatErrorDetail(failure));
          return;
        }
        message.success('已贮藏当前改动');
        setCommitMessage('');
      };

      const handleStageAll = async () => {
        const failure = await stageAll();
        if (failure) message.error(formatErrorDetail(failure));
      };

      return (
        <ActionShell
          title={
            <>
              <FileTextOutlined /> 工作区状态
            </>
          }
          subtitle={
            stagedCount > 0
              ? `已暂存 ${stagedCount} 个文件，填写信息后即可提交`
              : '在下方文件列表里暂存改动，再填写提交信息'
          }
        >
          <div className="action-bar__message-slot">
            <Input
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.target.value)}
              placeholder="Commit message…"
              onPressEnter={() => void handleCommit()}
            />
          </div>
          <Button
            type="primary"
            disabled={stagedCount === 0 || commitMessage.trim().length === 0}
            onClick={() => void handleCommit()}
          >
            Commit
          </Button>
          <Button onClick={() => void handleStash()}>Stash</Button>
          <Button onClick={() => void handleStageAll()}>Stage All</Button>
        </ActionShell>
      );
    }

    case 'LOCAL_BRANCH': {
      const isCurrent = selection.name === currentBranch;
      const owner = worktrees.find(
        (worktree) =>
          worktree.branch === selection.name && worktree.path !== currentWorktreePath,
      );

      const handleCheckout = async () => {
        const failure = await checkoutBranch(selection.name);
        if (failure) {
          message.error(formatErrorDetail(failure));
          return;
        }
        message.success(`已切换到 ${selection.name}`);
      };

      const subtitle = isCurrent
        ? '当前分支：可 Merge / Rebase / Rename'
        : owner
          ? `该分支已在 ${basename(owner.path)} 中检出，同一分支只能被一个工作区占用`
          : '非当前分支：可 Checkout / Merge / Delete';

      return (
        <ActionShell
          title={
            <>
              <BranchesOutlined /> 本地分支 · {selection.name}
            </>
          }
          subtitle={subtitle}
          extra={isCurrent ? <Tag bordered={false}>HEAD</Tag> : null}
        >
          {!isCurrent && (
            owner ? (
              <Tooltip title={`已检出：${owner.path}`}>
                <span>
                  <Button type="primary" disabled>
                    Checkout
                  </Button>
                </span>
              </Tooltip>
            ) : (
              <Button type="primary" onClick={handleCheckout}>
                Checkout
              </Button>
            )
          )}
          <PhaseButton tip="后续阶段接入（Merge / 变基等写操作）">
            <Button disabled>Merge</Button>
          </PhaseButton>
          <PhaseButton tip="Phase 3 未覆盖">
            <Button disabled>{isCurrent ? 'Rebase' : 'Delete'}</Button>
          </PhaseButton>
        </ActionShell>
      );
    }

    case 'REMOTE_BRANCH':
      return (
        <ActionShell
          title={
            <>
              <CloudOutlined /> 远程分支 · {selection.name}
            </>
          }
          subtitle="远程分支只读：可切换出本地跟踪分支"
        >
          <PhaseButton tip="后续阶段接入">
            <Button type="primary" disabled>
              Checkout as local
            </Button>
          </PhaseButton>
          <PhaseButton tip="后续阶段接入">
            <Button disabled>Merge into current</Button>
          </PhaseButton>
        </ActionShell>
      );

    case 'TAG':
      return (
        <ActionShell
          title={
            <>
              <TagOutlined /> 标签 · {selection.name}
            </>
          }
          subtitle="标签为只读引用"
        >
          <PhaseButton tip="后续阶段接入">
            <Button disabled>Checkout</Button>
          </PhaseButton>
          <PhaseButton tip="后续阶段接入">
            <Button disabled>Delete</Button>
          </PhaseButton>
        </ActionShell>
      );

    case 'STASH':
      return (
        <ActionShell
          title={
            <>
              <InboxOutlined /> 贮藏 · stash@{`{${selection.index}}`}
            </>
          }
          subtitle="恢复到工作区后可继续编辑；弹出会同时移除该贮藏"
        >
          <Button icon={<ExportOutlined />} onClick={() => void runStash('apply')}>
            Apply
          </Button>
          <Button type="primary" onClick={() => void runStash('pop')}>
            Pop
          </Button>
          <Popconfirm
            title="删除这个贮藏？"
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            onConfirm={() => void runStash('drop')}
          >
            <Button danger>Drop</Button>
          </Popconfirm>
        </ActionShell>
      );

    default:
      return null;
  }
}
