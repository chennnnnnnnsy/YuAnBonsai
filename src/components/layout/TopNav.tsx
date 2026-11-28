import { useMemo, useState } from 'react';
import { App, Button, Dropdown, Modal, Radio, Space, Tag, Tooltip, Typography } from 'antd';
import type { MenuProps } from 'antd';
import {
  BranchesOutlined,
  CloudDownloadOutlined,
  CloudUploadOutlined,
  DeleteOutlined,
  DownloadOutlined,
  DownOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  PlusOutlined,
  ReloadOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { useProjectStore } from '@/stores/useProjectStore';
import { useRepoStore } from '@/stores/useRepoStore';
import { useNavStore } from '@/stores/useNavStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { workspaceApi } from '@/api/git';
import { normalizeError } from '@/api/errors';
import { useT, useI18nStore, type Locale } from '@/i18n';
import { basename } from '@/lib/path';
import type { ProjectEntry, WorktreeInfo } from '@/api/types';
import { CreateWorktreeModal } from '@/components/worktree/CreateWorktreeModal';
import { WorktreeManagerModal } from '@/components/worktree/WorktreeManagerModal';
import {
  CloneProjectModal,
  NewProjectModal,
  RemoveProjectModal,
} from '@/components/project/ProjectModals';
import { DetachedSyncModal } from '@/components/layout/DetachedSyncModal';

function worktreeLabel(worktree: WorktreeInfo, mainLabel: string): string {
  if (worktree.isMain) return mainLabel;
  return worktree.branch ?? basename(worktree.path);
}

export function TopNav() {
  const t = useT();
  const { message } = App.useApp();
  const projects = useProjectStore((state) => state.projects);
  const currentProjectPath = useProjectStore((state) => state.currentProjectPath);
  const openProject = useProjectStore((state) => state.openProject);

  const worktrees = useRepoStore((state) => state.worktrees);
  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);
  const isDetached = useRepoStore((state) => state.isDetached);
  const selectWorktree = useRepoStore((state) => state.selectWorktree);
  const refreshHead = useRepoStore((state) => state.refreshHead);
  const refreshBranches = useRepoStore((state) => state.refreshBranches);
  const refreshWorktrees = useRepoStore((state) => state.refreshWorktrees);
  const selectNav = useNavStore((state) => state.select);

  const [createWorktreeOpen, setCreateWorktreeOpen] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<ProjectEntry | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [detachedMode, setDetachedMode] = useState<'pull' | 'push' | null>(null);
  const [netBusy, setNetBusy] = useState<'fetch' | 'pull' | 'push' | null>(null);

  const locale = useI18nStore((state) => state.locale);
  const setLocale = useI18nStore((state) => state.setLocale);

  const currentProject = useMemo(
    () => projects.find((project) => project.path === currentProjectPath) ?? null,
    [projects, currentProjectPath],
  );
  const currentWorktree = worktrees.find((worktree) => worktree.path === currentWorktreePath) ?? null;

  const projectItems: MenuProps['items'] = [
    {
      type: 'group',
      label: t('nav.recentProjects'),
      children: projects.length
        ? projects.map((project) => ({
            key: `project:${project.path}`,
            label: (
              <div className="menu-row">
                <span className="menu-row__name">{project.name}</span>
                {project.path === currentProjectPath && (
                  <Tag color="green" bordered={false}>
                    {t('nav.current')}
                  </Tag>
                )}
                <button
                  type="button"
                  className="menu-row__action"
                  title={t('project.remove')}
                  onClick={(event) => {
                    event.stopPropagation();
                    setRemoveTarget(project);
                  }}
                >
                  <DeleteOutlined />
                </button>
              </div>
            ),
          }))
        : [
            {
              key: 'empty',
              label: <span className="menu-empty">{t('nav.noProjects')}</span>,
              disabled: true,
            },
          ],
    },
    { type: 'divider' },
    { key: 'new-project', icon: <PlusOutlined />, label: t('nav.newProject') },
    { key: 'import-project', icon: <FolderOpenOutlined />, label: t('nav.importProject') },
    { key: 'clone-project', icon: <DownloadOutlined />, label: t('nav.cloneProject') },
    { type: 'divider' },
    {
      key: 'remove-project',
      icon: <DeleteOutlined />,
      danger: true,
      disabled: !currentProject,
      label: t('nav.removeProject'),
    },
  ];

  const worktreeItems: MenuProps['items'] = [
    ...worktrees.map((worktree) => ({
      key: `worktree:${worktree.path}`,
      label: (
        <div className="menu-row">
          <span className="menu-row__name">{worktreeLabel(worktree, t('nav.mainWorktree'))}</span>
          {worktree.branch && <span className="menu-row__hint">{worktree.branch}</span>}
          {worktree.isDetached && <span className="menu-row__hint">{t('worktree.detached')}</span>}
          {worktree.path === currentWorktreePath && (
            <Tag color="green" bordered={false}>
              {t('nav.current')}
            </Tag>
          )}
        </div>
      ),
    })),
    { type: 'divider' },
    { key: 'new-worktree', icon: <PlusOutlined />, label: t('nav.newWorktree') },
    { key: 'manage-worktrees', icon: <FolderOutlined />, label: t('nav.manageWorktrees') },
  ];

  const handleProjectMenu: MenuProps['onClick'] = async ({ key }) => {
    if (key.startsWith('project:')) {
      const path = key.slice('project:'.length);
      const opened = await openProject(path);
      if (opened) {
        const branch = useRepoStore.getState().currentBranch;
        if (branch) selectNav({ type: 'LOCAL_BRANCH', name: branch });
        else useNavStore.getState().reset();
        message.success(t('project.opened', { name: basename(path) }));
      }
      return;
    }
    switch (key) {
      case 'new-project':
        setNewProjectOpen(true);
        break;
      case 'import-project': {
        const picked = await openDialog({ directory: true, multiple: false, title: t('nav.importProject') });
        if (typeof picked !== 'string') return;
        const opened = await openProject(picked);
        if (opened) {
          const branch = useRepoStore.getState().currentBranch;
          if (branch) selectNav({ type: 'LOCAL_BRANCH', name: branch });
          else useNavStore.getState().reset();
        }
        break;
      }
      case 'clone-project':
        setCloneOpen(true);
        break;
      case 'remove-project':
        if (currentProject) setRemoveTarget(currentProject);
        break;
      default:
        break;
    }
  };

  const handleWorktreeMenu: MenuProps['onClick'] = async ({ key }) => {
    if (key.startsWith('worktree:')) {
      const path = key.slice('worktree:'.length);
      await selectWorktree(path);
      const branch = useRepoStore.getState().currentBranch;
      if (branch) selectNav({ type: 'LOCAL_BRANCH', name: branch });
      else useNavStore.getState().reset();
      return;
    }
    if (key === 'new-worktree') setCreateWorktreeOpen(true);
    if (key === 'manage-worktrees') setManagerOpen(true);
  };

  const runNetwork = async (kind: 'fetch' | 'pull' | 'push') => {
    if (!currentWorktreePath) return;
    if (isDetached && kind !== 'fetch') {
      setDetachedMode(kind);
      return;
    }
    setNetBusy(kind);
    try {
      await workspaceApi[kind](currentWorktreePath);
      await refreshHead();
      await refreshBranches();
      await refreshWorktrees();
      await useWorkspaceStore.getState().refresh();
      message.success(t(`nav.${kind}`));
    } catch (error) {
      message.error(normalizeError(error).message);
    } finally {
      setNetBusy(null);
    }
  };

  return (
    <header className="top-nav">
      <div className="top-nav__left">
        <Dropdown
          menu={{ items: projectItems, onClick: handleProjectMenu }}
          trigger={['click']}
          placement="bottomLeft"
        >
          <Button type="text" className="top-nav__context">
            <FolderOutlined />
            <span className="top-nav__context-name">
              {currentProject?.name ?? t('nav.projects')}
            </span>
            <DownOutlined className="top-nav__caret" />
          </Button>
        </Dropdown>

        <span className="top-nav__sep">｜</span>

        <Dropdown
          menu={{ items: worktreeItems, onClick: handleWorktreeMenu }}
          trigger={['click']}
          placement="bottomLeft"
          disabled={!currentProjectPath}
        >
          <Button type="text" className="top-nav__context" disabled={!currentProjectPath}>
            <BranchesOutlined />
            <span className="top-nav__context-name">
              {currentWorktree
                ? worktreeLabel(currentWorktree, t('nav.mainWorktree'))
                : t('nav.workspace')}
            </span>
            <DownOutlined className="top-nav__caret" />
          </Button>
        </Dropdown>
      </div>

      <div className="top-nav__right">
        <Tooltip title={t('nav.fetch')}>
          <Button
            type="text"
            icon={<ReloadOutlined />}
            loading={netBusy === 'fetch'}
            disabled={!currentWorktreePath}
            onClick={() => void runNetwork('fetch')}
          >
            {t('nav.fetch')}
          </Button>
        </Tooltip>
        <Tooltip title={t('nav.pull')}>
          <Button
            type="text"
            icon={<CloudDownloadOutlined />}
            loading={netBusy === 'pull'}
            disabled={!currentWorktreePath}
            onClick={() => void runNetwork('pull')}
          >
            {t('nav.pull')}
          </Button>
        </Tooltip>
        <Tooltip title={t('nav.push')}>
          <Button
            type="text"
            icon={<CloudUploadOutlined />}
            loading={netBusy === 'push'}
            disabled={!currentWorktreePath}
            onClick={() => void runNetwork('push')}
          >
            {t('nav.push')}
          </Button>
        </Tooltip>
        <Button
          type="text"
          icon={<SettingOutlined />}
          onClick={() => setSettingsOpen(true)}
        />
      </div>

      <NewProjectModal open={newProjectOpen} onClose={() => setNewProjectOpen(false)} />
      <CloneProjectModal open={cloneOpen} onClose={() => setCloneOpen(false)} />
      <RemoveProjectModal project={removeTarget} onClose={() => setRemoveTarget(null)} />
      <CreateWorktreeModal open={createWorktreeOpen} onClose={() => setCreateWorktreeOpen(false)} />
      <WorktreeManagerModal open={managerOpen} onClose={() => setManagerOpen(false)} />
      <DetachedSyncModal mode={detachedMode} onClose={() => setDetachedMode(null)} />

      <Modal
        open={settingsOpen}
        title={t('settings.title')}
        footer={null}
        onCancel={() => setSettingsOpen(false)}
        width={480}
        destroyOnHidden
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <div>
            <Typography.Text type="secondary">{t('settings.language')}</Typography.Text>
            <div style={{ marginTop: 8 }}>
              <Radio.Group
                value={locale}
                onChange={(event) => setLocale(event.target.value as Locale)}
                optionType="button"
                buttonStyle="solid"
                options={[
                  { value: 'zh', label: '中文' },
                  { value: 'en', label: 'English' },
                ]}
              />
            </div>
          </div>
          <div>
            <Typography.Text type="secondary">{t('settings.about')}</Typography.Text>
            <Typography.Paragraph style={{ marginTop: 6, marginBottom: 0 }}>
              {t('settings.aboutBody')}
            </Typography.Paragraph>
          </div>
          <div>
            <Typography.Text type="secondary">{t('settings.phase')}</Typography.Text>
            <Typography.Paragraph style={{ marginTop: 6, marginBottom: 0 }}>
              {t('settings.phaseBody')}
            </Typography.Paragraph>
          </div>
        </Space>
      </Modal>
    </header>
  );
}
