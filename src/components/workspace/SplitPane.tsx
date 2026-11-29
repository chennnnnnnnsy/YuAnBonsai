import { useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import { useLayoutStore } from '@/stores/useLayoutStore';
import { useT } from '@/i18n';

interface SplitPaneProps {
  left: ReactNode;
  right: ReactNode;
  className?: string;
}

/**
 * 左右分栏，中间可拖拽；比例写入 appConfigDir/settings.json（见 useLayoutStore）。
 */
export function SplitPane({ left, right, className }: SplitPaneProps) {
  const t = useT();
  const ratio = useLayoutStore((state) => state.splitRatio);
  const setRatio = useLayoutStore((state) => state.setSplitRatio);
  const persist = useLayoutStore((state) => state.persist);
  const containerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    void useLayoutStore.getState().load();
  }, []);

  const onPointerMove = useCallback(
    (event: PointerEvent) => {
      if (!draggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      setRatio((event.clientX - rect.left) / rect.width);
    },
    [setRatio],
  );

  const stopDragging = useCallback(() => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    document.body.classList.remove('split-dragging');
    void persist();
  }, [persist]);

  useEffect(() => {
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopDragging);
    window.addEventListener('pointercancel', stopDragging);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopDragging);
      window.removeEventListener('pointercancel', stopDragging);
    };
  }, [onPointerMove, stopDragging]);

  return (
    <div className={`split-pane${className ? ` ${className}` : ''}`} ref={containerRef}>
      <div className="split-pane__left" style={{ flexBasis: `${(ratio * 100).toFixed(2)}%` }}>
        {left}
      </div>
      <div
        className="split-pane__divider"
        role="separator"
        aria-orientation="vertical"
        title={t('workspace.dragHint')}
        onPointerDown={(event) => {
          event.preventDefault();
          draggingRef.current = true;
          document.body.classList.add('split-dragging');
        }}
      />
      <div className="split-pane__right">{right}</div>
    </div>
  );
}
