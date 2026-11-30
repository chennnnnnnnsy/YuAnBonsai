import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Button, Empty, Spin, Tooltip } from 'antd';
import { VerticalAlignTopOutlined } from '@ant-design/icons';
import { LOAD_MORE_THRESHOLD, useCommitGraph } from '@/hooks/useCommitGraph';
import { useViewStore } from '@/stores/useViewStore';
import { useT } from '@/i18n';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useLayoutStore } from '@/stores/useLayoutStore';
import { graphGeometry } from '@/themes/sereneTheme';
import { CommitRow } from './CommitRow';
import { CommitDetail } from './CommitDetail';

const { rowHeight, laneWidth } = graphGeometry;
/** 车道列的最小宽度，避免只有一条线时文字贴着左边缘跳来跳去。 */
const MIN_LANES = 4;

/**
 * 提交历史主视图（技术方案 4.1 + 5.2）。
 *
 * 性能红线：这里只有 @tanstack/react-virtual 渲染的可见行，每行一个单行 SVG；
 * 不使用 Table，也不做任何全量 DOM 循环。
 */
export function CommitGraph({ worktreePath, rev }: { worktreePath: string; rev?: string }) {
  const t = useT();
  const revision = useWorkspaceStore((state) => state.revision);
  const { commits, loading, hasMore, error, loadMore } = useCommitGraph(worktreePath, revision, rev);
  const selectedCommit = useViewStore((state) => state.selectedCommit);
  const selectCommit = useViewStore((state) => state.selectCommit);
  const scrollRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const detailRatio = useLayoutStore((state) => state.detailRatio);
  const setDetailRatio = useLayoutStore((state) => state.setDetailRatio);
  const persistDetail = useLayoutStore((state) => state.persistDetail);
  const resizing = useRef(false);
  const [showBackTop, setShowBackTop] = useState(false);

  const stopResize = useCallback(() => {
    if (!resizing.current) return;
    resizing.current = false;
    document.body.classList.remove('detail-resizing');
    void persistDetail();
  }, [persistDetail]);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (!resizing.current) return;
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.height <= 0) return;
      setDetailRatio((rect.bottom - event.clientY) / rect.height);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stopResize);
    window.addEventListener('pointercancel', stopResize);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stopResize);
      window.removeEventListener('pointercancel', stopResize);
    };
  }, [setDetailRatio, stopResize]);

  const virtualizer = useVirtualizer({
    count: commits.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const lastIndex = virtualItems.length > 0 ? virtualItems[virtualItems.length - 1].index : -1;

  // 滚动到距末尾 12 行时预取下一页。
  useEffect(() => {
    if (lastIndex >= 0 && lastIndex >= commits.length - LOAD_MORE_THRESHOLD) {
      loadMore();
    }
  }, [lastIndex, commits.length, loadMore]);

  // 切换 worktree 后回到列表顶部，不沿用上一个仓库的滚动位置。
  useEffect(() => {
    virtualizer.scrollToOffset(0);
    scrollRef.current?.scrollTo({ top: 0 });
    setShowBackTop(false);
  }, [worktreePath, virtualizer]);

  const handleScroll = useCallback(() => {
    setShowBackTop((scrollRef.current?.scrollTop ?? 0) > 500);
  }, []);

  const scrollToTop = useCallback(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // 车道的总列数取已加载提交的最大值；翻页导致变宽时文字整体右移，但列本身稳定。
  const graphWidth = useMemo(() => {
    let max = 0;
    for (const commit of commits) {
      max = Math.max(max, commit.laneIndex);
      for (const line of commit.lines) {
        max = Math.max(max, line.fromLane, line.toLane);
      }
    }
    return Math.max(MIN_LANES, max + 1) * laneWidth;
  }, [commits]);

  if (error) {
    return (
      <div className="commit-graph commit-graph--status">
        <div className="commit-graph__error">
          <div className="commit-graph__error-title">{t('graph.loadFailed')}</div>
          <div className="commit-graph__error-detail">{error}</div>
        </div>
      </div>
    );
  }

  if (loading && commits.length === 0) {
    return (
      <div className="commit-graph commit-graph--status">
        <Spin size="small" />
        <span className="commit-graph__status-text">{t('graph.loadingHistory')}</span>
      </div>
    );
  }

  if (!loading && commits.length === 0) {
    return (
      <div className="commit-graph commit-graph--status">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t('graph.empty')}
        />
      </div>
    );
  }

  const selected = selectedCommit
    ? (commits.find((commit) => commit.hash === selectedCommit) ?? null)
    : null;

  return (
    <div className="commit-graph" ref={containerRef}>
      <div className="commit-graph__list" ref={scrollRef} onScroll={handleScroll}>
        <div className="commit-graph__canvas" style={{ height: virtualizer.getTotalSize() }}>
          {virtualItems.map((item) => {
            const commit = commits[item.index];
            if (!commit) return null;
            return (
              <div
                key={commit.hash}
                className="commit-graph__slot"
                style={{ transform: `translateY(${item.start}px)`, height: rowHeight }}
              >
                <CommitRow
                  commit={commit}
                  graphWidth={graphWidth}
                  isFirst={item.index === 0}
                  selected={commit.hash === selectedCommit}
                  onSelect={selectCommit}
                />
              </div>
            );
          })}
        </div>

        <div className="commit-graph__footer">
          {loading ? (
            <>
              <Spin size="small" /> <span>{t('graph.loadingMore')}</span>
            </>
          ) : hasMore ? (
            <span>{t('graph.loadedPart', { count: commits.length })}</span>
          ) : (
            <span>{t('graph.loadedAll', { count: commits.length })}</span>
          )}
        </div>
      </div>

      {showBackTop && (
        <Tooltip title={t('graph.backToTop')}>
          <Button
            className="graph-back-top"
            shape="circle"
            icon={<VerticalAlignTopOutlined />}
            style={{ bottom: selected ? `calc(${(detailRatio * 100).toFixed(2)}% + 12px)` : 16 }}
            onClick={scrollToTop}
          />
        </Tooltip>
      )}

      {selected && (
        <div
          className="commit-detail-overlay"
          style={{ height: `${(detailRatio * 100).toFixed(2)}%` }}
        >
          <div
            className="commit-detail-overlay__resizer"
            role="separator"
            aria-orientation="horizontal"
            onPointerDown={(event) => {
              event.preventDefault();
              resizing.current = true;
              document.body.classList.add('detail-resizing');
            }}
          />
          <CommitDetail
            commit={selected}
            worktreePath={worktreePath}
            onClose={() => selectCommit(null)}
          />
        </div>
      )}
    </div>
  );
}
