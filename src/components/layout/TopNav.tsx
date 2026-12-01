import { useEffect, useMemo, useState } from 'react';
import { App, Button, Dropdown, Tag, Tooltip } from 'antd';
import type { MenuProps } from 'antd';
import type { PullStrategy } from '@/api/types';
import {
  CloudDownloadOutlined,
  CloudUploadOutlined,
  DeleteOutlined,
  DownloadOutlined,
  DownOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { open as openDialog } from '@tauri-apps/plugin-dialog';

import { useProjectStore } from '@/stores/useProjectStore';
import { useRepoStore } from '@/stores/useRepoStore';
import { useNavStore } from '@/stores/useNavStore';
import { useViewStore } from '@/stores/useViewStore';
import { useOperationStore } from '@/stores/useOperationStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { settingsApi, workspaceApi } from '@/api/git';
import { errorText, normalizeError } from '@/api/errors';
import { useT } from '@/i18n';
import { basename } from '@/lib/path';
import type { ProjectEntry } from '@/api/types';
import {
  CloneProjectModal,
  NewProjectModal,
  RemoveProjectModal,
} from '@/components/project/ProjectModals';
import { DetachedSyncModal } from '@/components/layout/DetachedSyncModal';

export function TopNav() {
  const t = useT();
  const { message } = App.useApp();
  const projects = useProjectStore((state) => state.projects);
  const currentProjectPath = useProjectStore((state) => state.currentProjectPath);
  const openProject = useProjectStore((state) => state.openProject);

  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);
  const isDetached = useRepoStore((state) => state.isDetached);
  const refreshHead = useRepoStore((state) => state.refreshHead);
  const refreshBranches = useRepoStore((state) => state.refreshBranches);
  const refreshWorktrees = useRepoStore((state) => state.refreshWorktrees);
  const selectNav = useNavStore((state) => state.select);

  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<ProjectEntry | null>(null);
  const [detachedMode, setDetachedMode] = useState<'pull' | 'push' | null>(null);
  const [netBusy, setNetBusy] = useState<'fetch' | 'pull' | 'push' | null>(null);
  const [pullStrategy, setPullStrategy] = useState<PullStrategy>('merge');


  const currentProject = useMemo(
    () => projects.find((project) => project.path === currentProjectPath) ?? null,
    [projects, currentProjectPath],
  );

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
        const picked = await openDialog({
          directory: true,
          multiple: false,
          title: t('nav.importProject'),
        });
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

  // 设置里切换拉取方式后即时生效（不需要重启）。
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void settingsApi
        .getSettings()
        .then((settings) => {
          if (!cancelled) setPullStrategy(settings.pullStrategy);
        })
        .catch(() => undefined);
    };
    load();
    window.addEventListener('bonsai:settings-changed', load);
    return () => {
      cancelled = true;
      window.removeEventListener('bonsai:settings-changed', load);
    };
  }, []);

  const runNetwork = async (kind: 'fetch' | 'pull' | 'push') => {
    if (!currentWorktreePath) return;
    if (isDetached && kind !== 'fetch') {
      setDetachedMode(kind);
      return;
    }
    setNetBusy(kind);
    try {
      let conflict = false;
      if (kind === 'pull') {
        const outcome = await workspaceApi.pull(currentWorktreePath, pullStrategy);
        conflict = outcome.status === 'conflict';
        if (conflict) message.warning(t('pull.conflict'));
        else message.success(t(`pull.${outcome.status}`, { ahead: outcome.ahead, behind: outcome.behind }));
      } else {
        await workspaceApi[kind](currentWorktreePath);
        message.success(t(`nav.${kind}`));
      }
      await refreshHead();
      await refreshBranches();
      await refreshWorktrees();
      await useWorkspaceStore.getState().refresh();
      if (kind === 'pull') {
        await useOperationStore.getState().load();
        if (conflict) {
          const branch = useRepoStore.getState().currentBranch;
          if (branch) useNavStore.getState().select({ type: 'LOCAL_BRANCH', name: branch });
          useViewStore.getState().setMainView('FILE_LIST');
        }
      }
    } catch (error) {
      message.error(errorText(normalizeError(error), t));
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
            <span className="top-nav__context-name">{currentProject?.name ?? t('nav.projects')}</span>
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
            disabled={!currentWorktreePath || (netBusy !== null && netBusy !== 'fetch')}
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
            disabled={!currentWorktreePath || (netBusy !== null && netBusy !== 'pull')}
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
            disabled={!currentWorktreePath || (netBusy !== null && netBusy !== 'push')}
            onClick={() => void runNetwork('push')}
          >
            {t('nav.push')}
          </Button>
        </Tooltip>

      </div>

      <NewProjectModal open={newProjectOpen} onClose={() => setNewProjectOpen(false)} />
      <CloneProjectModal open={cloneOpen} onClose={() => setCloneOpen(false)} />
      <RemoveProjectModal project={removeTarget} onClose={() => setRemoveTarget(null)} />
      <DetachedSyncModal mode={detachedMode} onClose={() => setDetachedMode(null)} />

    </header>
  );
}
