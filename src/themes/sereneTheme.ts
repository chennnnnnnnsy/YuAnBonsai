import { theme as antdTheme } from 'antd';
import type { ThemeConfig } from 'antd';

/**
 * Serene —— BonsaiYuAn 的基础主题。
 *
 * 设计基调：暖白纸感底色 + 低饱和鼠尾草绿主色，长时间盯 DAG 曲线不刺眼。
 * 所有颜色集中在这里定义，组件层只消费 token，禁止在业务代码里散落十六进制色值。
 */

export const sereneColors = {
  /** 主色：鼠尾草绿 */
  primary: '#5B8C7E',
  primaryHover: '#6FA192',
  primaryActive: '#4A766A',
  /** 信息色：雾蓝 */
  info: '#5C87A8',
  success: '#6C9B6A',
  warning: '#C29A5B',
  error: '#C2665E',
  /** 文字 */
  text: '#2E3438',
  textSecondary: '#5F6B70',
  textTertiary: '#8B9599',
  /** 背景 */
  bgBase: '#FFFFFF',
  bgLayout: '#F6F5F2',
  bgElevated: '#FFFFFF',
  bgSubtle: '#F1EFEA',
  bgSelected: '#EAF1EE',
  /** 描边 */
  border: '#E4E0D8',
  borderSecondary: '#EFEBE3',
} as const;

/**
 * DAG 车道色板：8 色，按 laneIndex % 8 取色（见技术方案 4.1 第 3 条）。
 * 顺序经过校验，相邻两色在浅色背景上可区分。
 */
export const lanePalette = [
  '#5B8C7E', // sage
  '#5C87A8', // mist blue
  '#9A7BA8', // muted violet
  '#C08552', // amber
  '#B2665E', // clay
  '#6E9B62', // moss
  '#B08CA0', // mauve
  '#4F9A9A', // teal
] as const;

/** 模块 A 的几何常量，前端 SVG 渲染与虚拟列表共用，避免两边写死不同的数字。 */
export const graphGeometry = {
  rowHeight: 40,
  laneWidth: 16,
  nodeRadius: 4.5,
  /** 节点圆心相对行顶部的偏移，正好一行中线 */
  nodeCenterY: 20,
} as const;

/** 布局常量（顶部导航高度、左栏宽度占比），与技术方案 3.1 的草图一致。 */
export const layoutMetrics = {
  topNavHeight: 56,
  sidebarRatio: 0.2,
  sidebarMinWidth: 232,
  sidebarMaxWidth: 320,
} as const;

export const sereneTheme: ThemeConfig = {
  // 桌面客户端信息密度高：默认算法 + compact 算法叠加，再按需覆盖关键 token。
  algorithm: [antdTheme.defaultAlgorithm, antdTheme.compactAlgorithm],
  token: {
    colorPrimary: sereneColors.primary,
    colorInfo: sereneColors.info,
    colorSuccess: sereneColors.success,
    colorWarning: sereneColors.warning,
    colorError: sereneColors.error,

    colorTextBase: sereneColors.text,
    colorText: sereneColors.text,
    colorTextSecondary: sereneColors.textSecondary,
    colorTextTertiary: sereneColors.textTertiary,

    colorBgBase: sereneColors.bgBase,
    colorBgLayout: sereneColors.bgLayout,
    colorBgContainer: sereneColors.bgElevated,
    colorBgElevated: sereneColors.bgElevated,

    colorBorder: sereneColors.border,
    colorBorderSecondary: sereneColors.borderSecondary,

    borderRadius: 8,
    borderRadiusLG: 10,
    borderRadiusSM: 6,

    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'SF Pro Text', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    fontSize: 13,
    lineHeight: 1.5715,
    controlHeight: 32,
    controlHeightLG: 38,
    controlHeightSM: 26,
    wireframe: false,
  },
  components: {
    Button: {
      primaryShadow: 'none',
      defaultShadow: 'none',
      dangerShadow: 'none',
      fontWeight: 500,
      paddingInline: 12,
    },
    Input: {
      activeShadow: '0 0 0 2px rgba(91, 140, 126, 0.12)',
      hoverBorderColor: sereneColors.primaryHover,
      activeBorderColor: sereneColors.primary,
    },
    Select: {
      optionSelectedBg: sereneColors.bgSelected,
      optionSelectedColor: sereneColors.primaryActive,
    },
    Dropdown: {
      paddingBlock: 5,
      controlItemBgHover: sereneColors.bgSubtle,
    },
    Menu: {
      itemBg: 'transparent',
      itemSelectedBg: sereneColors.bgSelected,
      itemSelectedColor: sereneColors.primaryActive,
      itemHoverBg: sereneColors.bgSubtle,
      itemHeight: 32,
      itemBorderRadius: 6,
      iconSize: 14,
      collapsedIconSize: 14,
    },
    Tabs: {
      horizontalItemPadding: '10px 0',
      horizontalItemGutter: 20,
      titleFontSize: 13,
      inkBarColor: sereneColors.primary,
      itemSelectedColor: sereneColors.text,
      itemHoverColor: sereneColors.primary,
      itemColor: sereneColors.textSecondary,
    },
    Tag: {
      defaultBg: sereneColors.bgSubtle,
      defaultColor: sereneColors.textSecondary,
      borderRadiusSM: 4,
      fontSizeSM: 11,
    },
    Tooltip: {
      colorBgSpotlight: '#31383C',
      fontSize: 12,
    },
    Modal: {
      titleFontSize: 15,
      headerBg: sereneColors.bgElevated,
      contentBg: sereneColors.bgElevated,
    },
    Notification: {
      width: 360,
    },
    Empty: {
      colorTextDescription: sereneColors.textTertiary,
    },
    Divider: {
      colorSplit: sereneColors.borderSecondary,
    },
  },
};
