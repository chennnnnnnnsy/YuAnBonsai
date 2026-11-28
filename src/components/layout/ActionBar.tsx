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
import { useOperationStore } from '@/stores/useOperationStore';
import { useViewStore } from '@/stores/useViewStore';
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
  const { message, modal } = App.useApp();
  const selection = useNavStore((state) => state.selection);
  const repo = useRepoStore((state) => state.repo);
  const currentBranch = useRepoStore((state) => state.currentBranch);
  const worktrees = useRepoStore((state) => state.worktrees);
  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);
  const checkoutBranch = useRepoStore((state) => state.checkoutBranch);
  const mergeBranch = useOperationStore((state) => state.merge);
  const rebaseOnto = useOperationStore((state) => state.rebase);
  const operationBusy = useOperationStore((state) => state.busy);

  /** 合并 / 变基成功或进入冲突态后，把用户带到能解决冲突的地方。 */
  const afterOperation = (status: string, conflicts: number, doneText: string) => {
    if (status === 'clean') {
      message.success(doneText);
      return;
    }
    useNavStore.getState().select({ type: 'WORKSPACE' });
    useViewStore.getState().setMainView('FILE_LIST');
    message.info(`${conflicts} 个文件冲突待解决，已在「文件状态」中列出`);
  };

  const handleMerge = (branch: string) => {
    modal.confirm({
      title: `把 ${branch} 合并到 ${currentBranch ?? '当前分支'}`,
      content: (
        <div className="operation-confirm">
          将使用 <code>--no-ff</code> 创建合并提交；若产生冲突会停在冲突态，解决后点顶部「继续」。
        </div>
      ),
      okText: '开始合并',
      cancelText: '取消',
      onOk: async () => {
        const outcome = await mergeBranch(branch);
        if (!outcome) {
          const failure = useOperationStore.getState().error;
          message.error(failure ? formatErrorDetail(failure) : '合并失败');
          return;
        }
        afterOperation(outcome.status, outcome.state.conflicted.length, `已合并 ${branch}`);
      },
    });
  };

  const handleRebase = (upstream: string) => {
    modal.confirm({
      title: `把 ${currentBranch ?? '当前分支'} 变基到 ${upstream}`,
      content: (
        <div className="operation-confirm">
          变基会重写当前分支的提交（生成新的 commit hash）。若产生冲突会停在冲突态，
          解决后点顶部「继续」，也可以「跳过」当前提交或「中止」回到变基前。
        </div>
      ),
      okText: '开始变基',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        const outcome = await rebaseOnto(upstream);
        if (!outcome) {
          const failure = useOperationStore.getState().error;
          message.error(failure ? formatErrorDetail(failure) : '变基失败');
          return;
        }
        afterOperation(outcome.status, outcome.state.conflicted.length, `已变基到 ${upstream}`);
      },
    });
  };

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
          <Button
            loading={operationBusy === 'merge'}
            disabled={isCurrent}
            title={isCurrent ? '当前分支无法合并到自己' : `git merge --no-ff ${selection.name}`}
            onClick={() => handleMerge(selection.name)}
          >
            Merge
          </Button>
          {isCurrent ? (
            <Button
              loading={operationBusy === 'rebase'}
              title={`git rebase ${selection.name}`}
              onClick={() => handleRebase(selection.name)}
            >
              Rebase
            </Button>
          ) : (
            <PhaseButton tip="删除本地分支尚未接入">
              <Button disabled>Delete</Button>
            </PhaseButton>
          )}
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
          <Button
            loading={operationBusy === 'merge'}
            title={`git merge --no-ff ${selection.name}`}
            onClick={() => handleMerge(selection.name)}
          >
            Merge into current
          </Button>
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
