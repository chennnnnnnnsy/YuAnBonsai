import { useEffect, useMemo, useState } from 'react';
import { App, Button, Tooltip, Typography } from 'antd';
import type { ReactNode } from 'react';
import {
  BranchesOutlined,
  CloudOutlined,
  DownOutlined,
  InboxOutlined,
  PlusOutlined,
  RightOutlined,
  StarFilled,
  TagOutlined,
} from '@ant-design/icons';
import { useRepoStore } from '@/stores/useRepoStore';
import { useViewStore } from '@/stores/useViewStore';
import { useNavStore, isSameSelection, type NavSelection } from '@/stores/useNavStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useT } from '@/i18n';
import { shortHash } from '@/lib/path';
import { NewBranchModal, NewTagModal } from '@/components/branch/BranchModals';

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

export function Sidebar() {
  const t = useT();
  const { message } = App.useApp();
  const branches = useRepoStore((state) => state.branches);
  const currentBranch = useRepoStore((state) => state.currentBranch);
  const currentWorktreePath = useRepoStore((state) => state.currentWorktreePath);
  const worktrees = useRepoStore((state) => state.worktrees);
  const selectBranch = useRepoStore((state) => state.selectBranch);
  const selection = useNavStore((state) => state.selection);
  const select = useNavStore((state) => state.select);
  const stashes = useWorkspaceStore((state) => state.stashes);
  const loadWorkspace = useWorkspaceStore((state) => state.load);

  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [tagModalOpen, setTagModalOpen] = useState(false);

  useEffect(() => {
    if (currentWorktreePath) void loadWorkspace();
  }, [currentWorktreePath, loadWorkspace]);

  const startPoint = useMemo(() => {
    if (selection?.type === 'LOCAL_BRANCH') return selection.name;
    if (selection?.type === 'TAG') return selection.name;
    return currentBranch ?? undefined;
  }, [selection, currentBranch]);

  const isSelected = (candidate: NavSelection) => isSameSelection(selection, candidate);

  const handleLocalBranch = async (name: string) => {
    const active = worktrees.find((item) => item.path === currentWorktreePath);
    const bound = worktrees.some((item) => item.branch === name);
    if (!bound && active && !active.isMain) {
      message.warning(t('worktree.cannotSwitch'));
      return;
    }
    if (name !== currentBranch) await selectBranch(name);
    select({ type: 'LOCAL_BRANCH', name });
    useViewStore.getState().setMainView('FILE_LIST');
  };

  if (!currentWorktreePath) {
    return (
      <aside className="sidebar">
        <Typography.Paragraph type="secondary" className="sidebar__empty">
          {t('app.welcomeHint')}
        </Typography.Paragraph>
      </aside>
    );
  }

  return (
    <aside className="sidebar">
      <Section
        icon={<BranchesOutlined />}
        title={t('sidebar.localBranches')}
        action={
          <Tooltip title={t('sidebar.newBranch')}>
            <Button
              type="text"
              size="small"
              icon={<PlusOutlined />}
              onClick={() => setBranchModalOpen(true)}
            />
          </Tooltip>
        }
      >
        {branches.local.length === 0 && (
          <span className="sidebar-empty">{t('sidebar.emptyLocal')}</span>
        )}
        {branches.local.map((branch) => (
          <Item
            key={branch.fullName}
            icon={branch.isHead ? <StarFilled className="sidebar-item__star" /> : <BranchesOutlined />}
            label={branch.name}
            meta={branch.isHead ? t('sidebar.head') : shortHash(branch.target)}
            selected={isSelected({ type: 'LOCAL_BRANCH', name: branch.name })}
            onSelect={() => void handleLocalBranch(branch.name)}
          />
        ))}
      </Section>

      <Section icon={<CloudOutlined />} title={t('sidebar.remoteBranches')}>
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
      </Section>

      <Section
        icon={<TagOutlined />}
        title={t('sidebar.tags')}
        action={
          <Tooltip title={t('sidebar.newTag')}>
            <Button
              type="text"
              size="small"
              icon={<PlusOutlined />}
              onClick={() => setTagModalOpen(true)}
            />
          </Tooltip>
        }
      >
        {branches.tags.length === 0 && (
          <span className="sidebar-empty">{t('sidebar.emptyTags')}</span>
        )}
        {branches.tags.map((tag) => (
          <Item
            key={tag}
            icon={<TagOutlined />}
            label={tag}
            selected={isSelected({ type: 'TAG', name: tag })}
            onSelect={() => select({ type: 'TAG', name: tag })}
          />
        ))}
      </Section>

      <Section icon={<InboxOutlined />} title={t('sidebar.stashes')}>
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
      </Section>

      <NewBranchModal
        open={branchModalOpen}
        startPoint={startPoint}
        onClose={() => setBranchModalOpen(false)}
      />
      <NewTagModal
        open={tagModalOpen}
        target={startPoint}
        onClose={() => setTagModalOpen(false)}
      />
    </aside>
  );
}
