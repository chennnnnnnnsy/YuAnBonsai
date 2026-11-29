import { create } from 'zustand';

import { settingsApi } from '@/api/git';

interface LayoutState {
  /** 文件状态 / 贮藏视图左侧列表占比，0.2 ~ 0.7 */
  splitRatio: number;
  loaded: boolean;
  load(): Promise<void>;
  setSplitRatio(ratio: number): void;
  persist(): Promise<void>;
}

const DEFAULT_RATIO = 0.4;

function clamp(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_RATIO;
  return Math.min(0.7, Math.max(0.2, value));
}

export const useLayoutStore = create<LayoutState>((set, get) => ({
  splitRatio: DEFAULT_RATIO,
  loaded: false,

  async load() {
    if (get().loaded) return;
    set({ loaded: true });
    try {
      const settings = await settingsApi.getSettings();
      set({ splitRatio: clamp(settings.splitRatio) });
    } catch {
      // 读不到就用默认比例，不打扰用户
    }
  },

  setSplitRatio(ratio) {
    set({ splitRatio: clamp(ratio) });
  },

  async persist() {
    try {
      await settingsApi.saveSplitRatio(get().splitRatio);
    } catch {
      // 保存失败下次仍用默认值，静默处理
    }
  },
}));
