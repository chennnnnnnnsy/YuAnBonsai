import type { ReactNode } from 'react';
import { Tag, Tooltip } from 'antd';

/**
 * 尚未实现的按钮：保持可聚焦的视觉形态，但用 Tooltip 明确告知接入阶段，
 * 避免用户点了没反应。
 */
export function PhaseButton({
  tip,
  children,
}: {
  tip: string;
  children: ReactNode;
}) {
  return (
    <Tooltip title={tip}>
      <span className="phase-hint">{children}</span>
    </Tooltip>
  );
}

/** 右上角的阶段标识，Phase 1 用来标注哪些控件还是占位。 */
export function PhaseTag({ label }: { label: string }) {
  return (
    <Tag bordered={false} className="phase-tag">
      {label}
    </Tag>
  );
}
