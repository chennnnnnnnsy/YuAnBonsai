import { useMemo, useState } from 'react';
import { App, Button, Descriptions, Dropdown, Modal, Tag, Tooltip } from 'antd';
import type { MenuProps } from 'antd';
import {
  AppstoreOutlined,
  BranchesOutlined,
  CheckOutlined,
  CloudDownloadOutlined,
  CloudUploadOutlined,
  DownOutlined,
  FolderOpenOutlined,
  PlusOutlined,
  SettingOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { useRepoStore } from '@/stores/useRepoStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useOpenRepo } from '@/hooks/useOpenRepo';
import { workspaceApi } from '@/api/git';
import { normalizeError } from '@/api/errors';
import { basename } from '@/lib/path';
import { formatErrorDetail } from '@/api/errors';
import { CreateWorktreeModal } from '@/components/worktree/CreateWorktreeModal';
import { WorktreeManagerModal } from '@/components/worktree/WorktreeManagerModal';

/** 项目/Worktree 下拉里的一项：名称 + 分支 + 完整路径。 */
function WorktreeMenuLabel({
  path,
  branch,
  isMain,
  isCurrent,
}: {
  path: string;
  branch: string | null;
  isMain: boolean;
  isCurrent: boolean;
}) {
  return (
    <span className="wt-menu-item">
      <span className="wt-menu-item__row">
        <span className="wt-menu-item__name">{basename(path)}</span>
        {isMain && (
          <Tag bordered={false} color="default" className="wt-menu-item__badge">
            主工作区
          </Tag>
        )}
        {isCurrent && (
          <Tag bordered={false} color="green" className="wt-menu-item__badge">
            当前
          </Tag>
        )}
      </span>
      <span className="wt-menu-item__row wt-menu-item__meta">
        <BranchesOutlined />
        <span>{branch ?? 'detached HEAD'}</span>
      </span>
    </span>
  );
}

export function TopNav() {
  const { message } = App.useApp();
  const repo = useRepoStore((state) => state.repo);
  const worktrees = useRepoStore((state) => state.worktrees);
  const currentBranch = useRepoStore((state) => state.currentBranch);
  const baseBranch = useRepoStore((state) => state.baseBranch);
  const branches = useRepoStore((state) => state.branches);
  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);
  const selectWorktree = useRepoStore((state) => state.selectWorktree);
  const setBaseBranch = useRepoStore((state) => state.setBaseBranch);
  const checkoutBranch = useRepoStore((state) => state.checkoutBranch);
  const openRepoAction = useOpenRepo();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [netBusy, setNetBusy] = useState<'fetch' | 'pull' | 'push' | null>(null);

  const refreshBranches = useRepoStore((state) => state.refreshBranches);
  const refreshWorktrees = useRepoStore((state) => state.refreshWorktrees);
  const loadWorkspace = useWorkspaceStore((state) => state.load);

  const runNetwork = async (action: 'fetch' | 'pull' | 'push') => {
    if (!currentWorktreePath || netBusy) return;
    setNetBusy(action);
    try {
      await workspaceApi[action](currentWorktreePath);
      await Promise.all([refreshBranches(), refreshWorktrees(), loadWorkspace()]);
      message.success(
        action === 'fetch' ? '已拉取远程更新' : action === 'pull' ? '已快进到最新提交' : '已推送',
      );
    } catch (error) {
      message.error(formatErrorDetail(normalizeError(error)));
    } finally {
      setNetBusy(null);
    }
  };

  const activeWorktree = useMemo(
    () => worktrees.find((wt) => wt.path === currentWorktreePath) ?? null,
    [currentWorktreePath, worktrees],
  );

  const repoMenuItems = useMemo<MenuProps['items']>(() => {
    const items: MenuProps['items'] = [];

    if (worktrees.length > 0) {
      items.push({
        type: 'group',
        key: 'worktree-group',
        label: '工作区（Worktree）',
        children: worktrees.map((wt) => ({
          key: `wt:${wt.path}`,
          label: (
            <WorktreeMenuLabel
              path={wt.path}
              branch={wt.branch}
              isMain={wt.isMain}
              isCurrent={wt.path === currentWorktreePath}
            />
          ),
        })),
      });
      items.push({ type: 'divider' });
    }

    items.push({
      key: 'open',
      icon: <FolderOpenOutlined />,
      label: '打开仓库…',
    });
    items.push({
      key: 'create-worktree',
      icon: <PlusOutlined />,
      label: '新建 Worktree…',
      disabled: worktrees.length === 0,
    });
    items.push({
      key: 'manage-worktrees',
      icon: <AppstoreOutlined />,
      label: '管理工作区…',
      disabled: worktrees.length === 0,
    });

    return items;
  }, [currentWorktreePath, worktrees]);

  const handleRepoMenuClick: MenuProps['onClick'] = async ({ key }) => {
    if (key === 'open') {
      await openRepoAction();
      return;
    }
    if (key === 'create-worktree') {
      setCreateOpen(true);
      return;
    }
    if (key === 'manage-worktrees') {
      setManagerOpen(true);
      return;
    }
    if (key.startsWith('wt:')) {
      await selectWorktree(key.slice(3));
    }
  };

  /** 当前工作区能切过去的分支：被别的工作区占用的置灰并标出占用者。 */
  const branchMenuItems = useMemo<MenuProps['items']>(
    () =>
      branches.local.map((branch) => {
        const owner = worktrees.find(
          (worktree) => worktree.branch === branch.name && worktree.path !== currentWorktreePath,
        );
        return {
          key: `co:${branch.name}`,
          icon: branch.name === currentBranch ? <CheckOutlined /> : undefined,
          label: owner ? `${branch.name}（已检出：${basename(owner.path)}）` : branch.name,
          disabled: Boolean(owner),
        };
      }),
    [branches.local, currentBranch, currentWorktreePath, worktrees],
  );

  const handleBranchMenuClick: MenuProps['onClick'] = async ({ key }) => {
    if (!key.startsWith('co:')) return;
    const branch = key.slice(3);
    const failure = await checkoutBranch(branch);
    if (failure) {
      message.error(formatErrorDetail(failure));
      return;
    }
    message.success(`已切换到 ${branch}`);
  };

  const baseBranchItems = useMemo<MenuProps['items']>(
    () =>
      branches.local.map((branch) => ({
        key: branch.name,
        label: branch.name,
      })),
    [branches.local],
  );

  return (
    <>
      <header className="top-nav">
        <Dropdown
          trigger={['click']}
          menu={{
            items: repoMenuItems,
            onClick: handleRepoMenuClick,
            // 让下拉在点击后保持宽度稳定
            style: { minWidth: 280 },
          }}
          placement="bottomLeft"
        >
          <button
            type="button"
            className={`top-nav__repo-trigger${repo ? '' : ' is-empty'}`}
            title={repo ? repo.rootPath : '打开一个本地 Git 仓库'}
          >
            <FolderOpenOutlined />
            <span className="top-nav__repo-name">{repo ? repo.name : '打开仓库'}</span>
            {repo && activeWorktree && !activeWorktree.isMain && (
              <span className="top-nav__repo-worktree">· {basename(activeWorktree.path)}</span>
            )}
            <DownOutlined style={{ fontSize: 10, opacity: 0.5 }} />
          </button>
        </Dropdown>

        {repo && (
          <>
            <div className="top-nav__divider" />

            <Tooltip title="对比基线分支（Phase 2 用于计算 ahead / behind）">
              <Dropdown
                trigger={['click']}
                disabled={branches.local.length === 0}
                menu={{
                  items: baseBranchItems,
                  selectable: true,
                  selectedKeys: baseBranch ? [baseBranch] : [],
                  onClick: ({ key }) => setBaseBranch(key),
                }}
              >
                <span className="top-nav__chip top-nav__chip--clickable">
                  <span aria-hidden>⤴</span>
                  <strong>{baseBranch ?? '无基线'}</strong>
                  <DownOutlined style={{ fontSize: 9, opacity: 0.5 }} />
                </span>
              </Dropdown>
            </Tooltip>

            <Tooltip title="切换当前工作区的分支">
              <Dropdown
                trigger={['click']}
                disabled={branches.local.length === 0 || repo.isDetached}
                menu={{
                  items: branchMenuItems,
                  onClick: handleBranchMenuClick,
                  style: { minWidth: 220, maxHeight: 360, overflow: 'auto' },
                }}
              >
                <span className="top-nav__chip top-nav__chip--clickable">
                  <BranchesOutlined style={{ fontSize: 11 }} />
                  <strong>{currentBranch ?? 'detached HEAD'}</strong>
                  <DownOutlined style={{ fontSize: 9, opacity: 0.5 }} />
                </span>
              </Dropdown>
            </Tooltip>
          </>
        )}

        <div className="top-nav__spacer" />

        <Tooltip title="fetch --all --prune：只更新远程跟踪分支，不改工作区">
          <span>
            <Button
              size="small"
              icon={<SyncOutlined />}
              loading={netBusy === 'fetch'}
              disabled={!currentWorktreePath || (netBusy !== null && netBusy !== 'fetch')}
              onClick={() => void runNetwork('fetch')}
            >
              Fetch
            </Button>
          </span>
        </Tooltip>
        <Tooltip title="pull --ff-only：只能快进，需要合并时请用命令行">
          <span>
            <Button
              size="small"
              icon={<CloudDownloadOutlined />}
              loading={netBusy === 'pull'}
              disabled={!currentWorktreePath || (netBusy !== null && netBusy !== 'pull')}
              onClick={() => void runNetwork('pull')}
            >
              Pull
            </Button>
          </span>
        </Tooltip>
        <Tooltip title="push 当前分支到其上游分支">
          <span>
            <Button
              size="small"
              icon={<CloudUploadOutlined />}
              loading={netBusy === 'push'}
              disabled={!currentWorktreePath || (netBusy !== null && netBusy !== 'push')}
              onClick={() => void runNetwork('push')}
            >
              Push
            </Button>
          </span>
        </Tooltip>

        <div className="top-nav__divider" />

        <Tooltip title="设置">
          <Button type="text" size="small" icon={<SettingOutlined />} onClick={() => setSettingsOpen(true)} />
        </Tooltip>

        <Modal
          open={settingsOpen}
          title="设置"
          footer={null}
          width={520}
          onCancel={() => setSettingsOpen(false)}
          destroyOnHidden
        >
          <Descriptions column={1} size="small" bordered>
            <Descriptions.Item label="应用版本">0.3.0 (Phase 3)</Descriptions.Item>
            <Descriptions.Item label="UI 主题">Serene · 鼠尾草绿</Descriptions.Item>
            <Descriptions.Item label="技术栈">Tauri 2 / Rust / React 18 / Antd 5 / Zustand</Descriptions.Item>
            <Descriptions.Item label="Git 通信">
              读：git2（log / status / branches）；写：系统 Git CLI
            </Descriptions.Item>
          </Descriptions>
          <p style={{ marginTop: 12, marginBottom: 0, color: '#8B9599', fontSize: 12 }}>
            设置项将在后续阶段接入（主题切换、默认对比基线、Git 可执行文件路径等）。
          </p>
        </Modal>
      </header>

      <CreateWorktreeModal open={createOpen} onClose={() => setCreateOpen(false)} />
      <WorktreeManagerModal open={managerOpen} onClose={() => setManagerOpen(false)} />
    </>
  );
}
