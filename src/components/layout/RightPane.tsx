import { useEffect } from 'react';
import { Button, Tabs } from 'antd';
import { FolderOpenOutlined } from '@ant-design/icons';
import { useRepoStore } from '@/stores/useRepoStore';
import { useViewStore, type MainView } from '@/stores/useViewStore';
import { useNavStore } from '@/stores/useNavStore';
import { useOpenRepo } from '@/hooks/useOpenRepo';
import { CommitGraph } from '@/components/graph/CommitGraph';
import { WorkspaceView } from '@/components/workspace/WorkspaceView';
import { StashView } from '@/components/workspace/StashView';
import { ActionBar } from './ActionBar';
import { OperationBanner } from '@/components/merge/OperationBanner';
import { useOperationStore } from '@/stores/useOperationStore';

export function RightPane() {
  const repo = useRepoStore((state) => state.repo);
  const worktreePath = useRepoStore((state) => state.currentWorktreePath);
  const mainView = useViewStore((state) => state.mainView);
  const setMainView = useViewStore((state) => state.setMainView);
  const selectCommit = useViewStore((state) => state.selectCommit);
  const selection = useNavStore((state) => state.selection);
  const openRepoAction = useOpenRepo();
  const loadOperation = useOperationStore((state) => state.load);

  // 切换 worktree 后旧的提交选中项已无意义，这里统一清空一次。
  useEffect(() => {
    selectCommit(null);
  }, [worktreePath, selectCommit]);

  // 切换 worktree 后重新读取合并 / 变基状态（进行中的操作属于具体工作区）
  useEffect(() => {
    void loadOperation();
  }, [worktreePath, loadOperation]);

  if (!repo) {
    return (
      <main className="right-pane">
        <div className="right-pane__welcome">
          <div className="right-pane__welcome-mark" aria-hidden>
            🌿
          </div>
          <h1>BonsaiYuAn</h1>
          <p>跨平台 Git 桌面客户端 · 彩色提交曲线 · 多工作区（Worktree）并行开发</p>
          <Button type="primary" icon={<FolderOpenOutlined />} onClick={() => void openRepoAction()}>
            打开仓库
          </Button>
          <div className="right-pane__welcome-hint">
            Phase 5 已完成：合并 / 变基、行级三栏冲突解决、暂存提交与工作区 Diff
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="right-pane">
      <ActionBar />
      <OperationBanner />
      <section className="right-pane__view">
        <div className="right-pane__tabs">
          <Tabs
            activeKey={mainView}
            onChange={(key) => setMainView(key as MainView)}
            items={[
              { key: 'COMMIT_GRAPH', label: '提交历史' },
              { key: 'FILE_LIST', label: '文件状态' },
            ]}
          />
        </div>

        {mainView === 'COMMIT_GRAPH' && worktreePath ? (
          <div className="right-pane__content right-pane__content--flush">
            <CommitGraph worktreePath={worktreePath} />
          </div>
        ) : selection.type === 'STASH' ? (
          <div className="right-pane__content right-pane__content--flush">
            <StashView index={selection.index} />
          </div>
        ) : selection.type === 'WORKSPACE' ? (
          <div className="right-pane__content right-pane__content--flush">
            <WorkspaceView />
          </div>
        ) : (
          <div className="right-pane__content">
            <div className="placeholder-note">
              <FolderOpenOutlined style={{ fontSize: 28, opacity: 0.35 }} />
              <div className="placeholder-note__title" style={{ marginTop: 12 }}>
                分支与标签的历史视图尚未接入
              </div>
              <div className="placeholder-note__hint">
                切换到「提交历史」可以查看完整曲线；按分支筛选会在后续阶段接入。
              </div>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
