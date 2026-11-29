import { useEffect } from 'react';
import { Button, Tabs, Typography } from 'antd';
import { FolderOpenOutlined } from '@ant-design/icons';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { useRepoStore } from '@/stores/useRepoStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { useNavStore } from '@/stores/useNavStore';
import { useViewStore } from '@/stores/useViewStore';
import { useT } from '@/i18n';
import { ActionBar } from '@/components/layout/ActionBar';
import { CommitGraph } from '@/components/graph/CommitGraph';
import { WorkspaceView } from '@/components/workspace/WorkspaceView';
import { StashView } from '@/components/workspace/StashView';

function Welcome() {
  const t = useT();
  const openProject = useProjectStore((state) => state.openProject);
  const selectNav = useNavStore((state) => state.select);

  const pick = async () => {
    const picked = await openDialog({ directory: true, multiple: false });
    if (typeof picked !== 'string') return;
    const opened = await openProject(picked);
    if (!opened) return;
    const branch = useRepoStore.getState().currentBranch;
    if (branch) selectNav({ type: 'LOCAL_BRANCH', name: branch });
  };

  return (
    <div className="right-pane__welcome">
      <div className="welcome-mark">🌿</div>
      <Typography.Title level={3} style={{ marginBottom: 4 }}>
        {t('app.title')}
      </Typography.Title>
      <Typography.Paragraph type="secondary">{t('app.tagline')}</Typography.Paragraph>
      <Typography.Paragraph type="secondary">{t('app.welcomeHint')}</Typography.Paragraph>
      <Button type="primary" icon={<FolderOpenOutlined />} onClick={() => void pick()}>
        {t('app.openProject')}
      </Button>
    </div>
  );
}

export function RightPane() {
  const t = useT();
  const repo = useRepoStore((state) => state.repo);
  const worktreePath = useRepoStore((state) => state.currentWorktreePath);
  const selection = useNavStore((state) => state.selection);
  const mainView = useViewStore((state) => state.mainView);
  const setMainView = useViewStore((state) => state.setMainView);

  const isLocalBranch = selection?.type === 'LOCAL_BRANCH';
  const isStash = selection?.type === 'STASH';

  // 远程分支与标签展示各自引用的历史；本地分支走 worktree 的 HEAD。
  const graphRev =
    selection?.type === 'REMOTE_BRANCH'
      ? `refs/remotes/${selection.name}`
      : selection?.type === 'TAG'
        ? `refs/tags/${selection.name}`
        : undefined;

  useEffect(() => {
    if (!isLocalBranch && mainView !== 'COMMIT_GRAPH') setMainView('COMMIT_GRAPH');
  }, [isLocalBranch, mainView, setMainView]);

  if (!repo) {
    return (
      <main className="right-pane">
        <Welcome />
      </main>
    );
  }

  return (
    <main className="right-pane">
      <div className="right-pane__bar">
        <ActionBar />
        {isLocalBranch && (
          <Tabs
            className="right-pane__tabs right-pane__tabs--inline"
            activeKey={mainView}
            onChange={(key) => setMainView(key as typeof mainView)}
            items={[
              { key: 'FILE_LIST', label: t('workspace.title') },
              { key: 'COMMIT_GRAPH', label: t('graph.history') },
            ]}
          />
        )}
      </div>

      <div className="right-pane__content right-pane__content--flush">
        {isStash && selection.type === 'STASH' ? (
          <StashView index={selection.index} />
        ) : isLocalBranch && mainView === 'FILE_LIST' && worktreePath ? (
          <WorkspaceView branch={selection.name} />
        ) : worktreePath ? (
          <CommitGraph worktreePath={worktreePath} rev={graphRev} />
        ) : (
          <div className="placeholder-note">{t('app.loading')}</div>
        )}
      </div>
    </main>
  );
}
