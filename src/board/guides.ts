import type { BoardNode } from '../types';
import { CARD_H, CARD_W } from './layout';

/** 拖曳時的對齊輔助線（座標都是白板座標） */
export interface Guides {
  /** 垂直線：兩個東西的左緣、中線或右緣對齊 */
  v: { x: number; y1: number; y2: number }[];
  /** 水平線：上緣、中線或下緣對齊 */
  h: { y: number; x1: number; x2: number }[];
  /** 等距標記：每一段是一個相等的間隔，畫成工字形 */
  gaps: { x1: number; y1: number; x2: number; y2: number }[];
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 多近才吸附（白板座標）。由白板依目前縮放比例設定，讓手感在任何縮放下都一樣 */
let tolerance = 6;
export const setSnapTolerance = (t: number) => (tolerance = t);

export function rectOf(n: BoardNode, pos = n.position): Rect {
  return {
    x: pos.x,
    y: pos.y,
    w: n.measured?.width ?? n.width ?? n.initialWidth ?? CARD_W,
    h: n.measured?.height ?? n.height ?? n.initialHeight ?? CARD_H,
  };
}

const overlapY = (a: Rect, b: Rect) => a.y < b.y + b.h && b.y < a.y + a.h;
const overlapX = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w;

/**
 * 算出被拖曳的東西應該吸附到哪裡，以及要畫哪些輔助線。
 * 先找邊緣和中線對齊；某個方向沒有對齊時，再找「和旁邊的間隔相等」。
 */
/** 哪些位置算對齊：左對左、中對中、右對右，以及邊緣互相貼齊 */
const PAIRS = [
  [0, 0],
  [1, 1],
  [2, 2],
  [0, 2],
  [2, 0],
];

export function computeSnap(
  raw: Rect,
  others: Rect[],
  lock?: { x: number | null; y: number | null },
): { dx: number; dy: number; guides: Guides | null; lockX: number | null; lockY: number | null } {
  const tol = tolerance;
  // 已經吸附住的方向，只要滑鼠沒有離開太遠就維持原位。
  // 否則附近有好幾個可以對齊的位置時，卡片會在它們之間跳來跳去。
  const moving = { ...raw };
  if (lock?.x != null && Math.abs(raw.x - lock.x) <= tol * 1.7) moving.x = lock.x;
  if (lock?.y != null && Math.abs(raw.y - lock.y) <= tol * 1.7) moving.y = lock.y;
  let dx = 0;
  let dy = 0;
  let bestX = tol + 1e-6;
  let bestY = tol + 1e-6;

  // 1. 對齊：左對左、中對中、右對右，以及邊緣互相貼齊
  const mx = [moving.x, moving.x + moving.w / 2, moving.x + moving.w];
  const my = [moving.y, moving.y + moving.h / 2, moving.y + moving.h];
  for (const o of others) {
    const ox = [o.x, o.x + o.w / 2, o.x + o.w];
    const oy = [o.y, o.y + o.h / 2, o.y + o.h];
    for (const [i, j] of PAIRS) {
      const d = ox[j] - mx[i];
      if (Math.abs(d) < bestX) {
        bestX = Math.abs(d);
        dx = d;
      }
      const e = oy[j] - my[i];
      if (Math.abs(e) < bestY) {
        bestY = Math.abs(e);
        dy = e;
      }
    }
  }
  const alignedX = bestX <= tol;
  const alignedY = bestY <= tol;
  if (!alignedX) dx = 0;
  if (!alignedY) dy = 0;

  const gaps: Guides['gaps'] = [];
  let gapX = false;
  let gapY = false;

  // 2. 等距（水平方向）：只看和它在同一橫列上的東西
  if (!alignedX) {
    const m = { ...moving, y: moving.y + dy };
    const row = others.filter((o) => overlapY(m, o)).sort((a, b) => a.x - b.x);
    const left = row.filter((o) => o.x + o.w <= m.x + tol);
    const right = row.filter((o) => o.x >= m.x + m.w - tol);
    const L = left[left.length - 1];
    const LL = left[left.length - 2];
    const R = right[0];
    const RR = right[1];
    const cy = m.y + m.h / 2;
    const tryX = (target: number, marks: [number, number][]) => {
      const d = target - m.x;
      if (Math.abs(d) < bestX && Math.abs(d) <= tol) {
        bestX = Math.abs(d);
        dx = d;
        gapX = true;
        gaps.length = 0;
        for (const [a, b] of marks) gaps.push({ x1: a, y1: cy, x2: b, y2: cy });
      }
    };
    bestX = tol + 1e-6;
    if (L && R) {
      const g = (R.x - (L.x + L.w) - m.w) / 2;
      if (g > 0) tryX(L.x + L.w + g, [[L.x + L.w, L.x + L.w + g], [R.x - g, R.x]]);
    }
    if (L && LL) {
      const g = L.x - (LL.x + LL.w);
      if (g > 0) tryX(L.x + L.w + g, [[LL.x + LL.w, L.x], [L.x + L.w, L.x + L.w + g]]);
    }
    if (R && RR) {
      const g = RR.x - (R.x + R.w);
      if (g > 0) tryX(R.x - g - m.w, [[R.x - g, R.x], [R.x + R.w, RR.x]]);
    }
  }

  // 3. 等距（垂直方向）：只看和它在同一直行上的東西
  if (!alignedY) {
    const m = { ...moving, x: moving.x + dx };
    const col = others.filter((o) => overlapX(m, o)).sort((a, b) => a.y - b.y);
    const above = col.filter((o) => o.y + o.h <= m.y + tol);
    const below = col.filter((o) => o.y >= m.y + m.h - tol);
    const U = above[above.length - 1];
    const UU = above[above.length - 2];
    const D = below[0];
    const DD = below[1];
    const cx = m.x + m.w / 2;
    const before = gaps.length;
    const tryY = (target: number, marks: [number, number][]) => {
      const d = target - m.y;
      if (Math.abs(d) < bestY && Math.abs(d) <= tol) {
        bestY = Math.abs(d);
        dy = d;
        gapY = true;
        gaps.length = before;
        for (const [a, b] of marks) gaps.push({ x1: cx, y1: a, x2: cx, y2: b });
      }
    };
    bestY = tol + 1e-6;
    if (U && D) {
      const g = (D.y - (U.y + U.h) - m.h) / 2;
      if (g > 0) tryY(U.y + U.h + g, [[U.y + U.h, U.y + U.h + g], [D.y - g, D.y]]);
    }
    if (U && UU) {
      const g = U.y - (UU.y + UU.h);
      if (g > 0) tryY(U.y + U.h + g, [[UU.y + UU.h, U.y], [U.y + U.h, U.y + U.h + g]]);
    }
    if (D && DD) {
      const g = DD.y - (D.y + D.h);
      if (g > 0) tryY(D.y - g - m.h, [[D.y - g, D.y], [D.y + D.h, DD.y]]);
    }
  }

  // 4. 依吸附後的位置畫出對齊線，把所有剛好對上的東西都連起來
  const s: Rect = { ...moving, x: moving.x + dx, y: moving.y + dy };
  const v: Guides['v'] = [];
  const h: Guides['h'] = [];
  const eps = 0.5;
  if (alignedX) {
    const sx = [s.x, s.x + s.w / 2, s.x + s.w];
    for (let i = 0; i < 3; i++) {
      const hit = others.filter((o) => {
        const ox = [o.x, o.x + o.w / 2, o.x + o.w];
        return PAIRS.some(([a, b]) => a === i && Math.abs(ox[b] - sx[i]) < eps);
      });
      if (hit.length) v.push({ x: sx[i], y1: Math.min(s.y, ...hit.map((o) => o.y)), y2: Math.max(s.y + s.h, ...hit.map((o) => o.y + o.h)) });
    }
  }
  if (alignedY) {
    const sy = [s.y, s.y + s.h / 2, s.y + s.h];
    for (let i = 0; i < 3; i++) {
      const hit = others.filter((o) => {
        const oy = [o.y, o.y + o.h / 2, o.y + o.h];
        return PAIRS.some(([a, b]) => a === i && Math.abs(oy[b] - sy[i]) < eps);
      });
      if (hit.length) h.push({ y: sy[i], x1: Math.min(s.x, ...hit.map((o) => o.x)), x2: Math.max(s.x + s.w, ...hit.map((o) => o.x + o.w)) });
    }
  }

  // 同樣大小的東西對齊時，上、中、下（或左、中、右）三條線會同時成立，全部畫出來，
  // 才看得出邊緣也對齊了

  const any = v.length || h.length || gaps.length;
  return {
    dx: s.x - raw.x,
    dy: s.y - raw.y,
    guides: any ? { v, h, gaps } : null,
    lockX: alignedX || gapX ? s.x : null,
    lockY: alignedY || gapY ? s.y : null,
  };
}
