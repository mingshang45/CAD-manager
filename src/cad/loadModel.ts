import * as THREE from 'three';
import { CACHE_PREFIX } from '../storage/drive';
import type { CadFile, Storage } from '../types';
import { cacheTag, extOf, fileKey, OCCT_EXT } from './formats';
import { decodeMesh, encodeMesh, type MeshData } from './meshdata';
import { flattenObject } from './three-utils';

export type LoadStage = 'cache' | 'download' | 'convert';
export type LoadProgress = (stage: LoadStage, fraction: number) => void;

const memory = new Map<string, MeshData>();
const MEMORY_LIMIT = 4;

// 兩個轉換程序：一個在背景慢慢產生卡片預覽圖，另一個專門處理使用者正在等的檔案，
// 這樣開啟 3D 預覽時不必排在預覽圖後面。
type Lane = 'background' | 'interactive';
const workers: Partial<Record<Lane, Worker>> = {};
let seq = 0;
const pending = new Map<number, { lane: Lane; resolve: (m: MeshData) => void; reject: (e: Error) => void }>();

/** 檔案越大，網格切得越粗：轉換快很多，看整體外形和比較差異仍然夠用 */
function qualityFor(size: number): 0 | 1 | 2 {
  if (size > 60 * 1024 * 1024) return 2;
  if (size > 15 * 1024 * 1024) return 1;
  return 0;
}

function convertWithOcct(ext: string, buffer: ArrayBuffer, lane: Lane): Promise<MeshData> {
  let worker = workers[lane];
  if (!worker) {
    worker = new Worker(new URL('./occt.worker.ts', import.meta.url), { type: 'module' });
    workers[lane] = worker;
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.resolve(e.data.mesh);
      else p.reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      for (const [id, p] of pending) {
        if (p.lane !== lane) continue;
        p.reject(new Error(e.message || '轉換程序發生錯誤（檔案可能太大，瀏覽器記憶體不足）'));
        pending.delete(id);
      }
      workers[lane]?.terminate();
      delete workers[lane];
    };
  }
  const id = ++seq;
  const quality = qualityFor(buffer.byteLength);
  return new Promise((resolve, reject) => {
    pending.set(id, { lane, resolve, reject });
    worker.postMessage({ id, ext, buffer, quality }, [buffer]);
  });
}

// Rhino 檔用自己的讀取程式（見 rhino.worker.ts），同樣放在背景執行緒
let rhinoWorker: Worker | null = null;
const rhinoPending = new Map<number, { resolve: (m: MeshData) => void; reject: (e: Error) => void }>();

function convertWithRhino(buffer: ArrayBuffer): Promise<MeshData> {
  if (!rhinoWorker) {
    rhinoWorker = new Worker(new URL('./rhino.worker.ts', import.meta.url), { type: 'module' });
    rhinoWorker.onmessage = (e) => {
      const p = rhinoPending.get(e.data.id);
      if (!p) return;
      rhinoPending.delete(e.data.id);
      if (e.data.ok) p.resolve(e.data.mesh);
      else p.reject(new Error(e.data.error));
    };
    rhinoWorker.onerror = (e) => {
      for (const p of rhinoPending.values()) p.reject(new Error(e.message || '讀取 Rhino 檔時發生錯誤（檔案可能太大，瀏覽器記憶體不足）'));
      rhinoPending.clear();
      rhinoWorker?.terminate();
      rhinoWorker = null;
    };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    rhinoPending.set(id, { resolve, reject });
    rhinoWorker!.postMessage({ id, buffer }, [buffer]);
  });
}

async function convertWithThree(ext: string, buffer: ArrayBuffer): Promise<MeshData> {
  let obj: THREE.Object3D;
  if (ext === 'stl') {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
    obj = new THREE.Mesh(new STLLoader().parse(buffer));
  } else if (ext === 'ply') {
    const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js');
    obj = new THREE.Mesh(new PLYLoader().parse(buffer));
  } else if (ext === 'obj') {
    const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
    obj = new OBJLoader().parse(new TextDecoder().decode(buffer));
  } else if (ext === 'glb') {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    obj = (await new GLTFLoader().parseAsync(buffer, '')).scene;
  } else if (ext === '3mf') {
    const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js');
    obj = new ThreeMFLoader().parse(buffer);
  } else {
    throw new Error(`.${ext} 無法在瀏覽器預覽`);
  }
  return flattenObject(obj);
}

/**
 * 取得檔案的三角網格。依序嘗試：記憶體 → _cadboard 裡的快取 → 下載原檔並轉換。
 * 轉換結果會寫回快取，之後任何人開同一版都不必再等。
 */
/** 把「下載」和「轉換」兩個階段換算成一條 0~1 的總進度 */
export function overallProgress(stage: LoadStage, fraction: number): number {
  if (stage === 'download') return fraction * 0.3;
  if (stage === 'convert') return 0.3 + fraction * 0.7;
  return 0.5;
}

// 轉換程式不會回報進度，只能用「這台電腦過去每 MB 花多久」來估計
const RATE_KEY = 'cadboard.convMsPerMB';
const convRate = () => Number(localStorage.getItem(RATE_KEY)) || 700;

interface Inflight {
  promise: Promise<MeshData>;
  listeners: Set<LoadProgress>;
  last?: [LoadStage, number];
}
const running = new Map<string, Inflight>();

/**
 * 取得檔案的三角網格。依序嘗試：記憶體 → _cadboard 裡的快取 → 下載原檔並轉換。
 * 轉換結果會寫回快取，之後任何人開同一版都不必再等。
 * 同一個檔案同時被要求兩次（例如卡片預覽圖和 3D 檢視）時只會做一次，兩邊都收得到進度。
 */
export function getMeshData(
  storage: Storage,
  metaNames: Set<string>,
  file: CadFile,
  onProgress?: LoadProgress,
  lane: 'background' | 'interactive' = 'background',
): Promise<MeshData> {
  const key = fileKey(file);
  const hit = memory.get(key);
  if (hit) {
    memory.delete(key);
    memory.set(key, hit);
    return Promise.resolve(hit);
  }
  const existing = running.get(key);
  if (existing) {
    if (onProgress) {
      existing.listeners.add(onProgress);
      if (existing.last) onProgress(...existing.last);
    }
    return existing.promise;
  }

  const entry: Inflight = { promise: null as unknown as Promise<MeshData>, listeners: new Set(onProgress ? [onProgress] : []) };
  const emit: LoadProgress = (stage, fraction) => {
    entry.last = [stage, fraction];
    for (const l of entry.listeners) l(stage, fraction);
  };

  entry.promise = (async () => {
    // 新的快取放在 cache 子資料夾；舊版直接放在 _cadboard 裡的也還讀得到
    const legacyName = `mesh-${cacheTag(file)}${key}.bin`;
    const cacheName = CACHE_PREFIX + legacyName;
    const readName = metaNames.has(cacheName) ? cacheName : metaNames.has(legacyName) ? legacyName : null;
    let mesh: MeshData | null = null;
    if (readName) {
      emit('cache', 0);
      try {
        const buf = await storage.readMeta(readName);
        if (buf) mesh = await decodeMesh(buf);
      } catch {
        mesh = null;
      }
    }
    if (!mesh) {
      emit('download', 0);
      const buffer = await storage.download(file, (f) => emit('download', f));
      emit('convert', 0);
      const ext = extOf(file.name);
      const useOcct = OCCT_EXT.includes(ext);
      const mb = Math.max(buffer.byteLength / 1e6, 0.1);
      const expected = Math.max(1500, mb * convRate());
      const t0 = performance.now();
      // 估計進度：預估時間內線性走到 90%，超過之後越走越慢，永遠不會自己到 100%
      const timer = setInterval(() => {
        const x = (performance.now() - t0) / expected;
        emit('convert', x < 1 ? x * 0.9 : 0.9 + 0.09 * (1 - 1 / (1 + (x - 1) * 2)));
      }, 400);
      try {
        mesh = useOcct ? await convertWithOcct(ext, buffer, lane) : ext === '3dm' ? await convertWithRhino(buffer) : await convertWithThree(ext, buffer);
      } finally {
        clearInterval(timer);
      }
      if (useOcct && mb > 2) {
        // 記住這次的實際速度，下次估得更準
        const measured = (performance.now() - t0) / mb;
        localStorage.setItem(RATE_KEY, String(Math.round(convRate() * 0.4 + measured * 0.6)));
      }
      // 寫快取失敗（例如只有檢視權限）不影響顯示
      const result = mesh;
      encodeMesh(result)
        .then((blob) => storage.writeMeta(cacheName, blob, 'application/octet-stream'))
        .then(() => metaNames.add(cacheName))
        .catch(() => {});
    }
    memory.set(key, mesh);
    while (memory.size > MEMORY_LIMIT) memory.delete(memory.keys().next().value!);
    return mesh;
  })();
  running.set(key, entry);
  entry.promise.then(
    () => running.delete(key),
    () => running.delete(key),
  );
  return entry.promise;
}
