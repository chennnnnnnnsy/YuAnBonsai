import { create } from 'zustand';

/** 右栏上/下两部分的视图状态（技术方案 4.3.1）。 */
export type MainView = 'COMMIT_GRAPH' | 'FILE_LIST';

interface ViewState {
  mainView: MainView;
  /** 选中的 commit sha */
  selectedCommit: string | null;
  /** 选中的文件路径 */
  selectedFile: string | null;
  setMainView(view: MainView): void;
  selectCommit(hash: string | null): void;
  selectFile(path: string | null): void;
}

export const useViewStore = create<ViewState>((set) => ({
  mainView: 'COMMIT_GRAPH',
  selectedCommit: null,
  selectedFile: null,
  setMainView: (mainView) => set({ mainView }),
  selectCommit: (selectedCommit) => set({ selectedCommit }),
  selectFile: (selectedFile) => set({ selectedFile }),
}));
