import { addEdge, type Connection, type EdgeChangeset, type NodeChangeset } from '@xyflow/react';
import { create } from 'zustand';
import { computeSnap, rectOf, type Guides } from './board/guides';
import { isPreviewable, markFailed, pickPreviewFile } from './cad/formats';
import { isCacheName } from './storage/drive';
import { thinHistory } from './board/historyThin';
import { addFilesToBoard, bottomOf, CARD_H, CARD_W, makeEdge, styleEdge, uid } from './board/layout';
import type {
  MetaUsage,
  BoardFile,
  BoardNode,
  CadFile,
  CardData,
  BlankNode,
  CardNode,
  EdgeData,
  FolderData,
  FolderNode,
  Storage,
  TagDef,
  VersionEdge,
} from './types';

export interface ThumbJob {
  state: 'queued' | 'loading' | 'error';
  text?: string;
  /** 0~1；轉換階段是估計值 */
  progress?: number;
}

export interface ViewerRequest {
  /** 檔案 ID。單一預覽時只有 a；比較時 a 是舊版、b 是新版 */
  a: string;
  b?: string;
  /** 截圖標註要存到哪張卡片上 */
  target?: string;
}

/** 使用者拖了一個資料夾進來，等他選要變成一張版本卡片還是每個檔案各一張 */
export interface FolderDrop {
  folder: { id: string; path: string; name: string };
  ids: string[];
  pos?: { x: number; y: number };
}

export interface AnnotateRequest {
  image: Blob;
  title: string;
  onSave: (png: Blob) => void | Promise<void>;
}

/** 要使用者輸入一段文字的小視窗。onSubmit 丟出錯誤時，訊息會直接顯示在視窗裡 */
export interface AskRequest {
  title: string;
  hint?: string;
  placeholder?: string;
  initial?: string;
  confirmText?: string;
  workingText?: string;
  onSubmit: (value: string) => void | Promise<void>;
}

/** 編輯紀錄裡的一筆：某個時間點的白板快照 */
export interface HistEntry {
  name: string;
  at: string;
  by?: string;
  cards: number;
  others: number;
}

/** 正在檢視某一筆歷史版本（唯讀） */
export interface PreviewState {
  entry: HistEntry;
  stash: { nodes: BoardNode[]; edges: VersionEdge[]; bg: string };
  /** 這個版本有、目前沒有的東西 */
  missing: string[];
  /** 目前有、這個版本沒有的東西 */
  extra: string[];
  /** 兩邊都有但說明文字不同 */
  changed: string[];
}

export const DEFAULT_BG = '#e6e6e6';
/** 新的版本卡片預設會貼上的標籤 */
const VERSION_TAG: TagDef = { id: 'version', name: '版本', color: '#6366f1' };
/** 拖資料夾進來變成卡片時，預設貼上的標籤，外框也用同一個顏色 */
const FOLDER_TAG: TagDef = { id: 'folder', name: '資料夾', color: '#eaa034' };

export interface BoardInfo {
  id: string;
  name: string;
}

/** 第一張白板沿用舊檔名 board.json，其餘各自一個檔 */
const boardFile = (id: string) => (id === 'main' ? 'board.json' : `board-${id}.json`);
const DEFAULT_BOARDS: BoardInfo[] = [{ id: 'main', name: '主白板' }];

interface State {
  storage: Storage | null;
  boards: BoardInfo[];
  boardId: string;
  bg: string;
  /** 這張白板定義的標籤 */
  tags: TagDef[];
  history: HistEntry[] | null;
  historyOpen: boolean;
  preview: PreviewState | null;
  helpOpen: boolean;
  files: Record<string, CadFile>;
  metaNames: Set<string>;
  nodes: BoardNode[];
  edges: VersionEdge[];
  busy: string | null;
  error: string | null;
  saveState: 'saved' | 'dirty' | 'saving' | 'error';
  saveError: string;
  stamp: string | null;
  viewer: ViewerRequest | null;
  /** 3D 檢視器縮小成角落的小方塊，讓使用者邊等載入邊做別的事 */
  viewerMin: boolean;
  /** 縮小到右下角、在背景繼續載入的 3D 檢視 */
  tray: ViewerRequest[];
  /** 要求左側檔案區跳到某個資料夾（並標出某個檔案） */
  browseTo: { path: string; fileId?: string; n: number } | null;
  /** 拖曳時顯示的對齊輔助線 */
  guides: Guides | null;
  /** 每次有檔案轉換失敗就加一，讓畫面重新挑選預覽用的檔案 */
  failTick: number;
  /** 快取目前佔多少空間；null 表示還沒算 */
  cacheInfo: { count: number; bytes: number } | null;
  /** _cadboard 裡各類檔案佔的空間，顯示在左下角 */
  usageInfo: MetaUsage | null;
  annotate: AnnotateRequest | null;
  ask: AskRequest | null;
  folderDrop: FolderDrop | null;
  lightbox: string | null;
  pickCompareFrom: string | null;
  search: string;
  zUp: boolean;
  thumbs: Record<string, string>;
  jobs: Record<string, ThumbJob>;
  notice: string | null;

  open: (storage: Storage) => Promise<void>;
  close: () => void;
  /** quiet：背景同步，不擋畫面也不報錯；full：不管記住的清單，整個重新讀取 */
  refreshFiles: (quiet?: boolean, full?: boolean) => Promise<void>;
  /** 正在背景同步檔案清單 */
  syncing: boolean;
  doRefresh: (quiet: boolean, full: boolean) => Promise<void>;
  loadBoard: (id: string) => Promise<void>;
  createBoard: (name: string) => Promise<void>;
  renameBoard: (name: string) => Promise<void>;
  clearBoard: () => void;
  setBg: (color: string) => void;
  addTag: (name: string, color: string) => string;
  updateTag: (id: string, patch: Partial<TagDef>) => void;
  removeTag: (id: string) => void;
  loadHistory: () => Promise<void>;
  previewSnapshot: (entry: HistEntry) => Promise<void>;
  exitPreview: () => void;
  restorePreview: () => void;
  /** 把檔案加到白板上，回傳新卡片的 ID。沒給位置就放在現有內容下方 */
  addFiles: (ids: string[], origin?: { x: number; y: number }) => string[];
  addFolderCard: (folder: { id: string; path: string; name: string }, origin?: { x: number; y: number }, compact?: boolean) => string;
  /** 資料夾卡片的預設樣式：「資料夾」標籤＋同色外框 */
  folderLook: () => { tagIds: string[]; color: string };
  addBlankCard: (origin: { x: number; y: number }) => void;
  locate: (path: string, fileId?: string) => void;
  refreshCacheInfo: () => Promise<void>;
  clearCache: () => Promise<void>;
  onNodesChange: (changes: NodeChangeset<BoardNode>) => void;
  onEdgesChange: (changes: EdgeChangeset<VersionEdge>) => void;
  onConnect: (c: Connection) => void;
  updateCard: (id: string, patch: Partial<CardData>) => void;
  updateNodeData: (id: string, patch: Record<string, unknown>) => void;
  updateEdge: (id: string, patch: Partial<EdgeData>) => void;
  addNode: (node: BoardNode) => void;
  setHidden: (id: string, hidden: boolean) => void;
  showAllHidden: () => void;
  removeEdge: (id: string) => void;
  removeNode: (id: string) => void;
  touch: () => void;
  /** 存檔，但不算一步復原（例如只是更新記住的檔名） */
  saveQuietly: () => void;
  /** 把選取的項目組成一個群組（點一個就整組選取、一起移動） */
  groupSelected: () => void;
  ungroupSelected: () => void;
  /** 最後點的那一個項目：選取整個群組時，右側面板顯示它的內容 */
  focusId: string | null;
  undoCount: number;
  redoCount: number;
  undo: () => void;
  redo: () => void;
  stepHistory: (from: UndoSnap[], to: UndoSnap[]) => void;
  saveNow: () => Promise<void>;
  set: (patch: Partial<State>) => void;
}

function serialize(nodes: BoardNode[], edges: VersionEdge[], bg: string, tags: TagDef[]): BoardFile {
  return {
    version: 1,
    bg: bg === DEFAULT_BG ? undefined : bg,
    tags: tags.length ? tags : undefined,
    nodes: nodes.map((n) => {
      const data: Record<string, unknown> = { ...n.data };
      return {
        id: n.id,
        type: n.type ?? 'card',
        x: Math.round(n.position.x),
        y: Math.round(n.position.y),
        w: n.width,
        h: n.height,
        hidden: n.hidden || undefined,
        data,
      };
    }),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle,
      targetHandle: e.targetHandle,
      data: {
        kind: e.data?.kind ?? 'minor',
        note: e.data?.note ?? '',
        noteBy: e.data?.noteBy,
        noteAt: e.data?.noteAt,
        auto: e.data?.auto,
        shape: e.data?.shape,
        points: e.data?.points?.length ? e.data.points : undefined,
        dash: e.data?.dash,
        width: e.data?.width,
        arrow: e.data?.arrow,
      },
    })),
  };
}

function deserialize(buf: ArrayBuffer | string | null): { nodes: BoardNode[]; edges: VersionEdge[]; bg: string; tags: TagDef[] } {
  if (!buf) return { nodes: [], edges: [], bg: DEFAULT_BG, tags: [] };
  const doc = JSON.parse(typeof buf === 'string' ? buf : new TextDecoder().decode(buf)) as BoardFile;
  const nodes = (doc.nodes ?? []).map((n) => {
    const node = {
      id: n.id,
      type: n.type,
      position: { x: n.x, y: n.y },
      hidden: n.hidden,
      data: n.data,
      ...(n.w && n.h ? { width: n.w, height: n.h } : {}),
    } as BoardNode;
    if (node.type === 'blank') {
      node.initialWidth = CARD_W;
      node.initialHeight = CARD_H;
      const d = node.data as BlankNode['data'];
      d.title ??= '';
      d.images ??= [];
      d.note ??= '';
      d.status ??= '';
    }
    if (node.type === 'folder') {
      const d = node.data as FolderData;
      node.initialWidth = d.compact ? 220 : CARD_W;
      node.initialHeight = d.compact ? 46 : CARD_H;
      d.images ??= [];
      d.note ??= '';
      d.status ??= '';
    }
    if (node.type === 'card') {
      node.initialWidth = CARD_W;
      node.initialHeight = CARD_H;
      const d = node.data as CardData;
      d.fileIds ??= [];
      d.images ??= [];
      d.note ??= '';
      d.status ??= '';
    }
    return node;
  });
  const ids = new Set(nodes.map((n) => n.id));
  const edges = (doc.edges ?? [])
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((e) => styleEdge({ ...e, type: 'version' } as VersionEdge));
  // 舊白板的版本卡片左上角固定寫著「版本」。改成自訂標籤後，替它們補上同名的標籤，外觀維持不變
  const tags: TagDef[] = Array.isArray(doc.tags) ? [...doc.tags] : [];
  for (const n of nodes) {
    if (n.type === 'folder' && !n.data.compact && n.data.tagIds === undefined) {
      if (!tags.some((t) => t.id === VERSION_TAG.id)) tags.push({ ...VERSION_TAG });
      n.data.tagIds = [VERSION_TAG.id];
    }
  }
  return { nodes, edges, bg: doc.bg || DEFAULT_BG, tags };
}

/** 記下是誰、在什麼時候寫的說明（沒有登入身分時不記） */
function noteStamp(storage: Storage | null): { noteBy?: string; noteAt?: string } {
  return storage?.userName ? { noteBy: storage.userName, noteAt: new Date().toISOString() } : {};
}

/** 給標註圖用的作者與時間 */
export function whoWhen(): { by?: string; at?: string } {
  const name = useStore.getState().storage?.userName;
  return name ? { by: name, at: new Date().toISOString() } : {};
}

// ── 編輯紀錄 ──────────────────────────────────────────
// 做法：存檔前，如果「上一次存好的內容」還沒被留存過，而且這次有東西被刪掉、
// 或距離上次留存已超過 5 分鐘，就先把上一次的內容另存成一份快照。
// 這樣任何被刪掉的東西，都一定存在於某一份快照裡。
const histIndexFile = (id: string) => `histidx-${id}.json`;
const SNAP_EVERY = 5 * 60_000;
const SNAP_AFTER_DELETE = 60_000;
const HIST_LIMIT = 300;
let lastSavedText: string | null = null;
let lastSavedAt = '';
let lastSnapText: string | null = null;
let lastSnapAt = 0;

function hasRemovals(oldText: string, next: BoardFile): boolean {
  try {
    const old = JSON.parse(oldText) as BoardFile;
    const nodeIds = new Set(next.nodes.map((n) => n.id));
    const edgeIds = new Set(next.edges.map((e) => e.id));
    return (old.nodes ?? []).some((n) => !nodeIds.has(n.id)) || (old.edges ?? []).some((e) => !edgeIds.has(e.id));
  } catch {
    return false;
  }
}

async function readHistIndex(storage: Storage, boardId: string): Promise<HistEntry[]> {
  const name = histIndexFile(boardId);
  // metaStamp 會順便向雲端確認這個檔案存不存在（可能是別人剛建立的）
  const exists = (await storage.metaStamp(name)) !== null || useStore.getState().metaNames.has(name);
  if (!exists) return [];
  try {
    const buf = await storage.readMeta(name);
    const list = buf ? JSON.parse(new TextDecoder().decode(buf)) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function writeSnapshot(storage: Storage, boardId: string, text: string, at: string): Promise<void> {
  const doc = JSON.parse(text) as BoardFile;
  const cards = (doc.nodes ?? []).filter((n) => n.type === 'card' || n.type === 'folder' || n.type === 'blank').length;
  const entry: HistEntry = {
    name: `hist-${boardId}-${Date.now()}.json`,
    at: at || new Date().toISOString(),
    by: storage.userName,
    cards,
    others: (doc.nodes ?? []).length - cards,
  };
  await storage.writeMeta(entry.name, text, 'application/json');
  const before = [...(await readHistIndex(storage, boardId)), entry];
  const list = thinHistory(before);
  await storage.writeMeta(histIndexFile(boardId), JSON.stringify(list), 'application/json');
  // 沒留下來的舊紀錄檔移到垃圾桶（Drive 的垃圾桶 30 天後才會真的刪掉）。失敗也不影響存檔
  const kept = new Set(list.map((e) => e.name));
  // 也包含更早以前就被擠出清單、但檔案還留在雲端的舊紀錄。一次最多處理 50 個，存檔才不會卡太久
  const mine = new RegExp(`^hist-${boardId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d+\\.json$`);
  const metaNames = useStore.getState().metaNames;
  // 安全起見：紀錄清單讀不到（例如網路出錯回傳空的）時，不去清理清單以外的檔案，免得誤刪
  const orphans = before.length > 1 ? [...metaNames].filter((n) => mine.test(n)) : [];
  const drop = [...new Set([...before.map((e) => e.name), ...orphans])].filter((n) => !kept.has(n)).slice(0, 50);
  for (const name of drop) {
    await storage.removeMeta(name).catch(() => {});
    metaNames.delete(name);
  }
  const s = useStore.getState();
  s.metaNames.add(entry.name);
  s.metaNames.add(histIndexFile(boardId));
  if (s.history) useStore.setState({ history: [...list].reverse() });
}

/** 給人看的項目名稱，用在「這個版本有、現在沒有」的清單 */
function labelOf(n: BoardNode, files: Record<string, CadFile>): string {
  if (n.type === 'card') return '檔案卡片：' + (files[n.data.fileIds[0]]?.name ?? '（檔案已不在）');
  if (n.type === 'folder') return (n.data.compact ? '資料夾捷徑：' : '版本卡片：') + n.data.title;
  if (n.type === 'blank') return '空白卡片：' + (n.data.title || '（未命名）');
  if (n.type === 'sticky') return '便利貼：' + (n.data.text.trim().slice(0, 30) || '（空白）');
  return '圖片';
}

function noteOf(n: BoardNode): string {
  return n.type === 'card' || n.type === 'folder' || n.type === 'blank' ? n.data.note : n.type === 'sticky' ? n.data.text : '';
}

/** 拖曳中的項目：raw 是不吸附時的位置，last 是上一次實際設定的位置 */
let dragRaw: { id: string; raw: { x: number; y: number }; last: { x: number; y: number }; lockX: number | null; lockY: number | null } | null = null;

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let refreshRunning: Promise<void> | null = null;
let dirtySeq = 0;

// ── 復原／重做（Ctrl+Z / Ctrl+Y）
// 每次有變更時，先把「變更前的白板」放進復原堆疊。連續的小變更（拖曳、打字）合併成一步。
interface UndoSnap {
  nodes: BoardNode[];
  edges: VersionEdge[];
  bg?: string;
  tags: TagDef[];
}
const UNDO_LIMIT = 100;
const UNDO_GROUP_MS = 600;
let undoStack: UndoSnap[] = [];
let redoStack: UndoSnap[] = [];
/** 最近一次「穩定下來」的白板狀態，下一次變更開始時就是把它推進復原堆疊 */
let committed: UndoSnap | null = null;
let groupTimer: ReturnType<typeof setTimeout> | undefined;
let grouping = false;

/**
 * 把卡片上「最後看到的檔名和位置」更新成目前雲端上的樣子。
 * 檔案還在的才更新；已經不見的保留舊的紀錄，這樣才知道不見的是誰。
 * 沒有自訂標題的版本卡片，也把標題更新成資料夾目前的名字，資料夾被刪掉後還認得出來。
 * 沒有任何改變時回傳原本的陣列。
 */
export function rememberNames(nodes: BoardNode[], files: Record<string, CadFile>, storage: Storage | null): BoardNode[] {
  let changed = false;
  const out = nodes.map((n) => {
    if (n.type === 'card') {
      const known = { ...(n.data.known ?? {}) };
      let diff = false;
      for (const id of n.data.fileIds) {
        const f = files[id];
        if (f && (known[id]?.name !== f.name || known[id]?.path !== f.path)) {
          known[id] = { name: f.name, path: f.path };
          diff = true;
        }
      }
      for (const id of Object.keys(known)) {
        if (!n.data.fileIds.includes(id)) {
          delete known[id];
          diff = true;
        }
      }
      if (!diff) return n;
      changed = true;
      return { ...n, data: { ...n.data, known } } as BoardNode;
    }
    if (n.type === 'folder' && !n.data.titleCustom) {
      const p = storage?.folders?.get(n.data.folderId);
      const name = p ? p.split('/').pop() : '';
      if (!p || !name || (name === n.data.title && p === n.data.path)) return n;
      changed = true;
      return { ...n, data: { ...n.data, title: name, path: p } } as BoardNode;
    }
    return n;
  });
  return changed ? out : nodes;
}

/** 這個項目屬於哪個群組（沒有群組就是 undefined） */
export const groupOf = (n: BoardNode | undefined): string | undefined => (n?.data as { groupId?: string } | undefined)?.groupId;

const snapNow = (s: { nodes: BoardNode[]; edges: VersionEdge[]; bg?: string; tags: TagDef[] }): UndoSnap => ({
  nodes: s.nodes,
  edges: s.edges,
  bg: s.bg,
  tags: s.tags,
});

/** 換白板或重新載入時，復原紀錄從頭開始 */
function resetUndo(s: { nodes: BoardNode[]; edges: VersionEdge[]; bg?: string; tags: TagDef[] }) {
  clearTimeout(groupTimer);
  grouping = false;
  undoStack = [];
  redoStack = [];
  committed = snapNow(s);
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const useStore = create<State>((set, get) => ({
  storage: null,
  boards: DEFAULT_BOARDS,
  boardId: 'main',
  bg: DEFAULT_BG,
  tags: [],
  undoCount: 0,
  redoCount: 0,
  focusId: null,
  history: null,
  historyOpen: false,
  preview: null,
  helpOpen: false,
  files: {},
  metaNames: new Set(),
  nodes: [],
  edges: [],
  busy: null,
  error: null,
  saveState: 'saved',
  saveError: '',
  stamp: null,
  viewer: null,
  viewerMin: false,
  tray: [],
  browseTo: null,
  guides: null,
  failTick: 0,
  cacheInfo: null,
  usageInfo: null,
  syncing: false,
  annotate: null,
  ask: null,
  folderDrop: null,
  lightbox: null,
  pickCompareFrom: null,
  search: '',
  zUp: localStorage.getItem('cadboard.zUp') !== '0',
  thumbs: {},
  jobs: {},
  notice: null,

  set: (patch) => set(patch),

  open: async (storage) => {
    set({ busy: '讀取資料夾中…', error: null });
    storage.onProgress = (found) => set({ busy: `讀取資料夾中… 已找到 ${found} 個檔案` });
    try {
      const list = await storage.listFiles();
      const files = Object.fromEntries(list.map((f) => [f.id, f]));
      const metaNames = await storage.listMeta();
      let boards = DEFAULT_BOARDS;
      if (metaNames.has('boards.json')) {
        try {
          const parsed = JSON.parse(new TextDecoder().decode((await storage.readMeta('boards.json'))!));
          if (Array.isArray(parsed) && parsed.length) boards = parsed;
        } catch {
          /* 清單壞掉就退回只有主白板 */
        }
      }
      const wanted = new URLSearchParams(location.search).get('board');
      const boardId = boards.some((b) => b.id === wanted) ? wanted! : boards[0].id;
      set({ storage, files, metaNames, boards, nodes: [], edges: [], thumbs: {}, jobs: {}, saveState: 'saved', cacheInfo: null });
      void get().refreshCacheInfo();
      await get().loadBoard(boardId);
      // 用的是上次記住的清單：白板先開起來，再在背景抓這段期間有變動的檔案
      if (storage.fromCache && storage.syncFiles) void get().refreshFiles(true);
    } catch (e) {
      set({ busy: null, error: errText(e) });
      throw e;
    }
  },

  loadBoard: async (id) => {
    if (get().preview) get().exitPreview();
    const s = get();
    if (!s.storage) return;
    if (s.saveState === 'dirty') await s.saveNow();
    clearTimeout(saveTimer);
    set({ busy: '載入白板中…' });
    try {
      const name = boardFile(id);
      const stamp = await s.storage.metaStamp(name);
      const exists = stamp !== null || s.metaNames.has(name);
      const raw = exists ? await s.storage.readMeta(name) : null;
      const board = deserialize(raw);
      lastSavedText = raw ? new TextDecoder().decode(raw) : null;
      lastSavedAt = new Date().toISOString();
      lastSnapText = null;
      lastSnapAt = 0;
      let { nodes, edges } = board;
      let changed = false;
      // 示範專案第一次開啟時先把檔案擺好，讓人一進來就看得到成果
      if (s.storage.kind === 'demo' && id === 'main' && !exists) {
        const r = addFilesToBoard([], [], s.files, Object.keys(s.files), { x: 0, y: 0 });
        nodes = r.nodes;
        edges = r.edges;
        changed = true;
      }
      set({ boardId: id, nodes, edges, bg: board.bg, tags: board.tags, stamp, busy: null, saveState: 'saved', pickCompareFrom: null, preview: null, history: null });
      if (rememberNames(nodes, s.files, s.storage) !== nodes) get().saveQuietly();
      resetUndo({ nodes, edges, bg: board.bg, tags: board.tags });
      set({ undoCount: 0, redoCount: 0 });
      if (s.storage.kind === 'drive') {
        const url = new URL(location.href);
        if (id === 'main') url.searchParams.delete('board');
        else url.searchParams.set('board', id);
        history.replaceState(null, '', url);
      }
      if (changed) get().touch();
    } catch (e) {
      set({ busy: null, error: errText(e) });
      throw e;
    }
  },

  createBoard: async (name) => {
    const s = get();
    if (!s.storage) return;
    const board = { id: uid('b'), name };
    const boards = [...s.boards, board];
    await s.storage.writeMeta('boards.json', JSON.stringify(boards), 'application/json');
    s.metaNames.add('boards.json');
    set({ boards });
    await get().loadBoard(board.id);
  },

  renameBoard: async (name) => {
    const s = get();
    if (!s.storage) return;
    const boards = s.boards.map((b) => (b.id === s.boardId ? { ...b, name } : b));
    await s.storage.writeMeta('boards.json', JSON.stringify(boards), 'application/json');
    s.metaNames.add('boards.json');
    set({ boards });
  },

  clearBoard: () => {
    lastSnapAt = 0; // 清空前的內容一定要留一份
    set({ nodes: [], edges: [] });
    get().touch();
  },

  setBg: (color) => {
    set({ bg: color });
    get().touch();
  },

  addTag: (name, color) => {
    const tag = { id: uid('t_'), name, color };
    set({ tags: [...get().tags, tag] });
    get().touch();
    return tag.id;
  },

  updateTag: (id, patch) => {
    set({ tags: get().tags.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
    get().touch();
  },

  removeTag: (id) => {
    set({
      tags: get().tags.filter((t) => t.id !== id),
      nodes: get().nodes.map((n) => {
        const ids = (n.data as { tagIds?: string[] }).tagIds;
        return ids?.includes(id) ? ({ ...n, data: { ...n.data, tagIds: ids.filter((t) => t !== id) } } as BoardNode) : n;
      }),
    });
    get().touch();
  },

  loadHistory: async () => {
    const s = get();
    if (!s.storage) return;
    try {
      set({ history: (await readHistIndex(s.storage, s.boardId)).reverse() });
    } catch (e) {
      set({ history: [], error: '讀取編輯紀錄失敗：' + errText(e) });
    }
  },

  previewSnapshot: async (entry) => {
    if (get().preview) get().exitPreview();
    if (get().saveState === 'dirty') await get().saveNow();
    const s = get();
    if (!s.storage) return;
    set({ busy: '讀取紀錄中…' });
    try {
      await s.storage.metaStamp(entry.name);
      const buf = await s.storage.readMeta(entry.name);
      if (!buf) throw new Error('找不到這筆紀錄的檔案');
      const snap = deserialize(buf);
      const current = new Map(s.nodes.map((n) => [n.id, n]));
      const old = new Map(snap.nodes.map((n) => [n.id, n]));
      const missing = snap.nodes.filter((n) => !current.has(n.id)).map((n) => labelOf(n, s.files));
      const extra = s.nodes.filter((n) => !old.has(n.id)).map((n) => labelOf(n, s.files));
      const changed = snap.nodes.filter((n) => current.has(n.id) && noteOf(n) !== noteOf(current.get(n.id)!)).map((n) => labelOf(n, s.files));
      const edgeNow = new Set(s.edges.map((e) => e.id));
      const lostEdges = snap.edges.filter((e) => !edgeNow.has(e.id)).length;
      if (lostEdges) missing.push(`${lostEdges} 條連線`);
      set({
        preview: { entry, stash: { nodes: s.nodes, edges: s.edges, bg: s.bg }, missing, extra, changed },
        nodes: snap.nodes,
        edges: snap.edges,
        bg: snap.bg,
        busy: null,
        pickCompareFrom: null,
      });
    } catch (e) {
      set({ busy: null, error: '無法開啟這筆紀錄：' + errText(e) });
    }
  },

  exitPreview: () => {
    const p = get().preview;
    if (!p) return;
    set({ preview: null, nodes: p.stash.nodes, edges: p.stash.edges, bg: p.stash.bg });
  },

  restorePreview: () => {
    if (!get().preview) return;
    lastSnapAt = 0; // 還原前的內容也留一份，還原錯了可以再救回來
    set({
      preview: null,
      historyOpen: false,
      nodes: get().nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
      notice: '已還原。還原前的內容也保留在編輯紀錄裡。',
    });
    get().touch();
  },

  addFiles: (ids, origin) => {
    const s = get();
    const r = addFilesToBoard(s.nodes, s.edges, s.files, ids, origin ?? { x: 0, y: bottomOf(s.nodes) });
    const fresh = new Set(r.newCardIds);
    set({
      nodes: r.nodes.map((n) => (fresh.has(n.id) ? { ...n, selected: true } : n.selected ? { ...n, selected: false } : n)),
      edges: r.edges,
      notice: r.added
        ? `已加入 ${r.added} 張卡片` + (r.skipped ? `（另有 ${r.skipped} 個檔案原本就在白板上）` : '')
        : '這些檔案已經在白板上了',
    });
    if (r.added || r.nodes !== s.nodes) get().touch();
    return r.newCardIds;
  },

  addFolderCard: (folder, origin, compact) => {
    const s = get();
    const existing = s.nodes.find((n) => n.type === 'folder' && n.data.folderId === folder.id);
    if (existing) {
      set({ nodes: s.nodes.map((n) => ({ ...n, selected: n.id === existing.id })), notice: '這個資料夾已經在白板上了' });
      return existing.id;
    }
    const node: FolderNode = {
      id: uid('f_'),
      type: 'folder',
      position: origin ?? { x: 0, y: bottomOf(s.nodes) },
      initialWidth: compact ? 220 : CARD_W,
      initialHeight: compact ? 46 : CARD_H,
      selected: true,
      data: { folderId: folder.id, path: folder.path, title: folder.name, note: '', status: '', images: [], compact: compact || undefined },
    };
    if (!compact) Object.assign(node.data, get().folderLook());
    get().addNode(node);
    return node.id;
  },

  folderLook: () => {
    // 白板上已經有叫「資料夾」的標籤就沿用（使用者可能改過顏色），沒有才新建
    const s = get();
    let tag = s.tags.find((t) => t.name.trim() === FOLDER_TAG.name) ?? s.tags.find((t) => t.id === FOLDER_TAG.id);
    if (!tag) {
      tag = { ...FOLDER_TAG };
      set({ tags: [...s.tags, tag] });
    }
    return { tagIds: [tag.id], color: tag.color };
  },

  addBlankCard: (origin) => {
    const node: BlankNode = {
      id: uid('k_'),
      type: 'blank',
      position: origin,
      initialWidth: CARD_W,
      initialHeight: CARD_H,
      selected: true,
      data: { title: '', note: '', status: '', images: [] },
    };
    get().addNode(node);
  },

  locate: (path, fileId) => set({ browseTo: { path, fileId, n: Date.now() } }),

  refreshCacheInfo: async () => {
    const { storage } = get();
    if (!storage) return;
    try {
      const u = await storage.usage();
      set({ usageInfo: u, cacheInfo: u.cache });
    } catch {
      set({ cacheInfo: null, usageInfo: null });
    }
  },

  clearCache: async () => {
    const { storage, metaNames } = get();
    if (!storage) return;
    set({ busy: '清理快取中…' });
    try {
      const n = await storage.clearCache();
      for (const name of [...metaNames]) if (isCacheName(name)) metaNames.delete(name);
      set({ busy: null, cacheInfo: { count: 0, bytes: 0 }, notice: `已清掉 ${n} 個快取檔。白板和編輯紀錄不受影響。` });
      void get().refreshCacheInfo();
    } catch (e) {
      set({ busy: null, error: '清理快取失敗：' + errText(e) + '（需要資料夾的編輯或管理權限）' });
      void get().refreshCacheInfo();
    }
  },

  close: () => {
    clearTimeout(saveTimer);
    set({ storage: null, files: {}, nodes: [], edges: [], viewer: null, annotate: null, thumbs: {}, jobs: {}, boards: DEFAULT_BOARDS, boardId: 'main' });
  },

  refreshFiles: async (quiet = false, full = false) => {
    // 已經有一次在跑：背景同步就不重複；使用者主動要求的，等前一次跑完再跑
    if (refreshRunning) {
      if (quiet) return;
      await refreshRunning.catch(() => {});
    }
    const run = get().doRefresh(quiet, full);
    refreshRunning = run;
    try {
      await run;
    } finally {
      if (refreshRunning === run) refreshRunning = null;
    }
  },

  doRefresh: async (quiet, full) => {
    const { storage } = get();
    if (!storage) return;
    // 背景同步時不擋住畫面，只讓工具列的重新整理圖示轉圈
    set(quiet ? { syncing: true } : { syncing: true, busy: full ? '重新完整讀取中…' : '重新整理中…' });
    if (full) storage.onProgress = (found) => set({ busy: `重新完整讀取中… 已找到 ${found} 個檔案` });
    try {
      let list: CadFile[];
      let note: string | null;
      if (full && storage.rescanFiles) {
        list = await storage.rescanFiles();
        note = `已重新讀取，共 ${list.length} 個檔案`;
      } else if (storage.syncFiles) {
        const r = await storage.syncFiles();
        list = r.files;
        const parts = [r.added && `新增 ${r.added}`, r.removed && `移除 ${r.removed}`].filter(Boolean).join('、');
        note = parts ? `檔案清單已更新（${parts}）` : quiet ? null : '檔案清單已是最新';
        if (!r.changed && quiet) {
          set({ syncing: false });
          return;
        }
      } else {
        list = await storage.listFiles();
        note = `檔案清單已更新，共 ${list.length} 個檔案`;
      }
      const files = Object.fromEntries(list.map((f) => [f.id, f]));
      const metaNames = await storage.listMeta();
      set({ files, metaNames, busy: null, syncing: false, ...(note ? { notice: note } : {}) });
      if (rememberNames(get().nodes, files, storage) !== get().nodes) get().saveQuietly();
    } catch (e) {
      set({ busy: null, syncing: false, ...(quiet ? {} : { error: errText(e) }) });
    }
  },

  onNodesChange: (changes) => {
    let dirty = false;
    for (const c of changes) {
      if (c.type === 'select') continue;
      // 初次量測尺寸不算變更；使用者拖拉縮放才算
      if (c.type === 'dimensions' && !c.setAttributes) continue;
      dirty = true;
    }
    // 拖曳時吸附到其他項目的邊緣、中線或相等間隔，並顯示輔助線。
    // 一次拖好幾個（框選或群組）時，把它們的整體外框當成一個東西來對齊。
    let guides: Guides | null = null;
    const moves = changes.getByType('position');
    const active = moves.filter((c) => c.dragging && c.position);
    if (active.length && !get().preview) {
      const all = get().nodes;
      const byId = new Map(all.map((n) => [n.id, n]));
      const primary = active[0];
      const pnode = byId.get(primary.id);
      if (pnode && primary.position) {
        // 一起移動的：正在拖的，加上它們所屬群組的其他成員
        const movingIds = new Set(active.map((c) => c.id));
        const groups = new Set(active.map((c) => groupOf(byId.get(c.id))).filter((g): g is string => !!g));
        if (groups.size) for (const n of all) if (groups.has(groupOf(n) ?? '')) movingIds.add(n.id);
        const key = [...movingIds].sort().join(',');
        // 白板每次回報的位置是「目前位置＋這一小段滑鼠位移」。如果直接在上面加吸附量，
        // 吸附會一次次累積，卡片就會離滑鼠越來越遠。所以另外記住「沒吸附時應該在哪」，每次從那裡算。
        if (!dragRaw || dragRaw.id !== key) dragRaw = { id: key, raw: { ...pnode.position }, last: { ...pnode.position }, lockX: null, lockY: null };
        dragRaw.raw = { x: dragRaw.raw.x + (primary.position.x - dragRaw.last.x), y: dragRaw.raw.y + (primary.position.y - dragRaw.last.y) };
        const off = { x: dragRaw.raw.x - pnode.position.x, y: dragRaw.raw.y - pnode.position.y };
        let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
        for (const id of movingIds) {
          const n = byId.get(id);
          if (!n || n.hidden) continue;
          const r = rectOf(n);
          x1 = Math.min(x1, r.x + off.x);
          y1 = Math.min(y1, r.y + off.y);
          x2 = Math.max(x2, r.x + r.w + off.x);
          y2 = Math.max(y2, r.y + r.h + off.y);
        }
        const others = all.filter((n) => !movingIds.has(n.id) && !n.hidden).map((n) => rectOf(n));
        const snap = computeSnap({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 }, others, { x: dragRaw.lockX, y: dragRaw.lockY });
        dragRaw.lockX = snap.lockX;
        dragRaw.lockY = snap.lockY;
        const round = (v: number) => Math.round(v * 100) / 100;
        const target = { x: round(dragRaw.raw.x + snap.dx), y: round(dragRaw.raw.y + snap.dy) };
        const d = { x: target.x - pnode.position.x, y: target.y - pnode.position.y };
        // 所有正在拖的東西移動同樣的距離，彼此的相對位置不變
        for (const c of active) {
          const n = byId.get(c.id);
          if (n) c.position = { x: round(n.position.x + d.x), y: round(n.position.y + d.y) };
        }
        dragRaw.last = target;
        guides = snap.guides;
      }
    } else if (!active.length) {
      // 放開滑鼠時，白板會再送一次「最後位置」，那是它自己算的、沒有吸附過的位置。
      // 直接照用的話，東西會在放開的瞬間從對齊的位置滑開一點，所以維持最後吸附好的位置。
      if (dragRaw) {
        const cur = new Map(get().nodes.map((n) => [n.id, n.position]));
        for (const c of moves) {
          const p = cur.get(c.id);
          if (c.position && p) c.position = { ...p };
        }
      }
      dragRaw = null;
    }
    if (moves.length || get().guides) set({ guides });
    const before = get().nodes;
    let after = changes.applyTo(before);

    // 群組：點到其中一個就整組選起來
    const picked = new Set<string>();
    for (const c of changes.getByType('select')) {
      if (!c.selected) continue;
      const g = groupOf(after.find((n) => n.id === c.id));
      if (g) picked.add(g);
    }
    if (picked.size) after = after.map((n) => (!n.selected && picked.has(groupOf(n) ?? '') && !n.hidden ? { ...n, selected: true } : n));

    const oldPos = new Map(before.map((n) => [n.id, n.position]));
    const delta = new Map<string, { x: number; y: number }>();
    if (moves.length) {
      for (const n of after) {
        const o = oldPos.get(n.id);
        if (o && (o.x !== n.position.x || o.y !== n.position.y)) delta.set(n.id, { x: n.position.x - o.x, y: n.position.y - o.y });
      }
      // 群組裡被拖的那個動了，同組其他沒跟著動的也一起平移
      const groupDelta = new Map<string, { x: number; y: number }>();
      for (const n of after) {
        const g = groupOf(n);
        const d = delta.get(n.id);
        if (g && d && !groupDelta.has(g)) groupDelta.set(g, d);
      }
      if (groupDelta.size) {
        after = after.map((n) => {
          const d = groupDelta.get(groupOf(n) ?? '');
          if (!d || delta.has(n.id)) return n;
          delta.set(n.id, d);
          return { ...n, position: { x: n.position.x + d.x, y: n.position.y + d.y } };
        });
      }
    }
    set({ nodes: after });
    if (moves.length) {
      // 線上的節點記的是白板上的絕對位置。兩端的卡片一起被移動（例如全選拖曳）時，
      // 節點也要跟著平移，不然線會被拉回原來的地方
      if (delta.size > 1) {
        let edgesChanged = false;
        const edges = get().edges.map((e) => {
          const pts = e.data?.points;
          const ds = delta.get(e.source);
          const dt = delta.get(e.target);
          if (!pts?.length || !ds || !dt || Math.abs(ds.x - dt.x) > 0.01 || Math.abs(ds.y - dt.y) > 0.01) return e;
          edgesChanged = true;
          return { ...e, data: { ...e.data!, points: pts.map((p) => ({ x: p.x + ds.x, y: p.y + ds.y })) } };
        });
        if (edgesChanged) set({ edges });
      }
    }
    if (dirty) get().touch();
  },

  onEdgesChange: (changes) => {
    let dirty = false;
    for (const c of changes) if (c.type !== 'select') dirty = true;
    set({ edges: changes.applyTo(get().edges) });
    if (dirty) get().touch();
  },

  onConnect: (c) => {
    if (c.source === c.target) return;
    const edge = makeEdge(c.source, c.target, { kind: 'minor', note: '' }, { s: c.sourceHandle, t: c.targetHandle });
    set({ edges: addEdge(edge, get().edges) });
    get().touch();
  },

  updateCard: (id, patch) => get().updateNodeData(id, patch),

  updateNodeData: (id, patch) => {
    const stamp = 'note' in patch ? noteStamp(get().storage) : {};
    set({
      nodes: get().nodes.map((n) => (n.id === id ? ({ ...n, data: { ...n.data, ...patch, ...stamp } } as BoardNode) : n)),
    });
    get().touch();
  },

  updateEdge: (id, patch) => {
    const stamp = 'note' in patch ? noteStamp(get().storage) : {};
    set({
      edges: get().edges.map((e) =>
        e.id === id ? styleEdge({ ...e, data: { kind: 'minor', note: '', ...e.data, ...patch, ...stamp, auto: false } }) : e,
      ),
    });
    get().touch();
  },

  addNode: (node) => {
    set({ nodes: [...get().nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), node] });
    get().touch();
  },

  setHidden: (id, hidden) => {
    set({ nodes: get().nodes.map((n) => (n.id === id ? { ...n, hidden, selected: false } : n)) });
    get().touch();
  },

  showAllHidden: () => {
    set({ nodes: get().nodes.map((n) => (n.hidden ? { ...n, hidden: false } : n)) });
    get().touch();
  },

  removeNode: (id) => {
    set({
      nodes: get().nodes.filter((n) => n.id !== id),
      edges: get().edges.filter((e) => e.source !== id && e.target !== id),
    });
    get().touch();
  },

  removeEdge: (id) => {
    set({ edges: get().edges.filter((e) => e.id !== id) });
    get().touch();
  },

  groupSelected: () => {
    const sel = get().nodes.filter((n) => n.selected);
    if (sel.length < 2) return;
    // 選到的東西如果原本屬於別的群組，那整個舊群組一起併進新群組，不會留下拆一半的群組
    const oldGroups = new Set(sel.map(groupOf).filter((g): g is string => !!g));
    const gid = uid('g_');
    set({
      nodes: get().nodes.map((n) =>
        n.selected || oldGroups.has(groupOf(n) ?? '') ? ({ ...n, selected: n.selected || !n.hidden, data: { ...n.data, groupId: gid } } as BoardNode) : n,
      ),
      notice: `已把 ${sel.length} 個項目組成群組。點其中一個就會整組選取；Ctrl+Shift+G 取消群組。`,
    });
    get().touch();
  },

  ungroupSelected: () => {
    const groups = new Set(get().nodes.filter((n) => n.selected).map(groupOf).filter((g): g is string => !!g));
    if (!groups.size) return;
    set({
      nodes: get().nodes.map((n) => {
        if (!groups.has(groupOf(n) ?? '')) return n;
        const data = { ...n.data } as Record<string, unknown>;
        delete data.groupId;
        return { ...n, data } as BoardNode;
      }),
      notice: '已取消群組',
    });
    get().touch();
  },

  saveQuietly: () => {
    if (get().preview) return;
    dirtySeq++;
    if (get().saveState !== 'saving') set({ saveState: 'dirty' });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void get().saveNow(), 1500);
  },

  undo: () => get().stepHistory(undoStack, redoStack),
  redo: () => get().stepHistory(redoStack, undoStack),

  stepHistory: (from, to) => {
    if (get().preview || !from.length) return;
    clearTimeout(groupTimer);
    grouping = false;
    dragRaw = null;
    const target = from.pop()!;
    to.push(snapNow(get()));
    committed = target;
    // 選取狀態維持現在的樣子，不跟著復原
    const selected = new Set(get().nodes.filter((n) => n.selected).map((n) => n.id));
    set({
      nodes: target.nodes.map((n) => ({ ...n, selected: selected.has(n.id), dragging: false })),
      edges: target.edges.map((e) => ({ ...e, selected: false })),
      bg: target.bg,
      tags: target.tags,
      guides: null,
      undoCount: undoStack.length,
      redoCount: redoStack.length,
    });
    // 存檔，但不要把復原這個動作本身又記成一步
    dirtySeq++;
    if (get().saveState !== 'saving') set({ saveState: 'dirty' });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void get().saveNow(), 1500);
  },

  touch: () => {
    if (get().preview) return; // 檢視歷史版本時是唯讀的
    if (!grouping) {
      if (committed) {
        undoStack.push(committed);
        if (undoStack.length > UNDO_LIMIT) undoStack.shift();
      }
      redoStack = [];
      grouping = true;
      set({ undoCount: undoStack.length, redoCount: 0 });
    }
    clearTimeout(groupTimer);
    const settle = () => {
      // 還在拖曳就繼續等，整段拖曳算一步
      if (dragRaw || get().nodes.some((n) => n.dragging)) {
        groupTimer = setTimeout(settle, UNDO_GROUP_MS);
        return;
      }
      grouping = false;
      committed = snapNow(get());
    };
    groupTimer = setTimeout(settle, UNDO_GROUP_MS);
    dirtySeq++;
    if (get().saveState !== 'saving') set({ saveState: 'dirty' });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void get().saveNow(), 1500);
  },

  saveNow: async () => {
    const s = get();
    if (!s.storage || s.saveState === 'saving' || s.preview) return;
    clearTimeout(saveTimer);
    const seq = dirtySeq;
    set({ saveState: 'saving' });
    try {
      const current = await s.storage.metaStamp(boardFile(s.boardId));
      if (current !== null && current !== s.stamp) {
        const reload = window.confirm(
          '這張白板在你編輯期間被另一個人（或你開的另一個分頁）存過檔。\n\n按「確定」載入對方的版本（放棄你剛才的變更）。\n按「取消」用你的版本覆蓋。兩邊的內容都會留在編輯紀錄裡。',
        );
        if (reload) {
          set({ saveState: 'saved' });
          await get().loadBoard(s.boardId);
          return;
        }
      }
      // 順便記下每張卡片目前的檔名和位置（檔案之後被刪掉時才知道是哪個）
      const remembered = rememberNames(get().nodes, get().files, get().storage);
      if (remembered !== get().nodes) set({ nodes: remembered });
      const { nodes, edges, bg } = get();
      const doc = serialize(nodes, edges, bg, get().tags);
      const text = JSON.stringify(doc);
      if (lastSavedText && lastSavedText !== lastSnapText) {
        const gap = Date.now() - lastSnapAt;
        if (gap > SNAP_EVERY || (gap > SNAP_AFTER_DELETE && hasRemovals(lastSavedText, doc))) {
          const snapText = lastSavedText;
          lastSnapText = snapText;
          lastSnapAt = Date.now();
          // 留紀錄失敗不該擋住存檔
          await writeSnapshot(s.storage, s.boardId, snapText, lastSavedAt).catch(() => {});
        }
      }
      await s.storage.writeMeta(boardFile(s.boardId), text, 'application/json');
      lastSavedText = text;
      lastSavedAt = new Date().toISOString();
      const stamp = await s.storage.metaStamp(boardFile(s.boardId));
      get().metaNames.add(boardFile(s.boardId));
      set({ stamp, saveState: dirtySeq === seq ? 'saved' : 'dirty', saveError: '' });
      if (dirtySeq !== seq) saveTimer = setTimeout(() => void get().saveNow(), 1500);
    } catch (e) {
      set({ saveState: 'error', saveError: errText(e) });
    }
  },
}));

/** 記下某個檔案轉換失敗，之後挑預覽檔時會避開它 */
export function noteFailure(file: CadFile) {
  markFailed(file);
  useStore.setState((s) => ({ failTick: s.failTick + 1 }));
}

export const isCard = (n: BoardNode | undefined): n is CardNode => n?.type === 'card';
export const isFolder = (n: BoardNode | undefined): n is FolderNode => n?.type === 'folder';
export const isBlank = (n: BoardNode | undefined): n is BlankNode => n?.type === 'blank';
/** 三種「卡片」（檔案、版本、空白）都有說明、狀態和標註圖 */
export const isRich = (n: BoardNode | undefined): n is CardNode | FolderNode | BlankNode =>
  n?.type === 'card' || n?.type === 'folder' || n?.type === 'blank';

/** 卡片用哪個檔案來預覽和比較：使用者指定的優先，否則自動挑 */
export function cardPreviewFile(data: CardData, files: Record<string, CadFile>): CadFile | null {
  const chosen = data.previewFileId ? files[data.previewFileId] : undefined;
  if (chosen && isPreviewable(chosen.name) && data.fileIds.includes(chosen.id)) return chosen;
  return pickPreviewFile(cardFiles(data, files));
}

/** 版本卡片底下的所有檔案（含子資料夾），依路徑和檔名排序 */
export function folderFiles(data: FolderData, files: Record<string, CadFile>, storage: Storage | null): CadFile[] {
  const known = storage?.folders?.get(data.folderId);
  // Google Drive 的資料夾 ID 是固定的：清單裡找不到這個 ID，就表示資料夾被刪掉或搬出範圍了。
  // 這時不能再用舊路徑去找，否則別的資料夾剛好改成同樣名字時，卡片會默默顯示成別人的內容。
  if (known === undefined && storage?.kind === 'drive' && storage.folders?.size) return [];
  const path = known ?? data.path;
  const prefix = path + '/';
  return Object.values(files)
    .filter((f) => f.path === path || f.path.startsWith(prefix))
    .sort((a, b) => a.path.localeCompare(b.path) || a.name.localeCompare(b.name, 'zh-Hant', { numeric: true }));
}

/** 卡片（檔案卡片或版本卡片）底下的檔案 */
export function nodeFiles(n: BoardNode | undefined, files: Record<string, CadFile>, storage: Storage | null): CadFile[] {
  if (isCard(n)) return cardFiles(n.data, files);
  if (isFolder(n)) return folderFiles(n.data, files, storage);
  return [];
}

/** 卡片底下實際還存在的檔案 */
export function cardFiles(data: CardData, files: Record<string, CadFile>): CadFile[] {
  return data.fileIds.map((id) => files[id]).filter(Boolean);
}

export function newId(prefix: string) {
  return uid(prefix);
}

/** 上傳一張圖到 _cadboard，回傳檔名 */
export async function saveImage(blob: Blob, prefix = 'img'): Promise<string> {
  const { storage, metaNames } = useStore.getState();
  if (!storage) throw new Error('尚未開啟資料夾');
  const name = `${prefix}-${uid('')}.png`;
  await storage.writeMeta(name, blob, 'image/png');
  metaNames.add(name);
  metaUrlCache.set(name, URL.createObjectURL(blob));
  return name;
}

const metaUrlCache = new Map<string, string>();
const metaUrlPending = new Map<string, Promise<string | null>>();

/** 取得 _cadboard 裡某張圖的可顯示網址（會快取） */
export function metaUrl(name: string): Promise<string | null> {
  const hit = metaUrlCache.get(name);
  if (hit) return Promise.resolve(hit);
  let p = metaUrlPending.get(name);
  if (!p) {
    p = (async () => {
      const { storage } = useStore.getState();
      const buf = await storage?.readMeta(name).catch(() => null);
      if (!buf) return null;
      const url = URL.createObjectURL(new Blob([buf], { type: 'image/png' }));
      metaUrlCache.set(name, url);
      return url;
    })();
    metaUrlPending.set(name, p);
    p.finally(() => metaUrlPending.delete(name));
  }
  return p;
}

export const metaUrlSync = (name: string) => metaUrlCache.get(name) ?? null;

// ── 搜尋：哪些項目符合目前的搜尋字
let matchCache: { key: unknown[]; result: { q: string; nodes: Set<string>; edges: Set<string> } } | null = null;

/**
 * 算出符合搜尋的項目和線。白板上的卡片、資料夾、空白卡片、便利貼、圖片都看，
 * 比對檔名、標題、說明、路徑和標籤名稱。線要兩端都符合才算。
 * 沒有搜尋字時回傳 q 為空字串，表示什麼都不用變暗。
 */
export function searchMatches(s: Pick<State, 'nodes' | 'edges' | 'files' | 'tags' | 'search' | 'storage'>) {
  const key = [s.nodes, s.edges, s.files, s.tags, s.search, s.storage];
  if (matchCache && matchCache.key.every((v, i) => v === key[i])) return matchCache.result;
  const q = s.search.trim().toLowerCase();
  const nodes = new Set<string>();
  const edges = new Set<string>();
  if (q) {
    const tagName = new Map(s.tags.map((t) => [t.id, t.name]));
    for (const n of s.nodes) {
      const d = n.data as Record<string, unknown>;
      const text: string[] = [];
      for (const k of ['title', 'note', 'text', 'path'] as const) if (typeof d[k] === 'string') text.push(d[k] as string);
      for (const id of (d.tagIds as string[] | undefined) ?? []) text.push(tagName.get(id) ?? '');
      if (n.type === 'card') for (const id of n.data.fileIds) text.push(s.files[id]?.name ?? '', s.files[id]?.path ?? '');
      // 資料夾卡片也比對 Drive 上目前的名稱和路徑（資料夾可能改過名）
      if (n.type === 'folder') text.push(s.storage?.folders?.get(n.data.folderId) ?? '');
      if (text.some((t) => t.toLowerCase().includes(q))) nodes.add(n.id);
    }
    for (const e of s.edges) if ((nodes.has(e.source) && nodes.has(e.target)) || (e.data?.note ?? '').toLowerCase().includes(q)) edges.add(e.id);
  }
  const result = { q, nodes, edges };
  matchCache = { key, result };
  return result;
}
