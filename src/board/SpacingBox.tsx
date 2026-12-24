import { useViewport } from '@xyflow/react';
import { useMemo } from 'react';
import { useStore } from '../store';
import { rectOf } from './guides';

type Side = 'l' | 'r' | 't' | 'b' | 'tl' | 'tr' | 'bl' | 'br';

const CURSOR: Record<Side, string> = { l: 'ew-resize', r: 'ew-resize', t: 'ns-resize', b: 'ns-resize', tl: 'nwse-resize', br: 'nwse-resize', tr: 'nesw-resize', bl: 'nesw-resize' };

/**
 * 選取多個項目時出現的外框。拖外框上的控制點可以把間距拉寬或縮窄：
 * 每個項目的大小不變，只有彼此的距離等比例改變（和 Miro 的做法相同）。
 */
export function SpacingBox() {
  const nodes = useStore((s) => s.nodes);
  const preview = useStore((s) => s.preview);
  const { x: vx, y: vy, zoom } = useViewport();
  const selected = useMemo(() => nodes.filter((n) => n.selected && !n.hidden), [nodes]);

  if (preview || selected.length < 2) return null;
  const rects = selected.map((n) => rectOf(n));
  const minX = Math.min(...rects.map((r) => r.x));
  const minY = Math.min(...rects.map((r) => r.y));
  const maxX = Math.max(...rects.map((r) => r.x + r.w));
  const maxY = Math.max(...rects.map((r) => r.y + r.h));
  const pad = 10;
  const left = minX * zoom + vx - pad;
  const top = minY * zoom + vy - pad;
  const width = (maxX - minX) * zoom + pad * 2;
  const height = (maxY - minY) * zoom + pad * 2;

  const start = (side: Side) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const z = zoom;
    // 以每個項目的中心點來縮放，離控制點最遠的那個項目固定不動
    const base = selected.map((n) => {
      const r = rectOf(n);
      return { id: n.id, cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: r.w, h: r.h };
    });
    const cxs = base.map((b) => b.cx);
    const cys = base.map((b) => b.cy);
    const scaleX = side.includes('l') || side.includes('r');
    const scaleY = side.includes('t') || side.includes('b');
    const anchorX = side.includes('r') ? Math.min(...cxs) : Math.max(...cxs);
    const refX = side.includes('r') ? Math.max(...cxs) : Math.min(...cxs);
    const anchorY = side.includes('b') ? Math.min(...cys) : Math.max(...cys);
    const refY = side.includes('b') ? Math.max(...cys) : Math.min(...cys);
    let moved = false;

    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / z;
      const dy = (ev.clientY - y0) / z;
      // 倍率不能小於零，否則項目會翻到另一邊去
      const fx = scaleX && refX !== anchorX ? Math.max(0.02, (refX + dx - anchorX) / (refX - anchorX)) : 1;
      const fy = scaleY && refY !== anchorY ? Math.max(0.02, (refY + dy - anchorY) / (refY - anchorY)) : 1;
      const next = new Map(base.map((b) => [b.id, { x: Math.round(anchorX + (b.cx - anchorX) * fx - b.w / 2), y: Math.round(anchorY + (b.cy - anchorY) * fy - b.h / 2) }]));
      moved = true;
      useStore.setState((s) => ({ nodes: s.nodes.map((n) => (next.has(n.id) ? { ...n, position: next.get(n.id)! } : n)) }));
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (moved) useStore.getState().touch();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const handle = (side: Side, style: React.CSSProperties) => (
    <div
      key={side}
      className={'spacing-handle' + (side.length === 2 ? ' corner' : '')}
      style={{ ...style, cursor: CURSOR[side] }}
      onPointerDown={start(side)}
      title="拖曳調整間距（項目大小不變）"
    />
  );

  return (
    <div className="spacing-box" style={{ left, top, width, height }}>
      {handle('l', { left: 0, top: '50%' })}
      {handle('r', { left: '100%', top: '50%' })}
      {handle('t', { left: '50%', top: 0 })}
      {handle('b', { left: '50%', top: '100%' })}
      {handle('tl', { left: 0, top: 0 })}
      {handle('tr', { left: '100%', top: 0 })}
      {handle('bl', { left: 0, top: '100%' })}
      {handle('br', { left: '100%', top: '100%' })}
    </div>
  );
}
