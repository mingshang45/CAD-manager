import { Position } from '@xyflow/react';

export interface Pt {
  x: number;
  y: number;
}

export type EdgeShape = 'curve' | 'straight' | 'step';

const isHorizontal = (p: Position) => p === Position.Left || p === Position.Right;

/** 一串轉折點的中點（沿著線走到一半的位置），用來放說明標籤 */
function midpoint(v: Pt[]): Pt {
  let total = 0;
  for (let i = 1; i < v.length; i++) total += Math.hypot(v[i].x - v[i - 1].x, v[i].y - v[i - 1].y);
  let walked = 0;
  for (let i = 1; i < v.length; i++) {
    const len = Math.hypot(v[i].x - v[i - 1].x, v[i].y - v[i - 1].y);
    if (walked + len >= total / 2 && len > 0) {
      const t = (total / 2 - walked) / len;
      return { x: v[i - 1].x + (v[i].x - v[i - 1].x) * t, y: v[i - 1].y + (v[i].y - v[i - 1].y) * t };
    }
    walked += len;
  }
  return v[Math.floor(v.length / 2)];
}

/**
 * 經過使用者加的節點，畫出一條從 a 到 b 的線。
 * - straight：節點之間用直線相連
 * - step：只走水平和垂直，像流程圖的折線
 * - curve：平滑地穿過每個節點
 */
export function buildPath(shape: EdgeShape, a: Pt, b: Pt, pts: Pt[], srcPos: Position, dstPos: Position): { d: string; mid: Pt } {
  const anchors = [a, ...pts, b];

  if (shape === 'step') {
    const v: Pt[] = [a];
    const push = (p: Pt) => {
      const last = v[v.length - 1];
      if (last.x !== p.x || last.y !== p.y) v.push(p);
    };
    for (let i = 1; i < anchors.length; i++) {
      const cur = anchors[i - 1];
      const next = anchors[i];
      const first = i === 1;
      const last = i === anchors.length - 1;
      // 接到卡片的那一段，要順著連接點的方向進出（左右的連接點走水平、上下的走垂直），
      // 所以在中間轉兩次彎；節點和節點之間則只轉一次
      const side = first ? srcPos : last ? dstPos : null;
      if (side && isHorizontal(side)) {
        const mx = (cur.x + next.x) / 2;
        push({ x: mx, y: cur.y });
        push({ x: mx, y: next.y });
      } else if (side) {
        const my = (cur.y + next.y) / 2;
        push({ x: cur.x, y: my });
        push({ x: next.x, y: my });
      } else {
        push({ x: next.x, y: cur.y });
      }
      push(next);
    }
    return { d: 'M' + v.map((p) => `${p.x},${p.y}`).join(' L'), mid: midpoint(v) };
  }

  if (shape === 'straight') {
    return { d: 'M' + anchors.map((p) => `${p.x},${p.y}`).join(' L'), mid: midpoint(anchors) };
  }

  // 曲線：用 Catmull-Rom 樣條換算成貝茲曲線，線會通過每一個節點
  let d = `M${a.x},${a.y}`;
  for (let i = 0; i < anchors.length - 1; i++) {
    const p0 = anchors[i - 1] ?? anchors[i];
    const p1 = anchors[i];
    const p2 = anchors[i + 1];
    const p3 = anchors[i + 2] ?? p2;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C${c1.x},${c1.y} ${c2.x},${c2.y} ${p2.x},${p2.y}`;
  }
  return { d, mid: midpoint(anchors) };
}

/** 一條線實際經過的轉折點。折線包含自動產生的轉角，其他線型就是端點加節點 */
export function pathVertices(shape: EdgeShape, a: Pt, b: Pt, pts: Pt[], srcPos: Position, dstPos: Position): Pt[] {
  if (shape !== 'step') return [a, ...pts, b];
  const d = buildPath('step', a, b, pts, srcPos, dstPos).d;
  return d
    .slice(1)
    .split(' L')
    .map((t) => {
      const [x, y] = t.split(',').map(Number);
      return { x, y };
    });
}

/** 在線上按兩下時，新節點應該插在第幾個位置：找離滑鼠最近的那一段 */
export function insertIndex(a: Pt, b: Pt, pts: Pt[], p: Pt): number {
  const anchors = [a, ...pts, b];
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < anchors.length - 1; i++) {
    const s = anchors[i];
    const e = anchors[i + 1];
    const dx = e.x - s.x;
    const dy = e.y - s.y;
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - s.x) * dx + (p.y - s.y) * dy) / len2));
    const dist = Math.hypot(p.x - (s.x + dx * t), p.y - (s.y + dy * t));
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}
