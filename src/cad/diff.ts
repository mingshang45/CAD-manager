import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { MeshData } from './meshdata';
import { buildGeometry } from './three-utils';

/**
 * 兩個版本的幾何差異。
 * 做法：把兩邊的表面細分成小三角形，量每個頂點到「另一版表面」的最短距離。
 * 距離超過容許值的地方就是有改動的區域。
 */
export interface DiffData {
  /** 新版（細分後） */
  b: { positions: Float32Array<ArrayBuffer>; normals: Float32Array<ArrayBuffer>; indices: Uint32Array<ArrayBuffer>; dist: Float32Array };
  /** 舊版（細分後，已套用對齊位移） */
  a: { positions: Float32Array<ArrayBuffer>; normals: Float32Array<ArrayBuffer>; indices: Uint32Array<ArrayBuffer>; dist: Float32Array };
  /** 兩版合併後的外框對角線長，容許值以它為基準 */
  diag: number;
}

class Grow {
  data: Float32Array<ArrayBuffer>;
  n = 0;
  constructor(init: Float32Array) {
    this.data = new Float32Array(Math.max(init.length * 2, 1024));
    this.data.set(init);
    this.n = init.length;
  }
  push3(x: number, y: number, z: number): number {
    if (this.n + 3 > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.n] = x;
    this.data[this.n + 1] = y;
    this.data[this.n + 2] = z;
    this.n += 3;
    return this.n / 3 - 1;
  }
  done(): Float32Array<ArrayBuffer> {
    return this.data.slice(0, this.n);
  }
}

/** 反覆對切最長邊，直到每條邊都不超過 h（或三角形數到達上限） */
function subdivide(pos: Float32Array, nor: Float32Array, idx: Uint32Array, h: number, maxTris: number) {
  const P = new Grow(pos);
  const N = new Grow(nor);
  const out: number[] = [];
  const stack: number[] = [];
  let budget = maxTris - idx.length / 3;
  const h2 = h * h;
  const d2 = (i: number, j: number) => {
    const p = P.data;
    const dx = p[i * 3] - p[j * 3];
    const dy = p[i * 3 + 1] - p[j * 3 + 1];
    const dz = p[i * 3 + 2] - p[j * 3 + 2];
    return dx * dx + dy * dy + dz * dz;
  };
  const mid = (i: number, j: number) => {
    const p = P.data;
    const n = N.data;
    let nx = n[i * 3] + n[j * 3];
    let ny = n[i * 3 + 1] + n[j * 3 + 1];
    let nz = n[i * 3 + 2] + n[j * 3 + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    N.push3(nx, ny, nz);
    return P.push3((p[i * 3] + p[j * 3]) / 2, (p[i * 3 + 1] + p[j * 3 + 1]) / 2, (p[i * 3 + 2] + p[j * 3 + 2]) / 2);
  };
  for (let t = 0; t < idx.length; t += 3) {
    stack.push(idx[t], idx[t + 1], idx[t + 2]);
    while (stack.length) {
      const c = stack.pop()!;
      const b = stack.pop()!;
      const a = stack.pop()!;
      const ab = d2(a, b);
      const bc = d2(b, c);
      const ca = d2(c, a);
      const longest = Math.max(ab, bc, ca);
      if (longest <= h2 || budget <= 0) {
        out.push(a, b, c);
        continue;
      }
      budget--;
      if (longest === ab) {
        const m = mid(a, b);
        stack.push(a, m, c, m, b, c);
      } else if (longest === bc) {
        const m = mid(b, c);
        stack.push(a, b, m, a, m, c);
      } else {
        const m = mid(c, a);
        stack.push(a, b, m, m, b, c);
      }
    }
  }
  return { positions: P.done(), normals: N.done(), indices: Uint32Array.from(out) };
}

/** 讓出主執行緒，並確保畫面真的重繪過一次（進度才看得到） */
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function distances(
  points: Float32Array,
  bvh: MeshBVH,
  maxDist: number,
  onProgress: (f: number) => void,
): Promise<Float32Array> {
  const count = points.length / 3;
  const dist = new Float32Array(count);
  const p = new THREE.Vector3();
  const target = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  const CHUNK = 15000;
  for (let i = 0; i < count; i++) {
    p.set(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
    const hit = bvh.closestPointToPoint(p, target, 0, maxDist);
    dist[i] = hit ? hit.distance : maxDist;
    if (i % CHUNK === CHUNK - 1) {
      onProgress(i / count);
      await nextFrame();
    }
  }
  return dist;
}

export function boundsOf(m: MeshData): THREE.Box3 {
  const box = new THREE.Box3();
  box.setFromArray(m.positions);
  return box;
}

export async function computeDiff(
  a: MeshData,
  b: MeshData,
  offsetA: THREE.Vector3,
  detail: number,
  onProgress: (fraction: number) => void,
): Promise<DiffData> {
  // 前置作業（建立搜尋結構、細分表面）佔前三成進度，每一步之間讓畫面有機會更新
  onProgress(0);
  await nextFrame();
  // 舊版先套用對齊位移，之後兩邊都在同一個座標系
  const aPos = new Float32Array(a.positions);
  if (offsetA.lengthSq() > 0) {
    for (let i = 0; i < aPos.length; i += 3) {
      aPos[i] += offsetA.x;
      aPos[i + 1] += offsetA.y;
      aPos[i + 2] += offsetA.z;
    }
  }
  const aShifted: MeshData = { positions: aPos, indices: a.indices, groups: a.groups };
  const geomA = buildGeometry(aShifted);
  onProgress(0.04);
  await nextFrame();
  const geomB = buildGeometry(b);
  onProgress(0.08);
  await nextFrame();
  const box = geomA.boundingBox!.clone().union(geomB.boundingBox!);
  const diag = box.getSize(new THREE.Vector3()).length() || 1;
  const h = diag / detail;
  const MAX_TRIS = 1_500_000;

  const bvhA = new MeshBVH(geomA, { indirect: true });
  onProgress(0.15);
  await nextFrame();
  const bvhB = new MeshBVH(geomB, { indirect: true });
  onProgress(0.22);
  await nextFrame();

  const subA = subdivide(aPos, geomA.attributes.normal.array as Float32Array, a.indices, h, MAX_TRIS);
  onProgress(0.26);
  await nextFrame();
  const subB = subdivide(b.positions, geomB.attributes.normal.array as Float32Array, b.indices, h, MAX_TRIS);
  onProgress(0.3);
  await nextFrame();

  const maxDist = diag * 0.05;
  const distB = await distances(subB.positions, bvhA, maxDist, (f) => onProgress(0.3 + f * 0.35));
  const distA = await distances(subA.positions, bvhB, maxDist, (f) => onProgress(0.65 + f * 0.35));
  geomA.dispose();
  geomB.dispose();
  onProgress(1);
  return { a: { ...subA, dist: distA }, b: { ...subB, dist: distB }, diag };
}

const SAME = [0.74, 0.77, 0.81];
const ADDED = [0.09, 0.64, 0.29];

export interface DiffView {
  /** 新版：未變的部分灰色，新增或改動的表面綠色 */
  current: THREE.BufferGeometry;
  /** 舊版中已消失的表面（紅色顯示），沒有則為 null */
  removed: THREE.BufferGeometry | null;
  addedRatio: number;
  removedRatio: number;
}

/** 依容許值把距離資料轉成可顯示的著色幾何；調整容許值時只需重跑這一步 */
export function buildDiffView(d: DiffData, tol: number): DiffView {
  const nb = d.b.dist.length;
  const colors = new Float32Array(nb * 3);
  let added = 0;
  for (let i = 0; i < nb; i++) {
    const over = d.b.dist[i] - tol;
    const t = over <= 0 ? 0 : Math.min(1, 0.55 + over / (tol * 6));
    if (t > 0) added++;
    colors[i * 3] = SAME[0] + (ADDED[0] - SAME[0]) * t;
    colors[i * 3 + 1] = SAME[1] + (ADDED[1] - SAME[1]) * t;
    colors[i * 3 + 2] = SAME[2] + (ADDED[2] - SAME[2]) * t;
  }
  const current = new THREE.BufferGeometry();
  current.setAttribute('position', new THREE.BufferAttribute(d.b.positions, 3));
  current.setAttribute('normal', new THREE.BufferAttribute(d.b.normals, 3));
  current.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  current.setIndex(new THREE.BufferAttribute(d.b.indices, 1));

  const keep: number[] = [];
  const ia = d.a.indices;
  const da = d.a.dist;
  for (let t = 0; t < ia.length; t += 3) {
    if (da[ia[t]] > tol || da[ia[t + 1]] > tol || da[ia[t + 2]] > tol) keep.push(ia[t], ia[t + 1], ia[t + 2]);
  }
  let removed: THREE.BufferGeometry | null = null;
  if (keep.length) {
    removed = new THREE.BufferGeometry();
    removed.setAttribute('position', new THREE.BufferAttribute(d.a.positions, 3));
    removed.setAttribute('normal', new THREE.BufferAttribute(d.a.normals, 3));
    removed.setIndex(keep);
  }
  return {
    current,
    removed,
    addedRatio: nb ? added / nb : 0,
    removedRatio: ia.length ? keep.length / ia.length : 0,
  };
}
