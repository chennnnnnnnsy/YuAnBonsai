import { useCallback, useEffect, useRef, useState } from 'react';
import { gitApi } from '@/api/git';
import { normalizeError } from '@/api/errors';
import type { CommitNode } from '@/api/types';

/**
 * 提交历史分页数据源。
 *
 * Rust 端每次分页都从 HEAD 重放车道状态，所以这里可以安全地「追加」：
 * 第 N 页的行与一次性读取的前 offset+limit 行完全一致（见 graph.rs 的单测）。
 */
const PAGE_SIZE = 200;
/** 距离列表末尾还剩这么多行时预取下一页，滚动时不会看到空白。 */
export const LOAD_MORE_THRESHOLD = 12;

interface CommitGraphState {
  commits: CommitNode[];
  loading: boolean;
  hasMore: boolean;
  error: string | null;
}

const INITIAL_STATE: CommitGraphState = {
  commits: [],
  loading: false,
  hasMore: false,
  error: null,
};

export function useCommitGraph(
  worktreePath: string | null,
  revision = 0,
  rev?: string,
) {
  const [state, setState] = useState<CommitGraphState>(INITIAL_STATE);

  /** 每次切换 worktree 自增，晚到的响应直接丢弃，避免串仓库。 */
  const generation = useRef(0);
  const loadingRef = useRef(false);
  const commitsRef = useRef<CommitNode[]>([]);
  const hasMoreRef = useRef(false);

  useEffect(() => {
    generation.current += 1;
    const token = generation.current;
    loadingRef.current = false;
    commitsRef.current = [];
    hasMoreRef.current = false;

    if (!worktreePath) {
      setState(INITIAL_STATE);
      return;
    }

    loadingRef.current = true;
    setState({ commits: [], loading: true, hasMore: false, error: null });

    gitApi
      .getCommitGraph(worktreePath, PAGE_SIZE, 0, rev)
      .then((rows) => {
        if (token !== generation.current) return;
        loadingRef.current = false;
        commitsRef.current = rows;
        hasMoreRef.current = rows.length === PAGE_SIZE;
        setState({ commits: rows, loading: false, hasMore: hasMoreRef.current, error: null });
      })
      .catch((error: unknown) => {
        if (token !== generation.current) return;
        loadingRef.current = false;
        setState({
          commits: [],
          loading: false,
          hasMore: false,
          error: normalizeError(error).message,
        });
      });
  }, [worktreePath, revision, rev]);

  const loadMore = useCallback(() => {
    if (!worktreePath || loadingRef.current || !hasMoreRef.current) return;

    const token = generation.current;
    const offset = commitsRef.current.length;
    loadingRef.current = true;
    setState((previous) => ({ ...previous, loading: true }));

    gitApi
      .getCommitGraph(worktreePath, PAGE_SIZE, offset, rev)
      .then((rows) => {
        if (token !== generation.current) return;
        loadingRef.current = false;
        const next = [...commitsRef.current, ...rows];
        commitsRef.current = next;
        hasMoreRef.current = rows.length === PAGE_SIZE;
        setState({ commits: next, loading: false, hasMore: hasMoreRef.current, error: null });
      })
      .catch((error: unknown) => {
        if (token !== generation.current) return;
        loadingRef.current = false;
        hasMoreRef.current = false;
        setState((previous) => ({
          ...previous,
          loading: false,
          hasMore: false,
          error: normalizeError(error).message,
        }));
      });
  }, [worktreePath, rev]);

  return { ...state, loadMore };
}
