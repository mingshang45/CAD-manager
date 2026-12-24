import { useEffect, useState } from 'react';
import type { DiffData } from '../cad/diff';
import type { ViewerRequest } from '../store';
import type { ClipAxis } from './scene';

/**
 * 3D 檢視器縮小時整個元件會被卸載。這裡把「看到哪裡」和「算到一半的差異」存在元件之外，
 * 縮小後計算照常進行，再打開時回到原本的模式，不必重來。
 */
export type Mode = 'single' | 'side' | 'overlay' | 'diff';

export interface ViewState {
  mode: Mode;
  swapped: boolean;
  edgesOn: boolean;
  blend: number;
  tolPct: number;
  fine: boolean;
  align: boolean;
  clipAxis: ClipAxis;
  clipT: number;
  /** 目前這組設定對應的差異計算，縮小後的小方塊靠它顯示進度 */
  diffKey?: string;
}

export const requestKey = (r: ViewerRequest) => r.a + '|' + (r.b ?? '');

const states = new Map<string, ViewState>();
export const loadViewState = (key: string) => states.get(key);
export const saveViewState = (key: string, state: ViewState) => states.set(key, state);

interface DiffJob {
  promise: Promise<DiffData>;
  progress: number;
  done: boolean;
  failed: boolean;
  listeners: Set<() => void>;
}

const jobs = new Map<string, DiffJob>();
/** 差異結果很佔記憶體，只留最近幾組 */
const KEEP = 3;

/** 取得某一組差異；正在算就接上同一個計算，算過就直接拿結果 */
export function getDiff(key: string, start: (onProgress: (f: number) => void) => Promise<DiffData>): Promise<DiffData> {
  const existing = jobs.get(key);
  if (existing && !existing.failed) return existing.promise;
  const job: DiffJob = { promise: null as unknown as Promise<DiffData>, progress: 0, done: false, failed: false, listeners: new Set() };
  const notify = () => job.listeners.forEach((l) => l());
  job.promise = start((f) => {
    job.progress = f;
    notify();
  }).then(
    (data) => {
      job.done = true;
      job.progress = 1;
      notify();
      return data;
    },
    (e) => {
      job.failed = true;
      notify();
      throw e;
    },
  );
  jobs.set(key, job);
  while (jobs.size > KEEP) jobs.delete(jobs.keys().next().value!);
  return job.promise;
}

/** 追蹤某一組差異計算的進度。沒有在算時 running 為 false */
export function useDiffProgress(key: string | undefined): { running: boolean; progress: number } {
  const [, tick] = useState(0);
  useEffect(() => {
    const job = key ? jobs.get(key) : undefined;
    if (!job) return;
    const l = () => tick((n) => n + 1);
    job.listeners.add(l);
    l();
    return () => {
      job.listeners.delete(l);
    };
  }, [key]);
  const job = key ? jobs.get(key) : undefined;
  return { running: !!job && !job.done && !job.failed, progress: job?.progress ?? 0 };
}
