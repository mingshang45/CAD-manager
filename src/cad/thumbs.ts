import { useEffect, useState } from 'react';
import { cardFiles, cardPreviewFile, metaUrl, metaUrlSync, noteFailure, useStore, type ThumbJob } from '../store';
import { CACHE_PREFIX } from '../storage/drive';
import type { CadFile, CardData } from '../types';
import { cacheTag, fileKey, isImage, pickCoverFile } from './formats';
import { getMeshData, overallProgress } from './loadModel';
import { renderThumb } from './three-utils';

/** 小於這個大小的檔案會自動產生預覽；更大的要使用者按一下才下載 */
export const AUTO_THUMB_LIMIT = 40 * 1024 * 1024;

const queue: CadFile[] = [];
const queued = new Set<string>();
let running = false;

const setJob = (key: string, job: ThumbJob | null) =>
  useStore.setState((s) => {
    const jobs = { ...s.jobs };
    if (job) jobs[key] = job;
    else delete jobs[key];
    return { jobs };
  });

const setThumb = (key: string, url: string) => useStore.setState((s) => ({ thumbs: { ...s.thumbs, [key]: url } }));

async function run() {
  if (running) return;
  running = true;
  while (queue.length) {
    const file = queue.shift()!;
    const key = fileKey(file);
    const { storage, metaNames, zUp } = useStore.getState();
    if (!storage) break;
    try {
      setJob(key, { state: 'loading', text: '準備中' });
      if (isImage(file.name)) {
        // 圖片檔直接當封面，不必轉換
        const buf = await storage.download(file, (f) => setJob(key, { state: 'loading', text: '下載中', progress: f }));
        setThumb(key, URL.createObjectURL(new Blob([buf])));
        setJob(key, null);
        queued.delete(key);
        continue;
      }
      const mesh = await getMeshData(storage, metaNames, file, (stage, f) =>
        setJob(key, {
          state: 'loading',
          text: stage === 'download' ? '下載中' : stage === 'convert' ? '轉換中（估計）' : '讀取快取',
          progress: stage === 'cache' ? undefined : overallProgress(stage, f),
        }),
      );
      const blob = await renderThumb(mesh, zUp);
      setThumb(key, URL.createObjectURL(blob));
      setJob(key, null);
      const name = `${CACHE_PREFIX}thumb-${cacheTag(file)}${key}.png`;
      storage
        .writeMeta(name, blob, 'image/png')
        .then(() => metaNames.add(name))
        .catch(() => {});
    } catch (e) {
      setJob(key, { state: 'error', text: e instanceof Error ? e.message : String(e) });
      noteFailure(file);
    }
    queued.delete(key);
  }
  running = false;
}

export function requestThumb(file: CadFile) {
  const key = fileKey(file);
  if (queued.has(key)) return;
  queued.add(key);
  queue.push(file);
  setJob(key, { state: 'queued', text: '排隊中' });
  void run();
}

const metaLoading = new Set<string>();

/** 確保某個檔案有預覽圖：先找已存的，沒有且檔案不大就自動產生 */
function ensureThumb(file: CadFile) {
  const key = fileKey(file);
  const s = useStore.getState();
  if (s.thumbs[key] || s.jobs[key] || metaLoading.has(key)) return;
  if (isImage(file.name)) {
    if (file.size <= AUTO_THUMB_LIMIT) requestThumb(file);
    return;
  }
  const legacy = `thumb-${cacheTag(file)}${key}.png`;
  const name = s.metaNames.has(CACHE_PREFIX + legacy) ? CACHE_PREFIX + legacy : legacy;
  if (s.metaNames.has(name)) {
    metaLoading.add(key);
    metaUrl(name).then((url) => {
      metaLoading.delete(key);
      if (url) setThumb(key, url);
      else if (file.size <= AUTO_THUMB_LIMIT) requestThumb(file);
    });
  } else if (file.size <= AUTO_THUMB_LIMIT) {
    requestThumb(file);
  }
}

export interface CardThumb {
  url: string | null;
  job: ThumbJob | null;
  previewFile: CadFile | null;
}

/** 卡片要顯示的預覽圖：手動貼的優先，其次是由可預覽檔案自動產生的 */
export function useCardThumb(data: CardData): CardThumb {
  const files = useStore((s) => s.files);
  useStore((s) => s.failTick); // 有檔案轉換失敗時重新挑選
  const list = cardFiles(data, files);
  const previewFile = cardPreviewFile(data, files);
  const cover = useFileThumb(data.customThumb ? null : (previewFile ?? pickCoverFile(list)));
  const custom = useMetaUrl(data.customThumb);
  return { url: custom ?? cover.url, job: cover.job, previewFile };
}

/** 單一檔案的縮圖（3D 檔會產生預覽圖，圖片檔直接顯示） */
export function useFileThumb(file: CadFile | null): { url: string | null; job: ThumbJob | null } {
  const key = file ? fileKey(file) : '';
  const url = useStore((s) => (key ? s.thumbs[key] : undefined)) ?? null;
  const job = useStore((s) => (key ? s.jobs[key] : undefined)) ?? null;
  useEffect(() => {
    if (file) ensureThumb(file);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { url, job };
}

export function useMetaUrl(name: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(name ? metaUrlSync(name) : null);
  useEffect(() => {
    let alive = true;
    if (!name) {
      setUrl(null);
      return;
    }
    setUrl(metaUrlSync(name));
    metaUrl(name).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [name]);
  return url;
}
