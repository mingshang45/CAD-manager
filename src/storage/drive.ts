import { nameWithExt } from '../cad/formats';
import { idbDel, idbGet, idbSet } from './idb';
import type { CadFile, MetaData, MetaKind, MetaUsage, Storage } from '../types';

const SCOPE = 'https://www.googleapis.com/auth/drive';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const META_DIR = '_cadboard';
/** 快取放在 _cadboard 底下獨立的子資料夾，整個刪掉也不會影響白板 */
export const CACHE_DIR = 'cache';
export const CACHE_PREFIX = CACHE_DIR + '/';
/** 是不是快取檔。舊版把快取直接放在 _cadboard 裡（mesh-、thumb- 開頭），也一併認得 */
export const isCacheName = (name: string) => name.startsWith(CACHE_PREFIX) || /^(mesh|thumb)-/.test(name);

/** _cadboard 裡的檔案屬於哪一類 */
export function metaKind(name: string): MetaKind {
  if (isCacheName(name)) return 'cache';
  if (/^hist(idx)?-/.test(name)) return 'history';
  if (/^(note|shot|img)-/.test(name)) return 'images';
  return 'board';
}

function toTreeFile(f: DriveItem, parent: string): TreeFile {
  return {
    id: f.id,
    name: nameWithExt(f.name, f.mimeType),
    parent,
    size: Number(f.size ?? 0),
    modifiedTime: f.modifiedTime ?? '',
    version: f.md5Checksum ?? `${f.modifiedTime}-${f.size}`,
    modifiedBy: f.lastModifyingUser?.displayName,
    webUrl: f.webViewLink,
  };
}

function diffCount(before: Set<string>, after: CadFile[]): { added: number; removed: number } {
  const now = new Set(after.map((f) => f.id));
  let added = 0;
  let removed = 0;
  for (const id of now) if (!before.has(id)) added++;
  for (const id of before) if (!now.has(id)) removed++;
  return { added, removed };
}

export function emptyUsage(): MetaUsage {
  return { cache: { count: 0, bytes: 0 }, history: { count: 0, bytes: 0 }, images: { count: 0, bytes: 0 }, board: { count: 0, bytes: 0 } };
}
const TOKEN_KEY = 'cadboard.token';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const google: any;

let gisPromise: Promise<void> | null = null;
function loadGis(): Promise<void> {
  gisPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('無法載入 Google 登入元件，請檢查網路'));
    document.head.appendChild(s);
  });
  return gisPromise;
}

let token = '';
let tokenExp = 0;

export function hasSavedToken(): boolean {
  try {
    const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY) ?? 'null');
    return !!saved && saved.exp > Date.now() + 60_000;
  } catch {
    return false;
  }
}

async function getToken(clientId: string): Promise<string> {
  if (token && Date.now() < tokenExp - 60_000) return token;
  try {
    const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY) ?? 'null');
    if (saved && saved.exp > Date.now() + 60_000) {
      token = saved.token;
      tokenExp = saved.exp;
      return token;
    }
  } catch {
    /* ignore */
  }
  await loadGis();
  return new Promise<string>((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (r: { error?: string; error_description?: string; access_token: string; expires_in: number }) => {
        if (r.error) return reject(new Error(r.error_description || r.error));
        token = r.access_token;
        tokenExp = Date.now() + r.expires_in * 1000;
        sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token, exp: tokenExp }));
        resolve(token);
      },
      error_callback: (e: { type?: string; message?: string }) =>
        reject(
          new Error(
            e.type === 'popup_failed_to_open'
              ? 'Google 登入視窗被瀏覽器擋住了，請允許彈出視窗後再試一次'
              : e.type === 'popup_closed'
                ? '登入視窗已關閉'
                : e.message || '登入失敗',
          ),
        ),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

export function signOutDrive() {
  token = '';
  tokenExp = 0;
  sessionStorage.removeItem(TOKEN_KEY);
}

/** 從 Drive 資料夾連結或直接貼上的 ID 取出資料夾 ID */
export function parseFolderId(input: string): string | null {
  const s = input.trim();
  const m = s.match(/\/folders\/([\w-]{10,})/) ?? s.match(/[?&]id=([\w-]{10,})/);
  if (m) return m[1];
  return /^[\w-]{10,}$/.test(s) ? s : null;
}

export async function readWithProgress(
  resp: Response,
  total: number,
  onProgress?: (fraction: number) => void,
): Promise<ArrayBuffer> {
  if (!onProgress || !resp.body || !total) return resp.arrayBuffer();
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  const out = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out.buffer;
}

interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  md5Checksum?: string;
  parents?: string[];
  trashed?: boolean;
  webViewLink?: string;
  version?: string;
  lastModifyingUser?: { displayName?: string };
}

/** 一個資料夾在樹狀結構裡的位置：名稱和上一層 */
interface TreeFolder {
  name: string;
  parent: string;
}
/** 檔案清單裡的一個檔案（還沒算出完整路徑） */
interface TreeFile {
  id: string;
  name: string;
  parent: string;
  size: number;
  modifiedTime: string;
  version: string;
  modifiedBy?: string;
  webUrl?: string;
}
/** 存在這台電腦上的檔案清單 */
interface FileCache {
  v: 1;
  roots: string;
  /** 每個雲端硬碟的「變更紀錄」書籤：下次只要問這之後改了什麼 */
  tokens: Record<string, string>;
  metaFolderId: string | null;
  folders: [string, string, string][];
  files: TreeFile[];
  savedAt: string;
}
const FILE_FIELDS = 'id,name,mimeType,size,modifiedTime,md5Checksum,parents,trashed,webViewLink,lastModifyingUser(displayName)';
const USER_CORPUS = '~user';

export class DriveStorage implements Storage {
  kind = 'drive' as const;
  label = '';
  userName?: string;
  /** 主資料夾以外另外加入的來源；清單存在主資料夾的 _cadboard/sources.json，全團隊共用 */
  sources: { id: string; name: string; driveId?: string | null }[] = [];
  private sourcesLoaded = false;
  onProgress?: (found: number) => void;
  folders = new Map<string, string>();
  private driveId: string | null = null;
  private metaFolderId: string | null = null;
  private metaIds = new Map<string, string>();
  private metaSizes = new Map<string, number>();
  private metaFolderPromise: Promise<string> | null = null;
  private cacheFolderId: string | null = null;
  private cacheFolderPromise: Promise<string> | null = null;

  constructor(
    private clientId: string,
    public rootId: string,
  ) {}

  /** 登入並確認資料夾可讀 */
  async init(): Promise<void> {
    await getToken(this.clientId);
    const r = await this.req(`${API}/files/${this.rootId}?fields=name,driveId,mimeType&supportsAllDrives=true`);
    const j = await r.json();
    if (j.mimeType !== FOLDER_MIME) throw new Error('這個連結不是資料夾');
    this.label = j.name;
    this.driveId = j.driveId ?? null;
    try {
      const about = await (await this.req(`${API}/about?fields=user(displayName,emailAddress)`)).json();
      this.userName = about.user?.displayName || about.user?.emailAddress;
    } catch {
      /* 拿不到名字不影響使用，只是不會記錄作者 */
    }
  }

  private async req(url: string, init: RequestInit = {}, retry = true): Promise<Response> {
    const t = await getToken(this.clientId);
    const resp = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${t}` } });
    if (resp.status === 401 && retry) {
      signOutDrive();
      return this.req(url, init, false);
    }
    if (!resp.ok) {
      let msg = `Google Drive 錯誤 ${resp.status}`;
      try {
        const j = await resp.json();
        if (j.error?.message) msg += `：${j.error.message}`;
      } catch {
        /* ignore */
      }
      if (resp.status === 404) msg = '找不到資料夾，或這個帳號沒有存取權限';
      throw new Error(msg);
    }
    return resp;
  }

  private async query(q: string, fields: string): Promise<DriveItem[]> {
    const out: DriveItem[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q,
        fields: `nextPageToken,files(${fields})`,
        pageSize: '1000',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
      });
      // 所有來源都在同一個共用雲端硬碟時只查那一個；跨多個硬碟時查全部
      const drives = new Set([this.driveId, ...this.sources.map((s) => s.driveId ?? null)]);
      if (drives.size === 1 && this.driveId) {
        params.set('corpora', 'drive');
        params.set('driveId', this.driveId);
      } else if (drives.size > 1) {
        params.set('corpora', 'allDrives');
      }
      if (pageToken) params.set('pageToken', pageToken);
      const j = await (await this.req(`${API}/files?${params}`)).json();
      out.push(...(j.files ?? []));
      pageToken = j.nextPageToken;
    } while (pageToken);
    return out;
  }

  // ── 檔案清單
  // 第一次開啟時把整個資料夾樹掃一遍（慢），記在這台電腦上。
  // 之後開啟直接用記住的清單，再用 Drive 的「變更紀錄」只抓有變動的部分（快）。
  private treeFolders = new Map<string, TreeFolder>();
  private treeFiles = new Map<string, TreeFile>();
  private tokens: Record<string, string> = {};
  private treeRoots = '';
  /** 上一次 listFiles 是不是直接用記住的清單（是的話開啟後要在背景同步一次） */
  fromCache = false;

  private get cacheKey() {
    return 'files:' + this.rootId;
  }

  /** 來源資料夾：主資料夾，加上另外加入的 */
  private roots(): { id: string; path: string }[] {
    return this.sources.length
      ? [{ id: this.rootId, path: this.label }, ...this.sources.map((s) => ({ id: s.id, path: s.name }))]
      : [{ id: this.rootId, path: '' }];
  }
  private rootsSig() {
    return this.roots()
      .map((r) => `${r.id}=${r.path}`)
      .join('|');
  }

  async listFiles(): Promise<CadFile[]> {
    await this.loadSources();
    const cached = await idbGet<FileCache>(this.cacheKey);
    if (cached?.v === 1 && cached.roots === this.rootsSig() && Object.keys(cached.tokens).length) {
      this.treeFolders = new Map(cached.folders.map(([id, name, parent]) => [id, { name, parent }]));
      this.treeFiles = new Map(cached.files.map((f) => [f.id, f]));
      this.tokens = cached.tokens;
      this.treeRoots = cached.roots;
      if (cached.metaFolderId) this.metaFolderId = cached.metaFolderId;
      this.fromCache = true;
      return this.buildFiles();
    }
    this.fromCache = false;
    return this.fullScan();
  }

  /** 不管記住的清單，整個重新掃一遍 */
  async rescanFiles(): Promise<CadFile[]> {
    await this.loadSources();
    await idbDel(this.cacheKey);
    this.fromCache = false;
    return this.fullScan();
  }

  /**
   * 只抓上次之後有變動的檔案。來源資料夾換過、或書籤失效時，自動改成整個重新掃描。
   * 回傳最新的清單，以及這次新增、移除了幾個檔案。
   */
  async syncFiles(): Promise<{ files: CadFile[]; added: number; removed: number; changed: boolean }> {
    await this.loadSources();
    const beforeIds = new Set(this.buildFiles().map((f) => f.id));
    if (this.treeRoots !== this.rootsSig() || !Object.keys(this.tokens).length) {
      const files = await this.fullScan();
      return { files, ...diffCount(beforeIds, files), changed: true };
    }
    let changed = false;
    const newFolders: string[] = [];
    try {
      for (const [corpus, token] of Object.entries(this.tokens)) {
        let pageToken: string | undefined = token;
        while (pageToken) {
          const params = new URLSearchParams({
            pageToken,
            pageSize: '1000',
            supportsAllDrives: 'true',
            includeItemsFromAllDrives: 'true',
            includeRemoved: 'true',
            fields: `nextPageToken,newStartPageToken,changes(changeType,fileId,removed,file(${FILE_FIELDS}))`,
          });
          if (corpus !== USER_CORPUS) params.set('driveId', corpus);
          const j = await (await this.req(`${API}/changes?${params}`)).json();
          for (const ch of j.changes ?? []) if (this.applyChange(ch, newFolders)) changed = true;
          if (j.newStartPageToken) this.tokens[corpus] = j.newStartPageToken;
          pageToken = j.nextPageToken;
        }
      }
    } catch {
      // 書籤太舊或失效：退回完整掃描，結果一樣正確，只是比較慢
      const files = await this.fullScan();
      return { files, ...diffCount(beforeIds, files), changed: true };
    }
    // 從別處搬進來的資料夾，變更紀錄只會告訴我們資料夾本身，裡面的東西要另外讀
    if (newFolders.length) await this.scan(newFolders.map((id) => ({ id })));
    const files = this.buildFiles();
    if (changed) await this.saveCache();
    return { files, ...diffCount(beforeIds, files), changed };
  }

  /** 套用一筆變更。只理會在來源資料夾範圍內的東西；回傳有沒有改到清單 */
  private applyChange(
    ch: { changeType?: string; fileId: string; removed?: boolean; file?: DriveItem },
    newFolders: string[],
  ): boolean {
    if (ch.changeType && ch.changeType !== 'file') return false;
    const id = ch.fileId;
    const f = ch.file;
    const known = this.treeFolders.has(id) || this.treeFiles.has(id);
    if (ch.removed || !f || f.trashed) {
      this.treeFolders.delete(id);
      this.treeFiles.delete(id);
      return known;
    }
    const inTree = (p: string) => this.treeFolders.has(p) || this.roots().some((r) => r.id === p);
    const parent = f.parents?.find(inTree);
    if (f.mimeType === FOLDER_MIME && f.name === META_DIR && f.parents?.includes(this.rootId)) {
      this.metaFolderId = f.id;
      return false;
    }
    if (!parent) {
      // 搬到範圍外了
      this.treeFolders.delete(id);
      this.treeFiles.delete(id);
      return known;
    }
    if (f.mimeType === FOLDER_MIME) {
      if (!this.treeFolders.has(id)) newFolders.push(id);
      this.treeFolders.set(id, { name: f.name, parent });
    } else {
      this.treeFiles.set(id, toTreeFile(f, parent));
    }
    return true;
  }

  /** 從頭掃描所有來源資料夾 */
  private async fullScan(): Promise<CadFile[]> {
    // 先拿書籤再掃描：掃描期間有人改檔案的話，下次同步還是抓得到
    const corpora = new Set([this.driveId, ...this.sources.map((s) => s.driveId ?? null)].map((d) => d ?? USER_CORPUS));
    const tokens: Record<string, string> = {};
    await Promise.all(
      [...corpora].map(async (c) => {
        try {
          const params = new URLSearchParams({ supportsAllDrives: 'true' });
          if (c !== USER_CORPUS) params.set('driveId', c);
          const j = await (await this.req(`${API}/changes/startPageToken?${params}`)).json();
          if (j.startPageToken) tokens[c] = j.startPageToken;
        } catch {
          /* 拿不到書籤只是下次要重新掃描 */
        }
      }),
    );
    this.treeFolders = new Map();
    this.treeFiles = new Map();
    await this.scan(this.roots().map((r) => ({ id: r.id })));
    this.tokens = tokens;
    this.treeRoots = this.rootsSig();
    const files = this.buildFiles();
    await this.saveCache();
    return files;
  }

  /** 從這些資料夾往下一層一層讀，把讀到的資料夾和檔案放進樹裡 */
  private async scan(start: { id: string }[]): Promise<void> {
    let frontier = start;
    while (frontier.length) {
      const next: { id: string }[] = [];
      const chunks: { id: string }[][] = [];
      for (let i = 0; i < frontier.length; i += 25) chunks.push(frontier.slice(i, i + 25));
      let cursor = 0;
      // 同一層的資料夾分批同時查詢，團隊資料夾很大時快很多
      const worker = async () => {
        while (cursor < chunks.length) {
          const chunk = chunks[cursor++];
          const ids = new Set(chunk.map((f) => f.id));
          const q = `(${chunk.map((f) => `'${f.id}' in parents`).join(' or ')}) and trashed=false`;
          for (const f of await this.query(q, FILE_FIELDS)) {
            const parent = f.parents?.find((p) => ids.has(p)) ?? '';
            if (f.mimeType === FOLDER_MIME) {
              if (f.name === META_DIR && parent === this.rootId) {
                this.metaFolderId = f.id;
                continue;
              }
              this.treeFolders.set(f.id, { name: f.name, parent });
              next.push({ id: f.id });
            } else {
              this.treeFiles.set(f.id, toTreeFile(f, parent));
            }
          }
          this.onProgress?.(this.treeFiles.size);
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, chunks.length) }, worker));
      frontier = next;
    }
  }

  /** 由樹狀結構算出每個資料夾的路徑和檔案清單。接不回來源資料夾的（被搬走的）就丟掉 */
  private buildFiles(): CadFile[] {
    const rootPath = new Map(this.roots().map((r) => [r.id, r.path]));
    const pathOf = new Map<string, string | null>();
    const resolve = (id: string, depth = 0): string | null => {
      if (rootPath.has(id)) return rootPath.get(id)!;
      if (pathOf.has(id)) return pathOf.get(id)!;
      const f = this.treeFolders.get(id);
      if (!f || depth > 100) return null;
      const up = resolve(f.parent, depth + 1);
      const p = up === null ? null : up ? `${up}/${f.name}` : f.name;
      pathOf.set(id, p);
      return p;
    };
    this.folders = new Map([...rootPath]);
    for (const id of this.treeFolders.keys()) {
      const p = resolve(id);
      if (p === null) this.treeFolders.delete(id);
      else this.folders.set(id, p);
    }
    const out: CadFile[] = [];
    for (const f of this.treeFiles.values()) {
      const path = resolve(f.parent);
      if (path === null) {
        this.treeFiles.delete(f.id);
        continue;
      }
      out.push({
        id: f.id,
        name: f.name,
        path,
        size: f.size,
        modifiedTime: f.modifiedTime,
        version: f.version,
        modifiedBy: f.modifiedBy,
        webUrl: f.webUrl,
        folderId: f.parent,
      });
    }
    return out;
  }

  private saveCache(): Promise<void> {
    const doc: FileCache = {
      v: 1,
      roots: this.treeRoots,
      tokens: this.tokens,
      metaFolderId: this.metaFolderId,
      folders: [...this.treeFolders].map(([id, f]) => [id, f.name, f.parent]),
      files: [...this.treeFiles.values()],
      savedAt: new Date().toISOString(),
    };
    return idbSet(this.cacheKey, doc);
  }

  folderUrl(folderId: string): string {
    return `https://drive.google.com/drive/folders/${folderId}`;
  }

  private async loadSources(): Promise<void> {
    if (this.sourcesLoaded) return;
    this.sourcesLoaded = true;
    await this.listMeta();
    try {
      const buf = await this.readMeta('sources.json');
      const parsed = buf ? JSON.parse(new TextDecoder().decode(buf)) : [];
      if (Array.isArray(parsed)) this.sources = parsed;
    } catch {
      this.sources = [];
    }
  }

  private saveSources(): Promise<void> {
    return this.writeMeta('sources.json', JSON.stringify(this.sources), 'application/json');
  }

  async addSource(link: string): Promise<void> {
    const id = parseFolderId(link);
    if (!id) throw new Error('看不懂這個連結。請貼上 Google Drive 資料夾的網址。');
    if (id === this.rootId || this.sources.some((s) => s.id === id)) throw new Error('這個資料夾已經加入了');
    const j = await (await this.req(`${API}/files/${id}?fields=name,driveId,mimeType&supportsAllDrives=true`)).json();
    if (j.mimeType !== FOLDER_MIME) throw new Error('這個連結不是資料夾');
    let name: string = j.name;
    const taken = new Set([this.label, ...this.sources.map((s) => s.name)]);
    for (let n = 2; taken.has(name); n++) name = `${j.name} (${n})`;
    this.sources = [...this.sources, { id, name, driveId: j.driveId ?? null }];
    await this.saveSources();
  }

  async removeSource(id: string): Promise<void> {
    this.sources = this.sources.filter((s) => s.id !== id);
    await this.saveSources();
  }

  private async findMetaFolder(): Promise<string | null> {
    if (this.metaFolderId) return this.metaFolderId;
    const found = await this.query(
      `'${this.rootId}' in parents and name='${META_DIR}' and mimeType='${FOLDER_MIME}' and trashed=false`,
      'id,name,mimeType',
    );
    this.metaFolderId = found[0]?.id ?? null;
    return this.metaFolderId;
  }

  private async createFolder(name: string, parent: string): Promise<string> {
    const r = await this.req(`${API}/files?supportsAllDrives=true&fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parent] }),
    });
    return (await r.json()).id as string;
  }

  /** 取得 _cadboard 資料夾，沒有就建立。同時有好幾個寫入時只會建立一次 */
  private ensureMetaFolder(): Promise<string> {
    this.metaFolderPromise ??= (async () => {
      const found = await this.findMetaFolder();
      if (found) return found;
      this.metaFolderId = await this.createFolder(META_DIR, this.rootId);
      return this.metaFolderId;
    })();
    this.metaFolderPromise.catch(() => (this.metaFolderPromise = null));
    return this.metaFolderPromise;
  }

  private ensureCacheFolder(): Promise<string> {
    this.cacheFolderPromise ??= (async () => {
      const meta = await this.ensureMetaFolder();
      if (this.cacheFolderId) return this.cacheFolderId;
      const found = await this.query(`'${meta}' in parents and name='${CACHE_DIR}' and mimeType='${FOLDER_MIME}' and trashed=false`, 'id,name,mimeType');
      this.cacheFolderId = found[0]?.id ?? (await this.createFolder(CACHE_DIR, meta));
      return this.cacheFolderId;
    })();
    this.cacheFolderPromise.catch(() => (this.cacheFolderPromise = null));
    return this.cacheFolderPromise;
  }

  async listMeta(): Promise<Set<string>> {
    this.metaIds.clear();
    this.metaSizes.clear();
    this.cacheFolderId = null;
    this.cacheFolderPromise = null;
    const folder = await this.findMetaFolder();
    if (folder) {
      for (const f of await this.query(`'${folder}' in parents and trashed=false`, 'id,name,mimeType,size')) {
        if (f.mimeType === FOLDER_MIME) {
          if (f.name === CACHE_DIR) this.cacheFolderId = f.id;
          continue;
        }
        if (!this.metaIds.has(f.name)) {
          this.metaIds.set(f.name, f.id);
          this.metaSizes.set(f.name, Number(f.size ?? 0));
        }
      }
      if (this.cacheFolderId) {
        for (const f of await this.query(`'${this.cacheFolderId}' in parents and trashed=false`, 'id,name,mimeType,size')) {
          const name = CACHE_PREFIX + f.name;
          if (!this.metaIds.has(name)) {
            this.metaIds.set(name, f.id);
            this.metaSizes.set(name, Number(f.size ?? 0));
          }
        }
      }
    }
    return new Set(this.metaIds.keys());
  }

  async readMeta(name: string): Promise<ArrayBuffer | null> {
    const id = this.metaIds.get(name);
    if (!id) return null;
    const r = await this.req(`${API}/files/${id}?alt=media&supportsAllDrives=true`);
    return r.arrayBuffer();
  }

  async writeMeta(name: string, data: MetaData, mime: string): Promise<void> {
    const cache = name.startsWith(CACHE_PREFIX);
    const folder = cache ? await this.ensureCacheFolder() : await this.ensureMetaFolder();
    const leaf = cache ? name.slice(CACHE_PREFIX.length) : name;
    const size = typeof data === 'string' ? data.length : data.size;
    const existing = this.metaIds.get(name);
    if (existing) {
      await this.req(`${UPLOAD}/files/${existing}?uploadType=media&supportsAllDrives=true`, {
        method: 'PATCH',
        headers: { 'Content-Type': mime },
        body: data,
      });
      this.metaSizes.set(name, size);
      return;
    }
    const boundary = 'cadboard' + Math.random().toString(36).slice(2);
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify({ name: leaf, parents: [folder] }),
      `\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
      data,
      `\r\n--${boundary}--`,
    ]);
    const r = await this.req(`${UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    this.metaIds.set(name, (await r.json()).id);
    this.metaSizes.set(name, size);
  }

  async cacheUsage(): Promise<{ count: number; bytes: number }> {
    let count = 0;
    let bytes = 0;
    for (const name of this.metaIds.keys()) {
      if (!isCacheName(name)) continue;
      count++;
      bytes += this.metaSizes.get(name) ?? 0;
    }
    return { count, bytes };
  }

  async usage(): Promise<MetaUsage> {
    const u = emptyUsage();
    for (const name of this.metaIds.keys()) {
      const k = u[metaKind(name)];
      k.count++;
      k.bytes += this.metaSizes.get(name) ?? 0;
    }
    return u;
  }

  async removeMeta(name: string): Promise<void> {
    let id = this.metaIds.get(name);
    if (!id) {
      await this.metaStamp(name); // 順便查出檔案 ID
      id = this.metaIds.get(name);
    }
    if (!id) return;
    await this.req(`${API}/files/${id}?supportsAllDrives=true`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    });
    this.metaIds.delete(name);
    this.metaSizes.delete(name);
  }

  /** 把快取移到 Drive 的垃圾桶（30 天內可以還原） */
  async clearCache(): Promise<number> {
    const trash = (id: string) =>
      this.req(`${API}/files/${id}?supportsAllDrives=true`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      });
    const names = [...this.metaIds.keys()].filter(isCacheName);
    // cache 子資料夾整個丟掉最快；舊版直接放在 _cadboard 裡的快取檔則要一個一個丟
    if (this.cacheFolderId) await trash(this.cacheFolderId);
    this.cacheFolderId = null;
    this.cacheFolderPromise = null;
    for (const name of names) {
      if (!name.startsWith(CACHE_PREFIX)) await trash(this.metaIds.get(name)!);
      this.metaIds.delete(name);
      this.metaSizes.delete(name);
    }
    return names.length;
  }

  async metaStamp(name: string): Promise<string | null> {
    const folder = await this.findMetaFolder();
    if (!folder) return null;
    // 用內容的 md5 當戳記。Drive 的 version 欄位在上傳後還會因為伺服器端的處理自己往上加，
    // 拿它來比對會誤判成「被別人改過」。
    const found = await this.query(`'${folder}' in parents and name='${name}' and trashed=false`, 'id,name,mimeType,md5Checksum,modifiedTime');
    if (!found.length) return null;
    this.metaIds.set(name, found[0].id);
    return found[0].md5Checksum ?? found[0].modifiedTime ?? null;
  }

  async download(file: CadFile, onProgress?: (fraction: number) => void): Promise<ArrayBuffer> {
    const r = await this.req(`${API}/files/${file.id}?alt=media&supportsAllDrives=true`);
    return readWithProgress(r, file.size, onProgress);
  }
}
