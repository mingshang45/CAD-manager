import { cardPreviewFile, isCard, isFolder, isRich, metaUrl, newId, saveImage, useStore, whoWhen } from '../store';
import type { CadFile, ImageNode, StickyNode } from '../types';

export const STICKY_COLORS = ['#fef08a', '#fed7aa', '#bbf7d0', '#bfdbfe', '#fbcfe8', '#e5e7eb'];

/** 開啟兩張檔案卡片的比較，自動把較舊的放在左邊 */
export function openCompare(idX: string, idY: string) {
  const s = useStore.getState();
  const file = (id: string) => {
    const n = s.nodes.find((x) => x.id === id);
    return isCard(n) ? cardPreviewFile(n.data, s.files) : null;
  };
  const fx = file(idX);
  const fy = file(idY);
  if (!fx || !fy) {
    s.set({ notice: '兩張卡片都要有可預覽的檔案（STEP、3dm、STL 等）才能比較', pickCompareFrom: null });
    return;
  }
  const xFirst = fx.modifiedTime <= fy.modifiedTime;
  s.set({
    viewer: xFirst ? { a: fx.id, b: fy.id, target: idY } : { a: fy.id, b: fx.id, target: idX },
    pickCompareFrom: null,
  });
}

/** 開啟一張檔案卡片的 3D 預覽 */
export function openPreview(cardId: string) {
  const s = useStore.getState();
  const n = s.nodes.find((x) => x.id === cardId);
  const f = isCard(n) ? cardPreviewFile(n.data, s.files) : null;
  if (f) s.set({ viewer: { a: f.id, target: cardId } });
  else s.set({ notice: '這張卡片沒有可預覽的檔案，請在同資料夾放一份同名的 STEP' });
}

export function addSticky(pos: { x: number; y: number }) {
  const node: StickyNode = {
    id: newId('s_'),
    type: 'sticky',
    position: pos,
    width: 200,
    height: 150,
    selected: true,
    data: { text: '', color: STICKY_COLORS[0] },
  };
  useStore.getState().addNode(node);
}

export async function addImageNode(meta: string, pos: { x: number; y: number }, blob?: Blob) {
  let ratio = 0.66;
  try {
    const source = blob ?? (await (await fetch((await metaUrl(meta)) ?? '')).blob());
    const bmp = await createImageBitmap(source);
    ratio = bmp.height / bmp.width;
    bmp.close();
  } catch {
    /* 用預設比例 */
  }
  const node: ImageNode = {
    id: newId('m_'),
    type: 'image',
    position: pos,
    width: 340,
    height: Math.round(340 * ratio),
    selected: true,
    data: { meta },
  };
  useStore.getState().addNode(node);
}

/** 重新打開一張已存的圖來標註，存檔後交給 onSaved 換掉原本的檔名 */
export async function annotateExisting(meta: string, title: string, onSaved: (newMeta: string) => void) {
  const url = await metaUrl(meta);
  if (!url) {
    useStore.getState().set({ error: '讀不到這張圖' });
    return;
  }
  const image = await (await fetch(url)).blob();
  useStore.getState().set({
    annotate: {
      image,
      title,
      onSave: async (png) => onSaved(await saveImage(png, 'note')),
    },
  });
}

/** 把剪貼簿貼上的圖掛到卡片上；卡片若沒有預覽圖就順便當作預覽 */
export async function attachImageToCard(cardId: string, blob: Blob) {
  const meta = await saveImage(blob, 'shot');
  const s = useStore.getState();
  const node = s.nodes.find((n) => n.id === cardId);
  if (!isRich(node)) return;
  // 卡片本來沒有封面來源時，順便把這張圖當封面
  const hasPreview = isFolder(node) ? !!node.data.coverFileId : isCard(node) ? !!cardPreviewFile(node.data, s.files) : false;
  s.updateNodeData(cardId, {
    images: [...node.data.images, { id: newId('i_'), meta, ...whoWhen() }],
    ...(!hasPreview && !node.data.customThumb ? { customThumb: meta } : {}),
  });
  s.set({ notice: '截圖已加到卡片' });
}

/** 超過這個大小改交給瀏覽器直接從 Drive 下載，不先讀進記憶體 */
const BIG_DOWNLOAD = 300 * 1024 * 1024;

/**
 * 把檔案下載到電腦。
 * 一般大小的檔案用網站登入的那個 Google 帳號讀取，再交給瀏覽器存檔，
 * 這樣就算瀏覽器同時登入好幾個 Google 帳號也不會拿錯權限。
 * 很大的檔案直接開 Drive 的下載連結，交給瀏覽器的下載管理員（有進度、不佔記憶體）。
 */
export async function downloadFiles(list: CadFile[]) {
  const s = useStore.getState();
  if (!s.storage || !list.length) return;
  for (const [i, f] of list.entries()) {
    const prefix = list.length > 1 ? `(${i + 1}/${list.length}) ` : '';
    if (s.storage.kind === 'drive' && f.size > BIG_DOWNLOAD) {
      window.open(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(f.id)}`, '_blank', 'noopener');
      s.set({ notice: `${prefix}${f.name} 比較大，已交給瀏覽器從 Drive 下載` });
      continue;
    }
    try {
      s.set({ notice: `${prefix}下載中：${f.name}` });
      const buf = await s.storage.download(f, (p) => useStore.getState().set({ notice: `${prefix}下載中 ${Math.round(p * 100)}%：${f.name}` }));
      const url = URL.createObjectURL(new Blob([buf]));
      const a = document.createElement('a');
      a.href = url;
      a.download = f.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      useStore.getState().set({ notice: null, error: `下載 ${f.name} 失敗：` + (e instanceof Error ? e.message : String(e)) });
      return;
    }
  }
  useStore.getState().set({ notice: list.length > 1 ? `${list.length} 個檔案都下載好了` : `已下載：${list[0].name}` });
}
