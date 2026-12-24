import type { CadFile, MetaData, Storage } from '../types';
import { emptyUsage, isCacheName, metaKind, readWithProgress } from './drive';

const BOARD_KEY = 'cadboard.demo.board';
const base = import.meta.env.BASE_URL + 'demo/';

/** 內建示範資料：檔案由網站本身提供，白板存在瀏覽器裡 */
export class DemoStorage implements Storage {
  kind = 'demo' as const;
  label = '示範專案';
  userName = '示範使用者';
  private meta = new Map<string, ArrayBuffer>();
  folders = new Map<string, string>();

  async listFiles(): Promise<CadFile[]> {
    const r = await fetch(base + 'manifest.json');
    if (!r.ok) throw new Error('示範資料不存在，請先執行 npm run demo');
    const list = (await r.json()) as CadFile[];
    this.folders = new Map();
    for (const f of list) {
      f.folderId = f.path;
      const parts = f.path ? f.path.split('/') : [];
      for (let i = 1; i <= parts.length; i++) {
        const p = parts.slice(0, i).join('/');
        this.folders.set(p, p);
      }
    }
    return list;
  }

  async download(file: CadFile, onProgress?: (fraction: number) => void): Promise<ArrayBuffer> {
    const r = await fetch(base + encodeURIComponent(file.id));
    if (!r.ok) throw new Error('下載失敗：' + file.name);
    return readWithProgress(r, file.size, onProgress);
  }

  async listMeta(): Promise<Set<string>> {
    const names = new Set(this.meta.keys());
    if (localStorage.getItem(BOARD_KEY)) names.add('board.json');
    return names;
  }

  async readMeta(name: string): Promise<ArrayBuffer | null> {
    if (name === 'board.json') {
      const s = localStorage.getItem(BOARD_KEY);
      return s ? new TextEncoder().encode(s).buffer : null;
    }
    return this.meta.get(name) ?? null;
  }

  async writeMeta(name: string, data: MetaData): Promise<void> {
    if (name === 'board.json' && typeof data === 'string') {
      localStorage.setItem(BOARD_KEY, data);
      return;
    }
    this.meta.set(name, typeof data === 'string' ? new TextEncoder().encode(data).buffer : await data.arrayBuffer());
  }

  async cacheUsage(): Promise<{ count: number; bytes: number }> {
    const list = [...this.meta.entries()].filter(([name]) => isCacheName(name));
    return { count: list.length, bytes: list.reduce((n, [, buf]) => n + buf.byteLength, 0) };
  }

  async usage() {
    const u = emptyUsage();
    for (const [name, buf] of this.meta) {
      const k = u[metaKind(name)];
      k.count++;
      k.bytes += buf.byteLength;
    }
    return u;
  }

  async removeMeta(name: string): Promise<void> {
    this.meta.delete(name);
  }

  async clearCache(): Promise<number> {
    const names = [...this.meta.keys()].filter(isCacheName);
    for (const name of names) this.meta.delete(name);
    return names.length;
  }

  async metaStamp(): Promise<string | null> {
    return null;
  }
}

export function resetDemoBoard() {
  localStorage.removeItem(BOARD_KEY);
}
