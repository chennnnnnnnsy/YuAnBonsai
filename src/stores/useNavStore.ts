import { create } from 'zustand';

/**
 * 左栏选中态（技术方案 4.3.1）。
 * 右栏的操作区与主视图完全由它驱动，组件之间不传 props。
 */
export type NavSelection =
  | { type: 'WORKSPACE' }
  | { type: 'LOCAL_BRANCH'; name: string }
  | { type: 'REMOTE_BRANCH'; name: string }
  | { type: 'TAG'; name: string }
  | { type: 'STASH'; index: number };

interface NavState {
  selection: NavSelection;
  select(selection: NavSelection): void;
  reset(): void;
}

export const useNavStore = create<NavState>((set) => ({
  selection: { type: 'WORKSPACE' },
  select: (selection) => set({ selection }),
  reset: () => set({ selection: { type: 'WORKSPACE' } }),
}));

/** 判断某个左栏节点是否为当前选中项，供 is-active 样式使用。 */
export function isSameSelection(a: NavSelection, b: NavSelection): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'WORKSPACE':
      return true;
    case 'STASH':
      return b.type === 'STASH' && a.index === b.index;
    default:
      return b.type === a.type && a.name === b.name;
  }
}
