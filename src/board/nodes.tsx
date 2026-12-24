import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  useReactFlow,
  Handle,
  NodeResizer,
  Position,
  type EdgeProps,
  type NodeProps,
} from '@xyflow/react';
import { memo, type CSSProperties } from 'react';
import { baseOf, extOf, formatDate, formatSize, isPreviewable } from '../cad/formats';
import { requestThumb, useCardThumb, useMetaUrl } from '../cad/thumbs';
import { cardFiles, searchMatches, useStore } from '../store';
import { CameraIcon } from './bits';
import { buildPath, insertIndex, pathVertices, type EdgeShape, type Pt } from './edgePath';
import { TagChips } from './Tags';
import type { BlankNode, CardNode, ImageNode, StickyNode, VersionEdge } from '../types';

function Handles() {
  return (
    <>
      <Handle type="target" position={Position.Left} id="left" />
      <Handle type="target" position={Position.Top} id="top" />
      <Handle type="source" position={Position.Right} id="right" />
      <Handle type="source" position={Position.Bottom} id="bottom" />
    </>
  );
}

export const CardNodeView = memo(function CardNodeView({ id, data, selected }: NodeProps<CardNode>) {
  const files = useStore((s) => s.files);
  const picking = useStore((s) => s.pickCompareFrom);
  const list = cardFiles(data, files);
  const { url, job, previewFile } = useCardThumb(data);
  const main = previewFile ?? list[0];

  if (!main) {
    const gone = data.fileIds.map((fid) => data.known?.[fid]).filter((k) => !!k);
    return (
      <div className={'card card-missing' + (selected ? ' selected' : '')}>
        <div className="card-body">
          <div className="missing-badge">已移除或搬走</div>
          {gone.length ? (
            <>
              <div className="card-name gone-name" title={gone.map((k) => k.name).join('\n')}>
                {gone[0].name}
                {gone.length > 1 && <small> 等 {gone.length} 個檔案</small>}
              </div>
              <div className="card-meta break">原本在：{gone[0].path || '（最上層）'}</div>
            </>
          ) : (
            <div className="card-name">（這張卡片建立得比較早，沒有記下檔名）</div>
          )}
          {data.note && <div className="card-note">{data.note}</div>}
        </div>
        <Handles />
      </div>
    );
  }

  const latest = list.reduce((x, y) => (x.modifiedTime > y.modifiedTime ? x : y));
  const size = list.reduce((sum, f) => sum + f.size, 0);
  const cls = [
    'card',
    selected && 'selected',
   
    data.status === 'obsolete' && 'obsolete',
    picking && picking !== id && 'pickable',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cls + (data.color ? ' tinted' : '')} style={data.color ? ({ '--card-accent': data.color } as CSSProperties) : undefined}>
      <div className="card-thumb">
        {url ? (
          <img src={url} alt="" draggable={false} />
        ) : job?.state === 'error' ? (
          <div className="thumb-msg err">
            預覽失敗
            <small>{job.text}</small>
            <span className="thumb-btns">
              <button className="btn btn-small nodrag" onClick={() => previewFile && requestThumb(previewFile)}>
                重試
              </button>
              {list
                .filter((f) => isPreviewable(f.name) && f.id !== previewFile?.id)
                .map((f) => (
                  <button
                    key={f.id}
                    className="btn btn-small btn-primary nodrag"
                    onClick={() => {
                      useStore.getState().updateCard(id, { previewFileId: f.id });
                      requestThumb(f);
                    }}
                  >
                    改用 .{extOf(f.name)}
                  </button>
                ))}
            </span>
          </div>
        ) : job ? (
          <div className="thumb-msg">
            <span className="spinner" />
            {job.text}
            {job.progress !== undefined && (
              <>
                <span className="progress">
                  <i style={{ width: `${Math.round(job.progress * 100)}%` }} />
                </span>
                <small>{Math.round(job.progress * 100)}%</small>
              </>
            )}
          </div>
        ) : previewFile ? (
          <div className="thumb-msg">
            檔案較大（{formatSize(previewFile.size)}）
            <button className="btn btn-small nodrag" onClick={() => requestThumb(previewFile)}>
              產生預覽
            </button>
          </div>
        ) : (
          <div className="thumb-msg">
            <b>.{extOf(main.name)}</b>
            無法直接預覽
            <small>選取卡片後按 Ctrl+V 貼上截圖</small>
          </div>
        )}
        {data.status === 'current' && <span className="tag tag-current tag-right">現行版</span>}
        {data.status === 'obsolete' && <span className="tag tag-obsolete tag-right">已作廢</span>}
        <TagChips ids={data.tagIds} />
      </div>
      <div className="card-body">
        <div className="card-name" title={main.name}>
          {baseOf(main.name)}
        </div>
        <div className="card-meta">
          {formatDate(latest.modifiedTime)}
          {latest.modifiedBy ? ` · ${latest.modifiedBy}` : ''}
        </div>
        <div className="card-foot">
          {list.map((f) => (
            <span key={f.id} className="ext">
              {extOf(f.name)}
            </span>
          ))}
          <span className="card-size">{formatSize(size)}</span>
          {data.images.length > 0 && <span className="card-size with-icon">
              <CameraIcon size={13} /> {data.images.length}
            </span>}
        </div>
        {data.note && <div className="card-note">{data.note}</div>}
      </div>
      <Handles />
    </div>
  );
});

/** 空白卡片：沒有檔案的版本，自己放照片和文字 */
export const BlankNodeView = memo(function BlankNodeView({ data, selected }: NodeProps<BlankNode>) {
  const url = useMetaUrl(data.customThumb);
  const cls = ['card', 'blank-card', selected && 'selected', data.status === 'obsolete' && 'obsolete'].filter(Boolean).join(' ');
  return (
    <div className={cls + (data.color ? ' tinted' : '')} style={data.color ? ({ '--card-accent': data.color } as CSSProperties) : undefined}>
      <div className="card-thumb">
        {url ? (
          <img src={url} alt="" draggable={false} />
        ) : (
          <div className="thumb-msg">
            <CameraIcon />
            還沒有照片
            <small>選取後按 Ctrl+V 貼上，或在右側上傳</small>
          </div>
        )}
        <TagChips ids={data.tagIds} />
        {data.status === 'current' && <span className="tag tag-current tag-right">現行版</span>}
        {data.status === 'obsolete' && <span className="tag tag-obsolete tag-right">已作廢</span>}
      </div>
      <div className="card-body">
        <div className={'card-name' + (data.title ? '' : ' placeholder')}>{data.title || '未命名的版本'}</div>
        {data.images.length > 0 && (
          <div className="card-foot">
            <span className="card-size with-icon">
              <CameraIcon size={13} /> {data.images.length}
            </span>
          </div>
        )}
        {data.note && <div className="card-note">{data.note}</div>}
      </div>
      <Handles />
    </div>
  );
});

export const StickyNodeView = memo(function StickyNodeView({ id, data, selected }: NodeProps<StickyNode>) {
  const update = useStore((s) => s.updateNodeData);
  const remove = useStore((s) => s.removeNode);
  return (
    <div className="sticky" style={{ background: data.color }}>
      <NodeResizer isVisible={selected} minWidth={120} minHeight={80} />
      <div className="sticky-grip">
        <button className="sticky-close nodrag" title="刪除便利貼" aria-label="刪除便利貼" onClick={() => remove(id)}>
          ✕
        </button>
      </div>
      <textarea
        className="nodrag nowheel"
        value={data.text}
        placeholder="寫點筆記…"
        onChange={(e) => update(id, { text: e.target.value })}
      />
      <Handles />
    </div>
  );
});

export const ImageNodeView = memo(function ImageNodeView({ data, selected }: NodeProps<ImageNode>) {
  const url = useMetaUrl(data.meta);
  return (
    <div className={'image-node' + (selected ? ' selected' : '')}>
      <NodeResizer isVisible={selected} minWidth={80} minHeight={60} keepAspectRatio />
      {url ? <img src={url} alt="" draggable={false} /> : <div className="thumb-msg">載入中…</div>}
      <Handles />
    </div>
  );
});

/** 選取線時出現的節點控制點：拖曳調整位置，按兩下刪除 */
interface EdgeGeometry {
  a: Pt;
  b: Pt;
  shape: EdgeShape;
  sourcePosition: Position;
  targetPosition: Position;
}

/** 某張卡片上某個連接點在白板上的位置（線就是從這裡出發或抵達） */
function handlePoint(rf: ReturnType<typeof useReactFlow>, nodeId: string, handleId: string | null | undefined, type: 'source' | 'target'): { pt: Pt; position: Position } | null {
  const n = rf.getInternalNode(nodeId);
  const list = n?.internals.handleBounds?.[type] ?? [];
  const h = list.find((x) => x.id === handleId) ?? list[0];
  if (!n || !h) return null;
  const x = n.internals.positionAbsolute.x + h.x;
  const y = n.internals.positionAbsolute.y + h.y;
  const pt =
    h.position === Position.Left
      ? { x, y: y + h.height / 2 }
      : h.position === Position.Right
        ? { x: x + h.width, y: y + h.height / 2 }
        : h.position === Position.Top
          ? { x: x + h.width / 2, y }
          : { x: x + h.width / 2, y: y + h.height };
  return { pt, position: h.position };
}

/** 收集其他線的所有轉折位置，拖曳節點時可以吸附過去，讓幾條線的轉角對齊 */
function snapTargets(rf: ReturnType<typeof useReactFlow>, exceptEdgeId: string): { x: number[]; y: number[] } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const e of useStore.getState().edges) {
    if (e.id === exceptEdgeId) continue;
    const s = handlePoint(rf, e.source, e.sourceHandle, 'source');
    const t = handlePoint(rf, e.target, e.targetHandle, 'target');
    if (!s || !t) continue;
    for (const v of pathVertices(e.data?.shape ?? 'curve', s.pt, t.pt, e.data?.points ?? [], s.position, t.position)) {
      xs.push(v.x);
      ys.push(v.y);
    }
  }
  return { x: xs, y: ys };
}

/** 選取線時出現的節點控制點：拖曳調整位置，按兩下刪除 */
function Waypoint({ edgeId, index, p, geo }: { edgeId: string; index: number; p: Pt; geo: EdgeGeometry }) {
  const rf = useReactFlow();
  const currentPoints = () => [...(useStore.getState().edges.find((e) => e.id === edgeId)?.data?.points ?? [])];
  const setPoint = (pos: Pt | null) => {
    const pts = currentPoints();
    if (pos) pts[index] = pos;
    else pts.splice(index, 1);
    useStore.getState().updateEdge(edgeId, { points: pts });
  };
  return (
    <div
      className="edge-waypoint nodrag nopan"
      style={{ transform: `translate(-50%, -50%) translate(${p.x}px, ${p.y}px)` }}
      title="拖曳調整；按兩下刪除這個節點"
      onDoubleClick={(e) => {
        e.stopPropagation();
        setPoint(null);
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        const tol = 8 / rf.getZoom();
        const others = snapTargets(rf, edgeId);
        // 這條線本身的端點和其他節點也是吸附對象，方便把線拉直
        const base = currentPoints();
        const own = [geo.a, geo.b, ...base.filter((_, i) => i !== index)];
        const targets = { x: [...others.x, ...own.map((o) => o.x)], y: [...others.y, ...own.map((o) => o.y)] };
        const verticesAt = (pos: Pt) => {
          const pts = [...base];
          pts[index] = pos;
          return pathVertices(geo.shape, geo.a, geo.b, pts, geo.sourcePosition, geo.targetPosition);
        };
        const move = (ev: PointerEvent) => {
          const pos = rf.screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
          // 折線的轉角位置是由節點推算出來的（常常落在節點和端點的正中間）。
          // 所以不是只看節點本身，而是看「移動節點後，線上哪個轉角會靠近別條線的轉角」，再反推節點該放哪裡。
          for (const axis of ['x', 'y'] as const) {
            const now = verticesAt(pos);
            const probe = verticesAt({ ...pos, [axis]: pos[axis] + 1 });
            if (now.length !== probe.length) continue;
            let best: number | null = null;
            now.forEach((v, i) => {
              const rate = probe[i][axis] - v[axis]; // 節點動 1，這個轉角跟著動多少
              if (Math.abs(rate) < 1e-6) return;
              for (const c of targets[axis]) {
                if (Math.abs(c - v[axis]) > tol) continue;
                const shift = (c - v[axis]) / rate;
                if (best === null || Math.abs(shift) < Math.abs(best)) best = shift;
              }
            });
            if (best !== null) pos[axis] += best;
          }
          setPoint({ x: Math.round(pos.x * 100) / 100, y: Math.round(pos.y * 100) / 100 });
        };
        const up = () => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          el.removeEventListener('pointercancel', up);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      }}
    />
  );
}

export function VersionEdgeView({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
  markerEnd,
  markerStart,
}: EdgeProps<VersionEdge>) {
  const rf = useReactFlow();
  // 搜尋時這條線不符合：標籤也跟著變淡（線本身由白板加上 search-dim 樣式）
  const dim = useStore((s) => {
    const m = searchMatches(s);
    return !!m.q && !m.edges.has(id);
  });
  const shape = data?.shape ?? 'curve';
  const pts = data?.points ?? [];
  const a = { x: sourceX, y: sourceY };
  const b = { x: targetX, y: targetY };

  let path: string;
  let labelX: number;
  let labelY: number;
  if (pts.length) {
    const built = buildPath(shape, a, b, pts, sourcePosition, targetPosition);
    path = built.d;
    labelX = built.mid.x;
    labelY = built.mid.y;
  } else if (shape === 'straight') {
    [path, labelX, labelY] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  } else if (shape === 'step') {
    [path, labelX, labelY] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 6 });
  } else {
    [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  }

  const major = data?.kind === 'major';
  const color = major ? '#ea580c' : '#7d8088';
  // 選取時線的粗細不變，這樣調整粗細時看到的就是實際的樣子
  const width = data?.width ?? (major ? 3.5 : 2);
  const dash = data?.dash ?? (data?.auto ? 'dashed' : 'solid');
  const dashArray = dash === 'dashed' ? `${width * 3.5} ${width * 3}` : dash === 'dotted' ? `0.1 ${width * 2.4}` : undefined;

  // 在線上按兩下：在那個位置加一個節點
  const addPoint = (e: React.MouseEvent) => {
    e.stopPropagation();
    const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const next = [...pts];
    next.splice(insertIndex(a, b, pts, p), 0, { x: Math.round(p.x), y: Math.round(p.y) });
    useStore.getState().updateEdge(id, { points: next });
  };

  return (
    <>
      {/* 已選取：在線的外圍加一圈淡藍色光暈 */}
      {selected && <path d={path} fill="none" stroke="#1a9b62" strokeOpacity={0.28} strokeWidth={width + 10} strokeLinecap="round" strokeLinejoin="round" />}
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        markerStart={markerStart}
        interactionWidth={24}
        style={{
          stroke: color,
          strokeWidth: width,
          strokeDasharray: dashArray,
          strokeLinecap: dash === 'dotted' ? 'round' : undefined,
          strokeLinejoin: 'round',
          opacity: data?.auto && !selected ? 0.6 : 1,
        }}
      />
      <path d={path} fill="none" stroke="transparent" strokeWidth={26} style={{ pointerEvents: 'stroke' }} onDoubleClick={addPoint}>
        <title>按兩下可以在這裡加一個節點</title>
      </path>
      {selected && pts.length > 0 && (
        <EdgeLabelRenderer>
          {pts.map((p, i) => (
            <Waypoint key={i} edgeId={id} index={i} p={p} geo={{ a, b, shape, sourcePosition, targetPosition }} />
          ))}
        </EdgeLabelRenderer>
      )}
      {(major || data?.note || data?.auto) && (
        <EdgeLabelRenderer>
          <div
            className={'edge-label' + (major ? ' major' : '') + (selected ? ' selected' : '') + (dim ? ' search-dim' : '')}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {major && <b>大改版</b>}
            {data?.note ? <span>{data.note}</span> : data?.auto ? <span className="hint">依檔名推測</span> : null}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
