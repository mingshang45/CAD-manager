import { useEffect, useState } from 'react';
import { getMeshData, overallProgress } from '../cad/loadModel';
import { noteFailure, useStore, type ViewerRequest } from '../store';
import type { CadFile } from '../types';
import { loadViewState, requestKey, useDiffProgress } from './session';

const sameRequest = (x: ViewerRequest, y: ViewerRequest) => x.a === y.a && x.b === y.b;

/** 把一個 3D 檢視縮小到右下角。可以同時放好幾個，各自在背景繼續載入 */
export function minimizeViewer(req: ViewerRequest) {
  useStore.setState((s) => ({
    viewer: null,
    tray: s.tray.some((t) => sameRequest(t, req)) ? s.tray : [...s.tray, req],
  }));
}

export function removeFromTray(req: ViewerRequest) {
  useStore.setState((s) => ({ tray: s.tray.filter((t) => !sameRequest(t, req)) }));
}

/** 右下角的載入清單：每個縮小的檢視一個小方塊，顯示各自的進度 */
export function LoadTray() {
  const tray = useStore((s) => s.tray);
  if (!tray.length) return null;
  return (
    <div className="tray">
      {tray.length > 1 && <div className="tray-count">背景載入中：{tray.length} 個</div>}
      {tray.map((req) => (
        <TrayChip key={req.a + '|' + (req.b ?? '')} req={req} />
      ))}
    </div>
  );
}

interface LoadState {
  progress: number;
  text: string;
  done: boolean;
  error: string;
}

function useLoad(file: CadFile | null): LoadState {
  const [state, setState] = useState<LoadState>({ progress: 0, text: '準備中', done: !file, error: '' });
  useEffect(() => {
    if (!file) return;
    let alive = true;
    const { storage, metaNames } = useStore.getState();
    if (!storage) return;
    getMeshData(
      storage,
      metaNames,
      file,
      (stage, f) => alive && setState({ progress: overallProgress(stage, f), text: stage === 'download' ? '下載中' : stage === 'convert' ? '轉換中（估計）' : '讀取快取', done: false, error: '' }),
      'interactive',
    ).then(
      () => alive && setState({ progress: 1, text: '', done: true, error: '' }),
      (e) => {
        noteFailure(file);
        if (alive) setState({ progress: 0, text: '', done: false, error: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file?.id, file?.version]);
  return state;
}

function TrayChip({ req }: { req: ViewerRequest }) {
  const fileA = useStore((s) => s.files[req.a] ?? null);
  const fileB = useStore((s) => (req.b ? (s.files[req.b] ?? null) : null));
  const A = useLoad(fileA);
  const B = useLoad(fileB);
  const error = A.error || B.error;
  // 縮小前如果正在算差異，計算會在背景繼續，這裡接著顯示它的進度
  const diff = useDiffProgress(loadViewState(requestKey(req))?.diffKey);
  const loaded = A.done && B.done && !error;
  const done = loaded && !diff.running;
  const pct = Math.round((loaded ? diff.progress : req.b ? (A.progress + B.progress) / 2 : A.progress) * 100);
  const name = req.b ? `${fileA?.name ?? '?'} ↔ ${fileB?.name ?? '?'}` : (fileA?.name ?? '（檔案已不在）');

  useEffect(() => {
    if (done) useStore.getState().set({ notice: `「${name}」已完成，點右下角的方塊開啟` });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  const open = () => {
    removeFromTray(req);
    useStore.getState().set({ viewer: req });
  };

  return (
    <div className={'viewer-chip' + (error ? ' err' : done ? ' done' : '')}>
      <button className="viewer-chip-main" onClick={open} title="展開 3D 檢視">
        {!done && !error && <span className="spinner" />}
        <span className="viewer-chip-text">
          <b>{name}</b>
          <small>{error ? '載入失敗，點一下查看' : done ? '完成，點一下開啟' : `${loaded ? '計算差異中' : A.done ? B.text : A.text}　${pct}%`}</small>
          {!done && !error && (
            <span className="progress">
              <i style={{ width: `${pct}%` }} />
            </span>
          )}
        </span>
      </button>
      <button className="viewer-chip-close" onClick={() => removeFromTray(req)} title="關閉" aria-label="關閉 3D 檢視">
        ✕
      </button>
    </div>
  );
}
