import { useEffect, useState, type ReactNode } from 'react';
import {
  BranchesOutlined,
  CaretDownOutlined,
  CaretRightOutlined,
  CloudOutlined,
  FileTextOutlined,
  InboxOutlined,
  StarFilled,
  TagOutlined,
} from '@ant-design/icons';
import { useRepoStore } from '@/stores/useRepoStore';
import { isSameSelection, useNavStore, type NavSelection } from '@/stores/useNavStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';

function SidebarSection({
  icon,
  title,
  count,
  defaultOpen = true,
  children,
}: {
  icon: ReactNode;
  title: string;
  count?: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="sidebar__section">
      <div
        className="sidebar__section-header"
        role="button"
        tabIndex={0}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setOpen((value) => !value);
          }
        }}
      >
        {open ? <CaretDownOutlined style={{ fontSize: 9 }} /> : <CaretRightOutlined style={{ fontSize: 9 }} />}
        <span className="sidebar__item-icon">{icon}</span>
        <span className="sidebar__section-title">{title}</span>
        {typeof count === 'number' && <span className="sidebar__count">{count}</span>}
      </div>
      {open && <div className="sidebar__section-body">{children}</div>}
    </div>
  );
}

function SidebarItem({
  icon,
  label,
  meta,
  active,
  title,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  meta?: ReactNode;
  active: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <div
      className={`sidebar__item${active ? ' is-active' : ''}`}
      role="button"
      tabIndex={0}
      title={title ?? label}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick();
        }
      }}
    >
      <span className="sidebar__item-icon">{icon}</span>
      <span className="sidebar__item-label">{label}</span>
      {meta && <span className="sidebar__item-meta">{meta}</span>}
    </div>
  );
}

export function Sidebar() {
  const repo = useRepoStore((state) => state.repo);
  const branches = useRepoStore((state) => state.branches);
  const currentBranch = useRepoStore((state) => state.currentBranch);
  const selection = useNavStore((state) => state.selection);
  const select = useNavStore((state) => state.select);

  const worktreePath = useRepoStore((state) => state.currentWorktreePath);
  const files = useWorkspaceStore((state) => state.files);
  const stashes = useWorkspaceStore((state) => state.stashes);
  const loadWorkspace = useWorkspaceStore((state) => state.load);

  useEffect(() => {
    void loadWorkspace();
  }, [worktreePath, loadWorkspace]);

  const isActive = (candidate: NavSelection) => isSameSelection(selection, candidate);

  if (!repo) {
    return (
      <aside className="sidebar">
        <div className="sidebar__empty">
          尚未打开仓库。
          <br />
          通过顶部「打开仓库」选择一个本地 Git 仓库开始。
        </div>
      </aside>
    );
  }

  return (
    <aside className="sidebar">
      <SidebarSection icon={<FileTextOutlined />} title="工作区状态">
        <SidebarItem
          icon={<FileTextOutlined />}
          label="未提交的更改"
          meta={files.length === 0 ? '干净' : `${files.length} 项`}
          active={isActive({ type: 'WORKSPACE' })}
          onClick={() => select({ type: 'WORKSPACE' })}
        />
      </SidebarSection>

      <SidebarSection icon={<BranchesOutlined />} title="本地分支" count={branches.local.length}>
        {branches.local.length === 0 && <div className="sidebar__empty">暂无本地分支</div>}
        {branches.local.map((branch) => {
          const isCurrent = branch.name === currentBranch;
          return (
            <SidebarItem
              key={branch.fullName}
              icon={isCurrent ? <StarFilled style={{ color: '#C29A5A' }} /> : <BranchesOutlined />}
              label={branch.name}
              meta={isCurrent ? '当前' : branch.target}
              active={isActive({ type: 'LOCAL_BRANCH', name: branch.name })}
              onClick={() => select({ type: 'LOCAL_BRANCH', name: branch.name })}
            />
          );
        })}
      </SidebarSection>

      <SidebarSection icon={<CloudOutlined />} title="远程分支" count={branches.remote.length}>
        {branches.remote.length === 0 && <div className="sidebar__empty">暂无远程分支</div>}
        {branches.remote.map((branch) => (
          <SidebarItem
            key={branch.fullName}
            icon={<CloudOutlined />}
            label={branch.name}
            meta={branch.target}
            active={isActive({ type: 'REMOTE_BRANCH', name: branch.name })}
            onClick={() => select({ type: 'REMOTE_BRANCH', name: branch.name })}
          />
        ))}
      </SidebarSection>

      <SidebarSection icon={<TagOutlined />} title="标签" count={branches.tags.length} defaultOpen={false}>
        {branches.tags.length === 0 && <div className="sidebar__empty">暂无标签</div>}
        {branches.tags.map((tag) => (
          <SidebarItem
            key={tag}
            icon={<TagOutlined />}
            label={tag}
            active={isActive({ type: 'TAG', name: tag })}
            onClick={() => select({ type: 'TAG', name: tag })}
          />
        ))}
      </SidebarSection>

      <SidebarSection icon={<InboxOutlined />} title="贮藏" count={stashes.length} defaultOpen={false}>
        {stashes.length === 0 && <div className="sidebar__empty">暂无贮藏</div>}
        {stashes.map((stash) => (
          <SidebarItem
            key={stash.index}
            icon={<InboxOutlined />}
            label={stash.message}
            meta={`stash@{${stash.index}}`}
            active={isActive({ type: 'STASH', index: stash.index })}
            onClick={() => select({ type: 'STASH', index: stash.index })}
          />
        ))}
      </SidebarSection>
    </aside>
  );
}
