import { create } from 'zustand';

import { settingsApi } from '@/api/git';

interface LayoutState {
  /** 文件状态 / 贮藏视图左侧列表占比，0.2 ~ 0.7 */
  splitRatio: number;
  /** 提交详情浮层高度占右栏的比例，0.2 ~ 0.85 */
  detailRatio: number;
  loaded: boolean;
  load(): Promise<void>;
  setSplitRatio(ratio: number): void;
  setDetailRatio(ratio: number): void;
  persist(): Promise<void>;
  persistDetail(): Promise<void>;
}

const DEFAULT_RATIO = 0.4;
const DEFAULT_DETAIL_RATIO = 0.7;

function clamp(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_RATIO;
  return Math.min(0.7, Math.max(0.2, value));
}

function clampDetail(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DETAIL_RATIO;
  return Math.min(0.85, Math.max(0.2, value));
}

export const useLayoutStore = create<LayoutState>((set, get) => ({
  splitRatio: DEFAULT_RATIO,
  detailRatio: DEFAULT_DETAIL_RATIO,
  loaded: false,

  async load() {
    if (get().loaded) return;
    set({ loaded: true });
    try {
      const settings = await settingsApi.getSettings();
      set({
        splitRatio: clamp(settings.splitRatio),
        detailRatio: clampDetail(settings.commitDetailRatio),
      });
    } catch {
      // 读不到就用默认比例，不打扰用户
    }
  },

  setSplitRatio(ratio) {
    set({ splitRatio: clamp(ratio) });
  },

  setDetailRatio(ratio) {
    set({ detailRatio: clampDetail(ratio) });
  },

  async persist() {
    try {
      await settingsApi.saveSplitRatio(get().splitRatio);
    } catch {
      // 保存失败下次仍用默认值，静默处理
    }
  },

  async persistDetail() {
    try {
      await settingsApi.saveCommitDetailRatio(get().detailRatio);
    } catch {
      // 同上
    }
  },
}));
