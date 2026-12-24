import type { CadFile } from '../types';

/** 透過 OpenCascade (WASM) 轉換的格式 */
export const OCCT_EXT = ['step', 'stp', 'iges', 'igs', 'brep'];
/** three.js 可直接讀的格式 */
export const MESH_EXT = ['3dm', 'stl', 'obj', 'glb', 'ply', '3mf'];
/** 封閉的原生格式：列在白板上，但無法在瀏覽器預覽 */
export const NATIVE_EXT = [
  'sldprt', 'sldasm', 'slddrw', 'f3d', 'f3z', 'ipt', 'iam', 'x_t', 'x_b', 'sat',
  'catpart', 'catproduct', 'prt', 'asm', 'dwg', 'dxf', 'fbx', 'skp', 'blend',
];

export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];

const ALL = new Set([...OCCT_EXT, ...MESH_EXT, ...NATIVE_EXT]);
const PREVIEW_RANK = new Map<string, number>([
  ...OCCT_EXT.map((e, i) => [e, i] as [string, number]),
  ...MESH_EXT.map((e, i) => [e, 10 + i] as [string, number]),
]);

export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i + 1).toLowerCase();
}

const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'model/stl': 'stl',
  'application/sla': 'stl',
  'model/step': 'step',
  'model/gltf-binary': 'glb',
  'application/zip': 'zip',
  'application/vnd.google-apps.document': 'gdoc',
  'application/vnd.google-apps.spreadsheet': 'gsheet',
  'application/vnd.google-apps.presentation': 'gslides',
};
const KNOWN_EXT = new Set([...OCCT_EXT, ...MESH_EXT, ...NATIVE_EXT, ...IMAGE_EXT, ...Object.values(MIME_EXT)]);

/**
 * 雲端硬碟上有些檔名沒有副檔名（例如手機上傳的照片），
 * 這時依檔案的 MIME 類型補上，網站才知道它是圖片、能當封面
 */
export function nameWithExt(name: string, mime?: string): string {
  if (KNOWN_EXT.has(extOf(name)) || !mime) return name;
  const ext = MIME_EXT[mime] ?? (mime.startsWith('image/') ? mime.slice(6).replace(/^x-/, '') : '');
  return ext ? `${name}.${ext}` : name;
}

export function baseOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i < 0 ? name : name.slice(0, i);
}

export const isCad = (name: string) => ALL.has(extOf(name));
export const isPreviewable = (name: string) => PREVIEW_RANK.has(extOf(name));
export const isImage = (name: string) => IMAGE_EXT.includes(extOf(name));

/** 可以拿來當卡片封面的檔案：優先用可 3D 預覽的，其次是圖片 */
export function pickCoverFile(files: CadFile[]): CadFile | null {
  return pickPreviewFile(files) ?? files.find((f) => isImage(f.name)) ?? null;
}

// 轉換失敗過的檔案（記在瀏覽器裡），之後挑預覽檔時會避開，改用同名的其他格式
const FAILED_KEY = 'cadboard.failed';
const failed = new Set<string>();
try {
  for (const k of JSON.parse(globalThis.localStorage?.getItem(FAILED_KEY) ?? '[]')) failed.add(k);
} catch {
  /* 讀不到就當作沒有 */
}

export function markFailed(file: CadFile) {
  failed.add(fileKey(file));
  try {
    localStorage.setItem(FAILED_KEY, JSON.stringify([...failed].slice(-400)));
  } catch {
    /* 存不了不影響使用 */
  }
}

export const hasFailed = (file: CadFile) => failed.has(fileKey(file));

/** 快取檔名的版本標記：某種格式的讀取方式改了，舊快取就不能再用 */
export const cacheTag = (file: CadFile) => (extOf(file.name) === '3dm' ? 'r2-' : '');

/** 超過這個大小的 STEP 在瀏覽器裡多半轉不動，有同名的網格格式（例如 .3dm）就優先用它 */
const HUGE_STEP = 80 * 1024 * 1024;

/** 一張卡片可能含多個同名不同格式的檔案，挑最適合預覽的那個 */
export function pickPreviewFile(files: CadFile[]): CadFile | null {
  const candidates = files.filter((f) => PREVIEW_RANK.has(extOf(f.name)));
  const usable = candidates.filter((f) => !failed.has(fileKey(f)));
  const pool = usable.length ? usable : candidates;
  let best: CadFile | null = null;
  let bestRank = Infinity;
  for (const f of pool) {
    const r = PREVIEW_RANK.get(extOf(f.name))!;
    if (r < bestRank) {
      best = f;
      bestRank = r;
    }
  }
  if (best && OCCT_EXT.includes(extOf(best.name)) && best.size > HUGE_STEP) {
    const lighter = pool.find((f) => MESH_EXT.includes(extOf(f.name)));
    if (lighter) return lighter;
  }
  return best;
}

export function formatSize(bytes: number): string {
  if (bytes >= 1e9) return (bytes / 1e9).toFixed(1) + ' GB';
  if (bytes >= 1e6) return (bytes / 1e6).toFixed(1) + ' MB';
  if (bytes >= 1e3) return Math.round(bytes / 1e3) + ' KB';
  return bytes + ' B';
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 由檔案 ID 與內容版本算出的短雜湊，用來命名快取檔 */
export function fileKey(file: CadFile): string {
  const str = file.id + '|' + file.version;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}
