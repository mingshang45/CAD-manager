import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { boundsOf, buildDiffView, computeDiff, type DiffData } from '../cad/diff';
import { baseOf, extOf, formatDate, formatSize, isPreviewable } from '../cad/formats';
import { getMeshData, overallProgress } from '../cad/loadModel';
import type { MeshData } from '../cad/meshdata';
import { buildEdges, buildGeometry, buildMesh, EDGE_TRI_LIMIT, solidMaterial, triCount } from '../cad/three-utils';
import { isRich, newId, noteFailure, saveImage, useStore, whoWhen } from '../store';
import type { CadFile } from '../types';
import { CadView, type ClipAxis } from './scene';
import { minimizeViewer, removeFromTray } from './Tray';
import { getDiff, loadViewState, requestKey, saveViewState, type Mode } from './session';


const COLOR_A = 0xf97316;
const COLOR_B = 0x2563eb;

function useFile(fileId: string | undefined): CadFile | null {
  return useStore((s) => (fileId ? (s.files[fileId] ?? null) : null));
}

function useMesh(file: CadFile | null) {
  const [mesh, setMesh] = useState<MeshData | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    let alive = true;
    setMesh(null);
    setError('');
    setProgress(0);
    if (!file) return;
    const { storage, metaNames } = useStore.getState();
    if (!storage) return;
    setStatus('準備中…');
    getMeshData(storage, metaNames, file, (stage, f) => {
      if (!alive) return;
      setProgress(overallProgress(stage, f));
      setStatus(stage === 'download' ? `下載中（${(file.size / 1e6).toFixed(0)} MB）` : stage === 'convert' ? '轉換中（進度為估計值）' : '讀取快取…');
    }, 'interactive').then(
      (m) => alive && (setMesh(m), setStatus(''), setProgress(1)),
      (e) => {
        noteFailure(file);
        if (alive) {
          setError(e instanceof Error ? e.message : String(e));
          setStatus('');
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [file]);
  return { mesh, status, error, progress };
}

export function Viewer() {
  const req = useStore((s) => s.viewer)!;
  const zUp = useStore((s) => s.zUp);
  const annotating = useStore((s) => !!s.annotate);
  const minimized = useStore((s) => s.viewerMin);
  // 這個檢視之前如果開過（例如縮小後再打開），沿用當時的模式和設定
  const saved = loadViewState(requestKey(req));
  const [swapped, setSwapped] = useState(saved?.swapped ?? false);
  const idA = req.b && swapped ? req.b : req.a;
  const idB = req.b ? (swapped ? req.a : req.b) : undefined;
  const compare = !!idB;

  const fileA = useFile(idA);
  const fileB = useFile(idB);
  const A = useMesh(fileA);
  const B = useMesh(compare ? fileB : null);

  const [mode, setMode] = useState<Mode>(saved?.mode ?? (compare ? 'side' : 'single'));
  const [edgesOn, setEdgesOn] = useState(saved?.edgesOn ?? true);
  const [blend, setBlend] = useState(saved?.blend ?? 0.5);
  const [tolPct, setTolPct] = useState(saved?.tolPct ?? 0.2);
  const [fine, setFine] = useState(saved?.fine ?? false);
  const [align, setAlign] = useState(saved?.align ?? false);
  const [clipAxis, setClipAxis] = useState<ClipAxis>(saved?.clipAxis ?? '');
  const [clipT, setClipT] = useState(saved?.clipT ?? 0.5);
  // 正在重建畫面（切換模式、開關輪廓線等）。大模型要算幾秒，先讓按鈕和「處理中」顯示出來
  const [working, setWorking] = useState(false);
  const [diff, setDiff] = useState<{ key: string; data: DiffData } | null>(null);
  const [diffProgress, setDiffProgress] = useState<number | null>(null);
  const [diffStats, setDiffStats] = useState<{ added: number; removed: number } | null>(null);
  const [toast, setToast] = useState('');

  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<CadView | null>(null);
  const overlayMats = useRef<{ a: THREE.MeshStandardMaterial; b: THREE.MeshStandardMaterial } | null>(null);

  useEffect(() => {
    const view = new CadView(canvasRef.current!, hostRef.current!);
    viewRef.current = view;
    return () => {
      view.dispose();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if (e.key === 'Escape' && !s.annotate && !s.viewerMin) s.set({ viewer: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 對齊：把舊版的外框中心移到新版的外框中心（兩版匯出原點不同時使用）
  const offsetA = useMemo(() => {
    if (!align || !A.mesh || !B.mesh) return new THREE.Vector3();
    const ca = boundsOf(A.mesh).getCenter(new THREE.Vector3());
    const cb = boundsOf(B.mesh).getCenter(new THREE.Vector3());
    return cb.sub(ca);
  }, [align, A.mesh, B.mesh]);

  const diffKey = `${fileA?.id}|${fileA?.version}|${fileB?.id}|${fileB?.version}|${align}|${fine}`;

  useEffect(() => {
    saveViewState(requestKey(req), { mode, swapped, edgesOn, blend, tolPct, fine, align, clipAxis, clipT, diffKey: mode === 'diff' ? diffKey : undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, swapped, edgesOn, blend, tolPct, fine, align, clipAxis, clipT, diffKey]);
  const ready = !!A.mesh && (!compare || !!B.mesh);

  // 差異模式第一次進入時才計算
  useEffect(() => {
    if (mode !== 'diff' || !A.mesh || !B.mesh || diff?.key === diffKey) return;
    let alive = true;
    setDiffProgress(0);
    // 計算掛在元件之外：縮小視窗後照常進行，再打開時直接接上，不會重算
    const meshA = A.mesh;
    const meshB = B.mesh;
    const progress = (f: number) => alive && setDiffProgress(f);
    getDiff(diffKey, (report) =>
      computeDiff(meshA, meshB, offsetA, fine ? 320 : 140, (f) => {
        report(f);
        progress(f);
      }),
    ).then(
      (data) => {
        if (!alive) return;
        setDiff({ key: diffKey, data });
        setDiffProgress(null);
      },
      (e) => {
        if (!alive) return;
        setDiffProgress(null);
        setToast('差異計算失敗：' + (e instanceof Error ? e.message : String(e)));
      },
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, A.mesh, B.mesh, diffKey]);

  // 依模式組出畫面內容
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !ready) return;
    const build = () => {
    overlayMats.current = null;
    setDiffStats(null);

    const plain = (m: MeshData, offset?: THREE.Vector3) => {
      const group = new THREE.Group();
      const mesh = buildMesh(m);
      group.add(mesh);
      if (edgesOn && triCount(m) <= EDGE_TRI_LIMIT) group.add(buildEdges(mesh.geometry));
      if (offset) group.position.copy(offset);
      return group;
    };

    if (mode === 'single' || !B.mesh) {
      view.setContent([plain(A.mesh!)], null);
    } else if (mode === 'side') {
      view.setContent([plain(A.mesh!, offsetA)], [plain(B.mesh)]);
    } else if (mode === 'overlay') {
      const matA = solidMaterial(COLOR_A, { transparent: true });
      const matB = solidMaterial(COLOR_B, { transparent: true });
      const meshA = new THREE.Mesh(buildGeometry(A.mesh!), matA);
      meshA.position.copy(offsetA);
      const meshB = new THREE.Mesh(buildGeometry(B.mesh), matB);
      overlayMats.current = { a: matA, b: matB };
      applyBlend(overlayMats.current, meshA, meshB, blend);
      view.setContent([meshA, meshB], null);
    } else if (mode === 'diff') {
      if (diff?.key !== diffKey) {
        view.setContent([plain(B.mesh)], null);
        return;
      }
      const tol = (diff.data.diag * tolPct) / 100;
      const dv = buildDiffView(diff.data, tol);
      const objs: THREE.Object3D[] = [
        new THREE.Mesh(dv.current, solidMaterial(0xffffff, { vertexColors: true })),
      ];
      if (dv.removed) {
        const removed = new THREE.Mesh(
          dv.removed,
          new THREE.MeshStandardMaterial({
            color: 0xdc2626,
            transparent: true,
            opacity: 0.6,
            side: THREE.DoubleSide,
            depthWrite: false,
            roughness: 0.7,
          }),
        );
        removed.renderOrder = 2;
        objs.push(removed);
      }
      setDiffStats({ added: dv.addedRatio, removed: dv.removedRatio });
      view.setContent(objs, null);
    }
    };
    // 先讓「處理中」畫出來，下一拍才做真正耗時的建構
    setWorking(true);
    const timer = setTimeout(() => {
      try {
        build();
      } finally {
        setWorking(false);
      }
    }, 40);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, A.mesh, B.mesh, mode, edgesOn, offsetA, diff, diffKey, tolPct]);

  useEffect(() => {
    const view = viewRef.current;
    const mats = overlayMats.current;
    if (!view || !mats) return;
    applyBlend(mats, null, null, blend);
    view.requestRender();
  }, [blend]);

  useEffect(() => {
    viewRef.current?.setZUp(zUp);
    if (ready) viewRef.current?.fit();
  }, [zUp, ready]);

  useEffect(() => {
    if (ready) viewRef.current?.setClip(clipAxis, clipT);
  }, [clipAxis, clipT, ready, mode, diff, edgesOn]);

  const close = () => useStore.getState().set({ viewer: null, viewerMin: false });

  // 這個檢視如果原本縮在右下角，展開後就從那裡移除
  useEffect(() => {
    removeFromTray(req);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 縮小期間載入完成時通知一聲；重新展開時，畫面大小變了要重新置中
  const wasReady = useRef(false);
  useEffect(() => {
    if (ready && !wasReady.current && useStore.getState().viewerMin) {
      useStore.getState().set({ notice: `「${fileB?.name ?? fileA?.name}」載入完成，點右下角的方塊開啟` });
    }
    wasReady.current = ready;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  useEffect(() => {
    if (minimized) return;
    const t = requestAnimationFrame(() => viewRef.current?.fit());
    return () => cancelAnimationFrame(t);
  }, [minimized]);

  const snapshot = async () => {
    const view = viewRef.current;
    if (!view) return;
    const blob = await view.snapshot();
    const target = req.target;
    useStore.getState().set({
      annotate: {
        image: blob,
        title: compare ? `${fileA?.name} → ${fileB?.name}` : (fileA?.name ?? ''),
        onSave: async (png) => {
          const meta = await saveImage(png, 'note');
          const s = useStore.getState();
          const node = s.nodes.find((n) => n.id === target);
          if (target && isRich(node)) {
            s.updateNodeData(target, { images: [...node.data.images, { id: newId('i_'), meta, ...whoWhen() }] });
            setToast('已存到卡片的標註圖');
          } else {
            // 沒有對應的卡片時，直接放到白板上
            const { addImageNode } = await import('../board/actions');
            await addImageNode(meta, { x: 0, y: 0 }, png);
            setToast('已放到白板上');
          }
        },
      },
    });
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const missing = !fileA ? '舊版' : compare && !fileB ? '新版' : '';
  const error = A.error || B.error;
  // 失敗時，找同資料夾、同主檔名的其他格式（例如 .stp 失敗就改用 .3dm）
  const allFiles = useStore((s) => s.files);
  const sibling = (f: CadFile | null) => {
    if (!f) return null;
    const base = baseOf(f.name).toLowerCase();
    return (
      Object.values(allFiles).find(
        (o) => o.id !== f.id && o.path === f.path && baseOf(o.name).toLowerCase() === base && isPreviewable(o.name),
      ) ?? null
    );
  };
  const altA = A.error ? sibling(fileA) : null;
  const altB = compare && B.error ? sibling(fileB) : null;
  const canSwitch = (A.error ? !!altA : true) && (compare && B.error ? !!altB : true) && (!!altA || !!altB);
  const loadPct = Math.round((compare ? (A.progress + B.progress) / 2 : A.progress) * 100);
  const loadingText = [A.status && (compare ? `舊版：${A.status}` : A.status), B.status && `新版：${B.status}`]
    .filter(Boolean)
    .join('　');

  return (
    <>
    <div className="modal" style={{ visibility: annotating ? 'hidden' : 'visible', display: minimized ? 'none' : undefined }}>
      <div className="viewer">
        <header className="viewer-head">
          {compare ? (
            <div className="viewer-titles">
              <span className="chip chip-a" title={fileA?.name}>
                舊　{fileA?.name ?? '—'}
                <small>{fileA && formatDate(fileA.modifiedTime)}</small>
              </span>
              <button className="btn btn-ghost" onClick={() => setSwapped((v) => !v)} title="交換新舊">
                ⇄
              </button>
              <span className="chip chip-b" title={fileB?.name}>
                新　{fileB?.name ?? '—'}
                <small>{fileB && formatDate(fileB.modifiedTime)}</small>
              </span>
            </div>
          ) : (
            <div className="viewer-titles">
              <strong>{fileA?.name}</strong>
              <small>{fileA && formatDate(fileA.modifiedTime)}</small>
            </div>
          )}
          {compare && (
            <div className="seg">
              {(
                [
                  ['side', '並排'],
                  ['overlay', '疊合'],
                  ['diff', '差異'],
                ] as [Mode, string][]
              ).map(([m, label]) => (
                <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          <button
            className="btn btn-ghost viewer-close"
            onClick={() => minimizeViewer(req)}
            title="縮小到角落，載入期間可以繼續操作白板"
            aria-label="縮小"
          >
            –
          </button>
          <button className="btn btn-ghost viewer-close" onClick={close} title="關閉 (Esc)">
            ✕
          </button>
        </header>

        <div className="viewer-stage" ref={hostRef}>
          <canvas ref={canvasRef} />
          {mode === 'side' && ready && <div className="split-line" />}
          {mode === 'side' && ready && (
            <>
              <span className="side-label left chip-a">舊版</span>
              <span className="side-label right chip-b">新版</span>
            </>
          )}
          {mode === 'diff' && ready && diff?.key === diffKey && (
            <div className="legend">
              <span>
                <i style={{ background: '#bdc4cf' }} />
                沒變
              </span>
              <span>
                <i style={{ background: '#17a34a' }} />
                新版新增／改動
              </span>
              <span>
                <i style={{ background: '#dc2626' }} />
                舊版有、新版移除
              </span>
              {diffStats && diffStats.added === 0 && diffStats.removed === 0 && <b>在這個容許值下，兩版幾何相同</b>}
            </div>
          )}
          {(missing || error || loadingText || diffProgress !== null || working) && (
            <div className={'stage-msg' + ((loadingText || diffProgress !== null) && !missing && !error ? ' with-action' : '')}>
              {missing ? (
                <p>{missing}沒有可預覽的檔案。請在同一資料夾放一份同名的 STEP 檔。</p>
              ) : error ? (
                <div className="alt-files">
                  <p className="err">無法顯示：{error}</p>
                  {canSwitch && (
                    <button
                      className="btn btn-primary"
                      onClick={() =>
                        useStore.getState().set({
                          viewer: { a: altA?.id ?? idA, b: compare ? (altB?.id ?? idB) : undefined, target: req.target },
                        })
                      }
                    >
                      改用 .{extOf((altA ?? altB)!.name)} 檔{compare ? '比較' : '預覽'}（{formatSize((altA?.size ?? 0) + (altB?.size ?? 0))}）
                    </button>
                  )}
                </div>
              ) : diffProgress !== null ? (
                <p className="busy-msg">
                  <span className="busy-row">
                    <span className="spinner" />
                    計算差異中 {Math.round(diffProgress * 100)}%
                  </span>
                  <span className="progress progress-wide">
                    <i style={{ width: `${Math.round(diffProgress * 100)}%` }} />
                  </span>
                  <span className="muted small">模型越大越久。可以縮小視窗先做別的事，計算會繼續。</span>
                  <button className="btn btn-small stage-min" onClick={() => minimizeViewer(req)}>
                    縮小視窗
                  </button>
                </p>
              ) : working && !loadingText ? (
                <p className="busy-msg">
                  <span className="busy-row">
                    <span className="spinner" />
                    處理中…
                  </span>
                </p>
              ) : (
                <p>
                  {loadingText}
                  <span className="progress progress-wide">
                    <i style={{ width: `${loadPct}%` }} />
                  </span>
                  <span className="muted small">{loadPct}%　第一次開啟要下載並轉換，之後任何人開這一版都會直接讀快取</span>
                  <button className="btn btn-small stage-min" onClick={() => minimizeViewer(req)}>
                    縮小視窗，先做別的事
                  </button>
                </p>
              )}
            </div>
          )}
          {toast && <div className="toast">{toast}</div>}
        </div>

        <footer className="viewer-tools">
          {mode === 'overlay' && (
            <label className="tool grow">
              <span className="chip-a dot" />舊
              <input type="range" min={0} max={1} step={0.01} value={blend} onChange={(e) => setBlend(+e.target.value)} />
              新<span className="chip-b dot" />
            </label>
          )}
          {mode === 'diff' && (
            <>
              <label className="tool">
                靈敏度
                <input
                  type="range"
                  min={0.02}
                  max={2}
                  step={0.02}
                  value={2.02 - tolPct}
                  onChange={(e) => setTolPct(+(2.02 - +e.target.value).toFixed(2))}
                  title="往右越靈敏，越小的改動也會標出來"
                />
              </label>
              <label className="tool">
                <input type="checkbox" checked={fine} onChange={(e) => setFine(e.target.checked)} />
                精細（較慢）
              </label>
            </>
          )}
          {compare && (
            <label className="tool" title="兩版匯出時原點不同才需要打開">
              <input type="checkbox" checked={align} onChange={(e) => setAlign(e.target.checked)} />
              對齊中心
            </label>
          )}
          {(mode === 'single' || mode === 'side') && (
            <label className="tool">
              <input type="checkbox" checked={edgesOn} onChange={(e) => setEdgesOn(e.target.checked)} />
              輪廓線
            </label>
          )}
          <label className="tool">
            剖面
            <select value={clipAxis} onChange={(e) => setClipAxis(e.target.value as ClipAxis)}>
              <option value="">關</option>
              <option value="x">X</option>
              <option value="y">Y</option>
              <option value="z">Z</option>
            </select>
            {clipAxis && (
              <input type="range" min={0} max={1} step={0.005} value={clipT} onChange={(e) => setClipT(+e.target.value)} />
            )}
          </label>
          <label className="tool" title="SolidWorks 匯出的檔案通常是 Y 軸朝上，Rhino 是 Z 軸朝上">
            <input
              type="checkbox"
              checked={zUp}
              onChange={(e) => {
                localStorage.setItem('cadboard.zUp', e.target.checked ? '1' : '0');
                useStore.getState().set({ zUp: e.target.checked });
              }}
            />
            Z 軸朝上
          </label>
          <span className="spacer" />
          <button className="btn" onClick={() => viewRef.current?.fit()}>
            置中
          </button>
          <button className="btn btn-primary" onClick={snapshot} disabled={!ready}>
            截圖並標註
          </button>
        </footer>
      </div>
    </div>
    </>
  );
}

/** 疊合模式：滑桿在中間時兩版都半透明，拉到兩端則只看其中一版 */
function applyBlend(
  mats: { a: THREE.MeshStandardMaterial; b: THREE.MeshStandardMaterial },
  meshA: THREE.Mesh | null,
  meshB: THREE.Mesh | null,
  t: number,
) {
  const set = (mat: THREE.MeshStandardMaterial, opacity: number) => {
    mat.opacity = opacity;
    mat.visible = opacity > 0.02;
    mat.depthWrite = opacity > 0.97;
  };
  set(mats.a, 1 - t);
  set(mats.b, t);
  if (meshA) meshA.renderOrder = 1;
  if (meshB) meshB.renderOrder = 2;
}
