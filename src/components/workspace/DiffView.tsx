import { Spin } from 'antd';
import type { FileDiff } from '@/api/types';

/**
 * Diff 渲染器：结构化 hunk + 行号 + 增删着色。
 *
 * 后端已经把统一 diff 解析成 `{ hunks: [{ header, lines }] }`，
 * 这里只负责布局，不在 JS 里做任何文本解析。
 */
export function DiffView({
  diff,
  loading,
  emptyText = '选中文件查看 Diff',
}: {
  diff: FileDiff | null;
  loading?: boolean;
  emptyText?: string;
}) {
  if (loading) {
    return (
      <div className="diff-view diff-view--status">
        <Spin size="small" />
        <span>正在读取 Diff…</span>
      </div>
    );
  }

  if (!diff) {
    return <div className="diff-view diff-view--status">{emptyText}</div>;
  }

  return (
    <div className="diff-view">
      <header className="diff-view__header">
        <span className="diff-view__path" title={diff.path}>
          {diff.path}
        </span>
        {diff.oldPath && <span className="diff-view__rename">← {diff.oldPath}</span>}
        <span className="diff-view__stat diff-view__stat--add">+{diff.added}</span>
        <span className="diff-view__stat diff-view__stat--del">-{diff.deleted}</span>
      </header>

      {diff.isBinary ? (
        <div className="diff-view__note">二进制文件，不展示内容</div>
      ) : diff.hunks.length === 0 ? (
        <div className="diff-view__note">没有文本差异（可能是空文件或仅权限变化）</div>
      ) : (
        <div className="diff-view__body">
          {diff.hunks.map((hunk, hunkIndex) => (
            <div className="diff-hunk" key={`${hunk.header}-${hunkIndex}`}>
              <div className="diff-hunk__header">{hunk.header}</div>
              {hunk.lines.map((line, lineIndex) => (
                <div
                  className={`diff-line diff-line--${line.kind}`}
                  key={`${hunkIndex}-${lineIndex}`}
                >
                  <span className="diff-line__number">{line.oldNumber ?? ''}</span>
                  <span className="diff-line__number">{line.newNumber ?? ''}</span>
                  <span className="diff-line__sign">
                    {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}
                  </span>
                  <span className="diff-line__content">{line.content === '' ? ' ' : line.content}</span>
                </div>
              ))}
            </div>
          ))}
          {diff.truncated && (
            <div className="diff-view__note">Diff 过大，已截断到前 4000 行</div>
          )}
        </div>
      )}
    </div>
  );
}
