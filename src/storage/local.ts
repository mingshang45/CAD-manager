import type { CadFile, MetaData, Storage } from '../types';
import { CACHE_DIR, CACHE_PREFIX, emptyUsage, isCacheName, META_DIR, metaKind } from './drive';

// File System Access API 的型別在 TypeScript 內建定義中還不完整
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DirHandle = any;

export const localFolderSupported = () => 'showDirectoryPicker' in window;

export async function pickLocalFolder(): Promise<LocalStorage> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const root = await (window as any).showDirectoryPicker({ mode: 'readwrite' });
  return new LocalStorage(root);
}

/** 本機資料夾（也適用於 Google Drive 電腦版同步出來的資料夾） */
export class LocalStorage implements Storage {
  kind = 'local' as const;
  label: string;
  private handles = new Map<string, FileSystemFileHandle>();
  folders = new Map<string, string>();
  onProgress?: (found: number) => void;

  constructor(private root: DirHandle) {
    this.label = root.name;
  }

  async listFiles(): Promise<CadFile[]> {
    this.handles.clear();
    this.folders = new Map();
    const out: CadFile[] = [];
    const walk = async (dir: DirHandle, path: string) => {
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === 'directory') {
          if (name === META_DIR && path === '') continue;
          if (name.startsWith('.')) continue;
          const sub = path ? `${path}/${name}` : name;
          this.folders.set(sub, sub);
          await walk(handle, sub);
        } else if (!name.startsWith('.') && !name.startsWith('~$') && name.toLowerCase() !== 'desktop.ini') {
          const file: File = await handle.getFile();
          const id = path ? `${path}/${name}` : name;
          this.handles.set(id, handle);
          out.push({
            id,
            name,
            path,
            size: file.size,
            modifiedTime: new Date(file.lastModified).toISOString(),
            version: `${file.lastModified}-${file.size}`,
            folderId: path,
          });
          if (out.length % 50 === 0) this.onProgress?.(out.length);
        }
      }
    };
    await walk(this.root, '');
    return out;
  }

  async download(file: CadFile, onProgress?: (fraction: number) => void): Promise<ArrayBuffer> {
    const h = this.handles.get(file.id);
    if (!h) throw new Error('找不到檔案：' + file.name);
    const buf = await (await h.getFile()).arrayBuffer();
    onProgress?.(1);
    return buf;
  }

  private async metaDir(create: boolean): Promise<DirHandle | null> {
    try {
      return await this.root.getDirectoryHandle(META_DIR, { create });
    } catch (e) {
      if (create) throw e;
      return null;
    }
  }

  /** 依檔名決定放在 _cadboard 還是它底下的 cache 子資料夾 */
  private async dirFor(name: string, create: boolean): Promise<{ dir: DirHandle | null; leaf: string }> {
    const meta = await this.metaDir(create);
    if (!meta || !name.startsWith(CACHE_PREFIX)) return { dir: meta, leaf: name };
    try {
      return { dir: await meta.getDirectoryHandle(CACHE_DIR, { create }), leaf: name.slice(CACHE_PREFIX.length) };
    } catch (e) {
      if (create) throw e;
      return { dir: null, leaf: name };
    }
  }

  private async entries(): Promise<{ name: string; size: number }[]> {
    const out: { name: string; size: number }[] = [];
    const meta = await this.metaDir(false);
    if (!meta) return out;
    for await (const [name, handle] of meta.entries()) {
      if (handle.kind === 'file') {
        out.push({ name, size: (await handle.getFile()).size });
      } else if (name === CACHE_DIR) {
        for await (const [leaf, h] of handle.entries()) {
          if (h.kind === 'file') out.push({ name: CACHE_PREFIX + leaf, size: (await h.getFile()).size });
        }
      }
    }
    return out;
  }

  async listMeta(): Promise<Set<string>> {
    return new Set((await this.entries()).map((e) => e.name));
  }

  private async metaFile(name: string): Promise<File | null> {
    const { dir, leaf } = await this.dirFor(name, false);
    if (!dir) return null;
    try {
      return await (await dir.getFileHandle(leaf)).getFile();
    } catch {
      return null;
    }
  }

  async readMeta(name: string): Promise<ArrayBuffer | null> {
    return (await this.metaFile(name))?.arrayBuffer() ?? null;
  }

  async writeMeta(name: string, data: MetaData): Promise<void> {
    const { dir, leaf } = await this.dirFor(name, true);
    const handle = await dir.getFileHandle(leaf, { create: true });
    const w = await handle.createWritable();
    await w.write(data);
    await w.close();
  }

  async cacheUsage(): Promise<{ count: number; bytes: number }> {
    const list = (await this.entries()).filter((e) => isCacheName(e.name));
    return { count: list.length, bytes: list.reduce((n, e) => n + e.size, 0) };
  }

  async usage() {
    const u = emptyUsage();
    for (const e of await this.entries()) {
      const k = u[metaKind(e.name)];
      k.count++;
      k.bytes += e.size;
    }
    return u;
  }

  async removeMeta(name: string): Promise<void> {
    const { dir, leaf } = await this.dirFor(name, false);
    await dir?.removeEntry(leaf).catch(() => {});
  }

  async clearCache(): Promise<number> {
    const list = (await this.entries()).filter((e) => isCacheName(e.name));
    const meta = await this.metaDir(false);
    if (!meta) return 0;
    try {
      await meta.removeEntry(CACHE_DIR, { recursive: true });
    } catch {
      /* 本來就沒有 cache 子資料夾 */
    }
    for (const e of list) if (!e.name.startsWith(CACHE_PREFIX)) await meta.removeEntry(e.name).catch(() => {});
    return list.length;
  }

  async metaStamp(name: string): Promise<string | null> {
    const f = await this.metaFile(name);
    return f ? String(f.lastModified) : null;
  }
}
