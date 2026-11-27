import { memo } from 'react';
import { BranchesOutlined, CloudOutlined, TagOutlined } from '@ant-design/icons';
import type { CommitNode, GraphLine } from '@/api/types';
import { graphGeometry } from '@/themes/sereneTheme';
import { formatRelativeTime } from '@/lib/time';

const { laneWidth, rowHeight, nodeRadius, nodeCenterY } = graphGeometry;
const MAX_VISIBLE_REFS = 3;

/**
 * 一条连线在单行内的路径。整条曲线高 40px、节点圆心在 y=20：
 * - 与本提交无关的车道：0 → 40 直上直下；
 * - 汇入本提交：只画上半段，收在圆心；
 * - 从本提交分叉：只画下半段，从圆心出发；
 * - 其它（理论上不出现）：画完整一段。
 */
function linePath(line: GraphLine, nodeLane: number, isFirst: boolean): string {
  const fromX = line.fromLane * laneWidth + laneWidth / 2;
  const toX = line.toLane * laneWidth + laneWidth / 2;

  if (line.fromLane === line.toLane) {
    const startY = isFirst ? nodeCenterY : 0;
    return `M ${fromX} ${startY} L ${fromX} ${rowHeight}`;
  }
  if (line.toLane === nodeLane) {
    return `M ${fromX} 0 C ${fromX} ${nodeCenterY / 2}, ${toX} ${nodeCenterY / 2}, ${toX} ${nodeCenterY}`;
  }
  if (line.fromLane === nodeLane) {
    const controlY = nodeCenterY + (rowHeight - nodeCenterY) / 2;
    return `M ${fromX} ${nodeCenterY} C ${fromX} ${controlY}, ${toX} ${controlY}, ${toX} ${rowHeight}`;
  }
  return `M ${fromX} 0 C ${fromX} ${nodeCenterY}, ${toX} ${nodeCenterY}, ${toX} ${rowHeight}`;
}

function RefChip({ value }: { value: string }) {
  const separator = value.indexOf(':');
  const kind = separator >= 0 ? value.slice(0, separator) : 'branch';
  const name = separator >= 0 ? value.slice(separator + 1) : value;

  if (kind === 'tag') {
    return (
      <span className="commit-ref commit-ref--tag">
        <TagOutlined /> {name}
      </span>
    );
  }
  if (kind === 'remote') {
    return (
      <span className="commit-ref commit-ref--remote">
        <CloudOutlined /> {name}
      </span>
    );
  }
  return (
    <span className="commit-ref commit-ref--branch">
      <BranchesOutlined /> {name}
    </span>
  );
}

interface CommitRowProps {
  commit: CommitNode;
  graphWidth: number;
  isFirst: boolean;
  selected: boolean;
  onSelect(hash: string): void;
}

function CommitRowInner({ commit, graphWidth, isFirst, selected, onSelect }: CommitRowProps) {
  const nodeX = commit.laneIndex * laneWidth + laneWidth / 2;
  const hasThroughLine = commit.lines.some(
    (line) => line.fromLane === commit.laneIndex && line.toLane === commit.laneIndex,
  );
  // 根提交没有父提交（没有贯穿线），但上一行的线仍要落到它的圆心上。
  const stemVisible = !isFirst && !hasThroughLine;

  const refs = commit.refs.slice(0, MAX_VISIBLE_REFS);
  const hiddenRefs = commit.refs.length - refs.length;

  return (
    <div
      className={`commit-row${selected ? ' is-selected' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`${commit.shortHash} ${commit.message}`}
      onClick={() => onSelect(commit.hash)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect(commit.hash);
        }
      }}
    >
      <svg
        className="commit-row__graph"
        width={graphWidth}
        height={rowHeight}
        viewBox={`0 0 ${graphWidth} ${rowHeight}`}
        aria-hidden
      >
        {stemVisible && (
          <path
            d={`M ${nodeX} 0 L ${nodeX} ${nodeCenterY}`}
            stroke={commit.laneColor}
            strokeWidth={2}
            fill="none"
          />
        )}
        {commit.lines.map((line, index) => (
          <path
            key={index}
            d={linePath(line, commit.laneIndex, isFirst)}
            stroke={line.color}
            strokeWidth={2}
            fill="none"
          />
        ))}
        <circle
          cx={nodeX}
          cy={nodeCenterY}
          r={nodeRadius}
          fill={commit.laneColor}
          stroke="#FFFFFF"
          strokeWidth={1.5}
        />
      </svg>

      <div className="commit-row__refs">
        {refs.map((ref) => (
          <RefChip key={ref} value={ref} />
        ))}
        {hiddenRefs > 0 && <span className="commit-ref commit-ref--more">+{hiddenRefs}</span>}
      </div>

      <span className="commit-row__message" title={commit.message}>
        {commit.message}
      </span>
      <span className="commit-row__author">{commit.author}</span>
      <span className="commit-row__time">{formatRelativeTime(commit.timestamp)}</span>
      <code className="commit-row__hash">{commit.shortHash}</code>
    </div>
  );
}

export const CommitRow = memo(CommitRowInner);
