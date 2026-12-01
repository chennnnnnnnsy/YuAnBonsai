import { useEffect, useMemo, useState } from 'react';
import { App, Button, Popover, Tooltip, Typography } from 'antd';
import type { ReactNode } from 'react';
import {
  BranchesOutlined,
  CloudOutlined,
  DownOutlined,
  FolderOpenOutlined,
  InboxOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlusOutlined,
  SettingOutlined,
  RightOutlined,
  StarFilled,
  TagOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';

import { useRepoStore } from '@/stores/useRepoStore';
import { useViewStore } from '@/stores/useViewStore';
import { useNavStore, isSameSelection, type NavSelection } from '@/stores/useNavStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useT } from '@/i18n';
import { basename, shortHash } from '@/lib/path';
import { sortWorktrees } from '@/lib/worktree';
import { NewBranchModal, NewTagModal } from '@/components/branch/BranchModals';
import { BranchManagerModal } from '@/components/branch/BranchManagerModal';
import { WorktreeManagerModal } from '@/components/worktree/WorktreeManagerModal';
import { StashManagerModal } from '@/components/workspace/StashManagerModal';
import { CreateWorktreeModal } from '@/components/worktree/CreateWorktreeModal';
import { SettingsModal } from '@/components/layout/SettingsModal';
import type { WorktreeInfo } from '@/api/types';

const COLLAPSE_KEY = 'yuanbonsai:sidebar-collapsed';

interface SectionProps {
  icon: ReactNode;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}

function Section({ icon, title, action, children }: SectionProps) {
  const [open, setOpen] = useState(true);
  return (
    <section className="sidebar-section">
      <div className="sidebar-section__header">
        <button
          type="button"
          className="sidebar-section__toggle"
          onClick={() => setOpen((value) => !value)}
        >
          <span className="sidebar-section__caret">
            {open ? <DownOutlined /> : <RightOutlined />}
          </span>
          <span className="sidebar-section__icon">{icon}</span>
          <span className="sidebar-section__title">{title}</span>
        </button>
        {action && <span className="sidebar-section__action">{action}</span>}
      </div>
      {open && <div className="sidebar-list">{children}</div>}
    </section>
  );
}

interface ItemProps {
  icon: ReactNode;
  label: string;
  meta?: string;
  title?: string;
  selected: boolean;
  onSelect(): void;
}

function Item({ icon, label, meta, title, selected, onSelect }: ItemProps) {
  return (
    <button
      type="button"
      className={`sidebar-item${selected ? ' sidebar-item--selected' : ''}`}
      onClick={onSelect}
      title={title ?? label}
    >
      <span className="sidebar-item__icon">{icon}</span>
      <span className="sidebar-item__label">{label}</span>
      {meta && <span className="sidebar-item__meta">{meta}</span>}
    </button>
  );
}

interface FlyoutProps {
  icon: ReactNode;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}

/** 折叠态：悬停图标向右弹出该分组内容。 */
function Flyout({ icon, title, action, children }: FlyoutProps) {
  const content = (
    <div className="sidebar-flyout">
      <div className="sidebar-flyout__head">
        <span className="sidebar-flyout__title">{title}</span>
        {action}
      </div>
      <div className="sidebar-flyout__body">{children}</div>
    </div>
  );
  return (
    <Popover content={content} placement="rightTop" trigger="hover" arrow={false}>
      <button type="button" className="sidebar-rail__icon" title={title}>
        {icon}
      </button>
    </Popover>
  );
}

export function Sidebar() {
  const t = useT();
  const { message } = App.useApp();
  const branches = useRepoStore((state) => state.branches);
  const currentBranch = useRepoStore((state) => state.currentBranch);
  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);
  const worktrees = useRepoStore((state) => state.worktrees);
  const selectWorktree = useRepoStore((state) => state.selectWorktree);
  const selectBranch = useRepoStore((state) => state.selectBranch);
  const selection = useNavStore((state) => state.selection);
  const select = useNavStore((state) => state.select);
  const reset = useNavStore((state) => state.reset);
  const stashes = useWorkspaceStore((state) => state.stashes);
  const loadWorkspace = useWorkspaceStore((state) => state.load);

  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === '1');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [stashManagerOpen, setStashManagerOpen] = useState(false);
  const [branchManagerOpen, setBranchManagerOpen] = useState(false);
  const [worktreeManagerOpen, setWorktreeManagerOpen] = useState(false);

  useEffect(() => {
    if (currentWorktreePath) void loadWorkspace();
  }, [currentWorktreePath, loadWorkspace]);

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      const next = !value;
      localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      return next;
    });
  };

  const startPoint = useMemo(() => {
    if (selection?.type === 'TAG') return selection.name;
    return currentBranch ?? undefined;
  }, [selection, currentBranch]);

  const sortedWorktrees = useMemo(() => sortWorktrees(worktrees), [worktrees]);

  const isSelected = (candidate: NavSelection) => isSameSelection(selection, candidate);

  const openWorktree = async (worktree: WorktreeInfo) => {
    if (worktree.path !== currentWorktreePath) {
      await selectWorktree(worktree.path);
    }
    if (worktree.branch && !worktree.isDetached) {
      select({ type: 'LOCAL_BRANCH', name: worktree.branch });
      useViewStore.getState().setMainView('FILE_LIST');
    } else {
      reset();
      useViewStore.getState().setMainView('COMMIT_GRAPH');
    }
  };

  const openLocalBranch = async (name: string) => {
    const result = await selectBranch(name);
    if (result && result !== true) {
      message.error(`${result.message}${result.detail ? ` — ${result.detail}` : ''}`);
      return;
    }
    select({ type: 'LOCAL_BRANCH', name });
    useViewStore.getState().setMainView('FILE_LIST');
  };

  const worktreeItems = (
    <>
      {sortedWorktrees.length === 0 && (
        <span className="sidebar-empty">{t('sidebar.emptyWorktrees')}</span>
      )}
      {sortedWorktrees.map((worktree) => (
        <Item
          key={worktree.path}
          icon={
            worktree.isMain ? (
              <StarFilled className="sidebar-item__star" />
            ) : (
              <FolderOpenOutlined />
            )
          }
          label={worktree.isMain ? 'main' : basename(worktree.path)}
          meta={worktree.branch ?? (worktree.isDetached ? t('worktree.detached') : '—')}
          title={`${basename(worktree.path)} · ${worktree.branch ?? t('worktree.detached')}\n${worktree.path}`}
          selected={
            worktree.path === currentWorktreePath &&
            (worktree.branch
              ? isSelected({ type: 'LOCAL_BRANCH', name: worktree.branch })
              : selection === null)
          }
          onSelect={() => void openWorktree(worktree)}
        />
      ))}
    </>
  );

  const localBranchItems = (
    <>
      {branches.local.length === 0 && (
        <span className="sidebar-empty">{t('sidebar.emptyLocal')}</span>
      )}
      {branches.local.map((branch) => (
        <Item
          key={branch.name}
          icon={
            branch.name === currentBranch ? (
              <StarFilled className="sidebar-item__star" />
            ) : (
              <BranchesOutlined />
            )
          }
          label={branch.name}
          meta={shortHash(branch.target)}
          selected={isSelected({ type: 'LOCAL_BRANCH', name: branch.name })}
          onSelect={() => void openLocalBranch(branch.name)}
        />
      ))}
    </>
  );

  const remoteBranchItems = (
    <>
      {branches.remote.length === 0 && (
        <span className="sidebar-empty">{t('sidebar.emptyRemote')}</span>
      )}
      {branches.remote.map((branch) => (
        <Item
          key={branch.fullName}
          icon={<CloudOutlined />}
          label={branch.name}
          meta={shortHash(branch.target)}
          selected={isSelected({ type: 'REMOTE_BRANCH', name: branch.name })}
          onSelect={() => select({ type: 'REMOTE_BRANCH', name: branch.name })}
        />
      ))}
    </>
  );

  const branchItems = (
    <div className="sidebar-branch-groups">
      <div className="sidebar-subhead">
        <span>{t('sidebar.localBranches')}</span>
        <Button
          type="text"
          size="small"
          icon={<PlusOutlined />}
          title={t('branch.newTitleShort')}
          onClick={() => setBranchModalOpen(true)}
        />
      </div>
      {localBranchItems}
      <div className="sidebar-subhead">
        <span>{t('sidebar.remoteBranches')}</span>
      </div>
      {remoteBranchItems}
    </div>
  );

  const tagItems = (
    <>
      {branches.tags.length === 0 && <span className="sidebar-empty">{t('sidebar.emptyTags')}</span>}
      {branches.tags.map((tag) => (
        <Item
          key={tag}
          icon={<TagOutlined />}
          label={tag}
          selected={isSelected({ type: 'TAG', name: tag })}
          onSelect={() => select({ type: 'TAG', name: tag })}
        />
      ))}
    </>
  );

  const stashItems = (
    <>
      {stashes.length === 0 && <span className="sidebar-empty">{t('sidebar.emptyStashes')}</span>}
      {stashes.map((stash) => (
        <Item
          key={`${stash.index}-${stash.hash}`}
          icon={<InboxOutlined />}
          label={stash.message}
          meta={`#${stash.index}`}
          selected={isSelected({ type: 'STASH', index: stash.index })}
          onSelect={() => select({ type: 'STASH', index: stash.index })}
        />
      ))}
    </>
  );

  const newWorktreeButton = (
    <Tooltip title={t('sidebar.newWorktree')}>
      <Button
        type="text"
        size="small"
        icon={<PlusOutlined />}
        onClick={() => setCreateOpen(true)}
      />
    </Tooltip>
  );

  const manageWorktreesButton = (
    <Tooltip title={t('sidebar.manageWorktrees')}>
      <Button
        type="text"
        size="small"
        icon={<FolderOpenOutlined />}
        onClick={() => setWorktreeManagerOpen(true)}
      />
    </Tooltip>
  );

  const manageBranchesButton = (
    <Tooltip title={t('sidebar.manageBranches')}>
      <Button
        type="text"
        size="small"
        icon={<UnorderedListOutlined />}
        onClick={() => setBranchManagerOpen(true)}
      />
    </Tooltip>
  );

  const manageStashesButton = (
    <Tooltip title={t('sidebar.manageStashes')}>
      <Button
        type="text"
        size="small"
        icon={<UnorderedListOutlined />}
        onClick={() => setStashManagerOpen(true)}
      />
    </Tooltip>
  );

  const newTagButton = (
    <Tooltip title={t('sidebar.newTag')}>
      <Button
        type="text"
        size="small"
        icon={<PlusOutlined />}
        onClick={() => setTagModalOpen(true)}
      />
    </Tooltip>
  );

  if (!currentWorktreePath) {
    return (
      <aside className="sidebar">
        <Typography.Paragraph type="secondary" className="sidebar__empty">
          {t('app.welcomeHint')}
        </Typography.Paragraph>
        <CreateWorktreeModal open={createOpen} onClose={() => setCreateOpen(false)} />
        <NewBranchModal open={branchModalOpen} onClose={() => setBranchModalOpen(false)} />
        <NewTagModal open={tagModalOpen} onClose={() => setTagModalOpen(false)} />
      </aside>
    );
  }

  if (collapsed) {
    return (
      <aside className="sidebar sidebar--collapsed">
        <Flyout icon={<FolderOpenOutlined />} title={t('sidebar.worktrees')} action={newWorktreeButton}>
          {worktreeItems}
        </Flyout>
        <Flyout icon={<BranchesOutlined />} title={t('sidebar.branches')} action={manageBranchesButton}>
          {branchItems}
        </Flyout>
        <Flyout icon={<TagOutlined />} title={t('sidebar.tags')} action={newTagButton}>
          {tagItems}
        </Flyout>
        <Flyout icon={<InboxOutlined />} title={t('sidebar.stashes')} action={manageStashesButton}>
          {stashItems}
        </Flyout>

        <div className="sidebar__foot">
          <Tooltip title={t('settings.title')} placement="right">
            <button type="button" className="sidebar-rail__icon" onClick={() => setSettingsOpen(true)}>
              <SettingOutlined />
            </button>
          </Tooltip>
          <Tooltip title={t('sidebar.expand')} placement="right">
            <button type="button" className="sidebar-rail__icon" onClick={toggleCollapsed}>
              <MenuUnfoldOutlined />
            </button>
          </Tooltip>
        </div>

        <CreateWorktreeModal open={createOpen} onClose={() => setCreateOpen(false)} />
        <NewBranchModal open={branchModalOpen} startPoint={startPoint} onClose={() => setBranchModalOpen(false)} />
        <NewTagModal open={tagModalOpen} target={startPoint} onClose={() => setTagModalOpen(false)} />
        <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        <StashManagerModal open={stashManagerOpen} onClose={() => setStashManagerOpen(false)} />
        <BranchManagerModal open={branchManagerOpen} onClose={() => setBranchManagerOpen(false)} />
        <WorktreeManagerModal open={worktreeManagerOpen} onClose={() => setWorktreeManagerOpen(false)} />
      </aside>
    );
  }

  return (
    <aside className="sidebar">
      <div className="sidebar__scroll">
        <Section
          icon={<FolderOpenOutlined />}
          title={t('sidebar.worktrees')}
          action={
            <>
              {manageWorktreesButton}
              {newWorktreeButton}
            </>
          }
        >
          {worktreeItems}
        </Section>

        <Section icon={<BranchesOutlined />} title={t('sidebar.branches')} action={manageBranchesButton}>
          {branchItems}
        </Section>

        <Section icon={<TagOutlined />} title={t('sidebar.tags')} action={newTagButton}>
          {tagItems}
        </Section>

        <Section icon={<InboxOutlined />} title={t('sidebar.stashes')} action={manageStashesButton}>
          {stashItems}
        </Section>
      </div>

      <div className="sidebar__foot">
        <Tooltip title={t('settings.title')}>
          <Button
            type="text"
            size="small"
            icon={<SettingOutlined />}
            onClick={() => setSettingsOpen(true)}
          >
            {t('settings.title')}
          </Button>
        </Tooltip>
        <Tooltip title={t('sidebar.collapse')}>
          <Button type="text" size="small" icon={<MenuFoldOutlined />} onClick={toggleCollapsed} />
        </Tooltip>
      </div>

      <CreateWorktreeModal open={createOpen} onClose={() => setCreateOpen(false)} />
      <NewBranchModal open={branchModalOpen} startPoint={startPoint} onClose={() => setBranchModalOpen(false)} />
      <NewTagModal open={tagModalOpen} target={startPoint} onClose={() => setTagModalOpen(false)} />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <StashManagerModal open={stashManagerOpen} onClose={() => setStashManagerOpen(false)} />
      <BranchManagerModal open={branchManagerOpen} onClose={() => setBranchManagerOpen(false)} />
      <WorktreeManagerModal open={worktreeManagerOpen} onClose={() => setWorktreeManagerOpen(false)} />
    </aside>
  );
}
