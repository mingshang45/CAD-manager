import type { Edge, Node } from '@xyflow/react';

/** 雲端或本機資料夾裡的一個 CAD 檔 */
export interface CadFile {
  /** 穩定識別碼：Drive 檔案 ID，或本機的相對路徑 */
  id: string;
  name: string;
  /** 所在子資料夾（相對於專案根目錄，根目錄為空字串） */
  path: string;
  size: number;
  modifiedTime: string;
  /** 內容版本（md5 或 修改時間+大小），內容變了就會變 */
  version: string;
  modifiedBy?: string;
  webUrl?: string;
  /** 所在資料夾的識別碼（Drive 資料夾 ID，或本機的相對路徑） */
  folderId?: string;
}

export type MetaData = Blob | string;

export interface UsageItem {
  count: number;
  bytes: number;
}
export type MetaUsage = Record<MetaKind, UsageItem>;
export type MetaKind = 'cache' | 'history' | 'images' | 'board';

/** 儲存後端：CAD 檔唯讀，白板資料寫在根目錄的 _cadboard 資料夾 */
export interface Storage {
  kind: 'drive' | 'local' | 'demo';
  label: string;
  /** 登入者的顯示名稱，用來記錄是誰寫的說明；本機資料夾模式沒有 */
  userName?: string;
  listFiles(): Promise<CadFile[]>;
  /** 上一次 listFiles 是不是用這台電腦記住的清單（是的話開啟後要在背景同步） */
  fromCache?: boolean;
  /** 只抓上次之後有變動的檔案（Google Drive 支援） */
  syncFiles?(): Promise<{ files: CadFile[]; added: number; removed: number; changed: boolean }>;
  /** 不管記住的清單，整個重新掃描 */
  rescanFiles?(): Promise<CadFile[]>;
  download(file: CadFile, onProgress?: (fraction: number) => void): Promise<ArrayBuffer>;
  listMeta(): Promise<Set<string>>;
  readMeta(name: string): Promise<ArrayBuffer | null>;
  writeMeta(name: string, data: MetaData, mime: string): Promise<void>;
  /** 讀取檔案清單期間回報目前找到幾個檔案，讓畫面可以顯示進度 */
  onProgress?: (found: number) => void;
  /** 資料夾識別碼 → 目前的路徑，每次 listFiles 後更新。資料夾改名後版本卡片靠它找回內容 */
  folders?: Map<string, string>;
  /** 某個資料夾在雲端的網址（可以在新分頁打開） */
  folderUrl?(folderId: string): string | null;
  /** 額外加入的來源資料夾（只有 Google Drive 支援） */
  sources?: { id: string; name: string }[];
  addSource?(link: string): Promise<void>;
  removeSource?(id: string): Promise<void>;
  /** 快取（轉好的模型、預覽圖）目前有幾個檔案、佔多少空間。快取刪掉只會讓下次開啟變慢 */
  cacheUsage(): Promise<{ count: number; bytes: number }>;
  /** _cadboard 裡各類檔案的數量和大小：快取、編輯紀錄、圖片、白板本身 */
  usage(): Promise<MetaUsage>;
  /** 移除 _cadboard 裡的一個檔案（Google Drive 是移到垃圾桶，30 天內可還原） */
  removeMeta(name: string): Promise<void>;
  /** 清掉所有快取，回傳清掉幾個檔案。不會動到白板、編輯紀錄和標註圖 */
  clearCache(): Promise<number>;
  /** 回傳代表目前內容的戳記，用來偵測別人是否改過；不存在回傳 null */
  metaStamp(name: string): Promise<string | null>;
}

export type CardStatus = '' | 'current' | 'obsolete';

/** 使用者自訂的標籤，屬於一張白板，可以貼在任何卡片上 */
export interface TagDef {
  id: string;
  name: string;
  color: string;
}

export interface CardImage {
  id: string;
  meta: string;
  by?: string;
  at?: string;
}

export interface CardData extends Record<string, unknown> {
  /** 貼在這張卡片上的標籤 */
  tagIds?: string[];
  /** 自訂的外框顏色 */
  color?: string;
  fileIds: string[];
  /**
   * 每個檔案最後一次在雲端看到時的名字和位置。檔案被刪掉或搬走後，
   * 卡片還能告訴你「不見的是哪個檔案、原本在哪」。
   */
  known?: Record<string, { name: string; path: string }>;
  note: string;
  noteBy?: string;
  noteAt?: string;
  status: CardStatus;
  images: CardImage[];
  /** 使用者指定用哪個檔案來預覽和比較（例如 STEP 轉不出來時改用 3dm） */
  previewFileId?: string;
  /** 手動貼上的預覽圖（給無法在瀏覽器預覽的原生檔用） */
  customThumb?: string;
  isNew?: boolean;
}

/** 版本卡片：代表一整個資料夾（一個版本），裡面可以有很多檔案 */
export interface FolderData extends Record<string, unknown> {
  /** 貼在這張卡片上的標籤 */
  tagIds?: string[];
  /** 自訂的外框顏色 */
  color?: string;
  folderId: string;
  /** 加入當時的路徑，找不到資料夾 ID 時的備援 */
  path: string;
  /** 卡片標題。沒有自訂過（titleCustom 為 false）時畫面上會顯示 Drive 上目前的資料夾名稱 */
  title: string;
  /** 使用者在面板上自己改過標題：之後 Drive 改名也不會蓋掉 */
  titleCustom?: boolean;
  note: string;
  noteBy?: string;
  noteAt?: string;
  status: CardStatus;
  images: CardImage[];
  customThumb?: string;
  /** 指定哪個檔案當封面 */
  coverFileId?: string;
  /** 只當作捷徑：白板上顯示成一個小標籤，不展開內容 */
  compact?: boolean;
}

/** 空白卡片：沒有對應檔案的版本，用照片和文字自己補上 */
export interface BlankData extends Record<string, unknown> {
  /** 貼在這張卡片上的標籤 */
  tagIds?: string[];
  /** 自訂的外框顏色 */
  color?: string;
  title: string;
  note: string;
  noteBy?: string;
  noteAt?: string;
  status: CardStatus;
  images: CardImage[];
  customThumb?: string;
}

export interface StickyData extends Record<string, unknown> {
  text: string;
  color: string;
}

export interface ImageData extends Record<string, unknown> {
  meta: string;
}

export interface EdgeData extends Record<string, unknown> {
  kind: 'minor' | 'major';
  note: string;
  /** 線型：曲線、直線、折線 */
  shape?: 'curve' | 'straight' | 'step';
  /** 使用者在線上加的節點（白板座標），線會依序經過它們 */
  points?: { x: number; y: number }[];
  dash?: 'solid' | 'dashed' | 'dotted';
  /** 箭頭畫在哪一端：終點（預設）、起點、兩端、不畫 */
  arrow?: 'end' | 'start' | 'both' | 'none';
  /** 線的粗細；沒設定時小修改較細、大改版較粗 */
  width?: number;
  noteBy?: string;
  noteAt?: string;
  auto?: boolean;
}

export type CardNode = Node<CardData, 'card'>;
export type StickyNode = Node<StickyData, 'sticky'>;
export type ImageNode = Node<ImageData, 'image'>;
export type FolderNode = Node<FolderData, 'folder'>;
export type BlankNode = Node<BlankData, 'blank'>;
export type BoardNode = CardNode | FolderNode | BlankNode | StickyNode | ImageNode;
export type VersionEdge = Edge<EdgeData, 'version'>;

export interface BoardFile {
  version: 1;
  /** 白板背景色 */
  bg?: string;
  tags?: TagDef[];
  nodes: {
    id: string;
    type: 'card' | 'folder' | 'blank' | 'sticky' | 'image';
    x: number;
    y: number;
    w?: number;
    h?: number;
    hidden?: boolean;
    data: Record<string, unknown>;
  }[];
  edges: {
    id: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
    data: EdgeData;
  }[];
}
