import { create } from 'zustand';

/**
 * 左栏导航的当前选中项。
 *
 * Phase 6 去掉了「工作区状态」这一虚拟节点：文件状态是「选中本地分支」时的
 * 一个 Tab，而不是一个独立的导航条目。
 */
export type NavSelection =
  | { type: 'LOCAL_BRANCH'; name: string }
  | { type: 'REMOTE_BRANCH'; name: string }
  | { type: 'TAG'; name: string }
  | { type: 'STASH'; index: number };

interface NavState {
  selection: NavSelection | null;
  select(selection: NavSelection): void;
  reset(): void;
}

export const useNavStore = create<NavState>((set) => ({
  selection: null,
  select: (selection) => set({ selection }),
  reset: () => set({ selection: null }),
}));

export function isSameSelection(a: NavSelection | null, b: NavSelection | null): boolean {
  if (!a || !b) return a === b;
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'LOCAL_BRANCH':
      return a.name === (b as { name: string }).name;
    case 'REMOTE_BRANCH':
      return a.name === (b as { name: string }).name;
    case 'TAG':
      return a.name === (b as { name: string }).name;
    case 'STASH':
      return a.index === (b as { index: number }).index;
    default:
      return false;
  }
}
