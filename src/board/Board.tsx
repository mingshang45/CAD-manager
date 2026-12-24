import { Background, BackgroundVariant, Controls, MiniMap, Panel, ReactFlow, SelectionMode, useReactFlow, useViewport, ViewportPortal } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDate } from '../cad/formats';
import { isPreviewable, pickPreviewFile } from '../cad/formats';
import { DEFAULT_BG, folderFiles, groupOf, isCard, isFolder, isRich, saveImage, searchMatches, useStore } from '../store';
import type { BoardNode, VersionEdge } from '../types';
import { addImageNode, annotateExisting, attachImageToCard, openCompare, openPreview } from './actions';
import { confirmBulk, DRAG_TYPE, type DragPayload } from './Browser';
import { FolderNodeView } from './FolderCard';
import { rectOf, setSnapTolerance } from './guides';
import { BlankNodeView, CardNodeView, ImageNodeView, StickyNodeView, VersionEdgeView } from './nodes';
import { SpacingBox } from './SpacingBox';

const nodeTypes = { card: CardNodeView, folder: FolderNodeView, blank: BlankNodeView, sticky: StickyNodeView, image: ImageNodeView };
const edgeTypes = { version: VersionEdgeView };

const BG_PRESETS = [DEFAULT_BG, '#ffffff', '#fdf6e3', '#e8f1fb', '#eaf5ea', '#e9e5f5', '#2b3240'];

/** 背景夠暗時，格點改用淺色才看得見 */
function isDark(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 128;
}

/** 對齊輔助線：畫在白板座標裡，線寬不隨縮放改變 */
/** 選取群組時，在整組外圍畫一圈虛線框，讓人知道這幾個是綁在一起的 */
function GroupOutlines() {
  const nodes = useStore((s) => s.nodes);
  const { zoom } = useViewport();
  const boxes = new Map<string, { x1: number; y1: number; x2: number; y2: number; n: number }>();
  for (const n of nodes) {
    const g = groupOf(n);
    if (!g || n.hidden || !n.selected) continue;
    const r = rectOf(n);
    const b = boxes.get(g);
    if (!b) boxes.set(g, { x1: r.x, y1: r.y, x2: r.x + r.w, y2: r.y + r.h, n: 1 });
    else Object.assign(b, { x1: Math.min(b.x1, r.x), y1: Math.min(b.y1, r.y), x2: Math.max(b.x2, r.x + r.w), y2: Math.max(b.y2, r.y + r.h), n: b.n + 1 });
  }
  if (!boxes.size) return null;
  const pad = 10 / zoom;
  return (
    <ViewportPortal>
      <svg style={{ position: 'absolute', left: 0, top: 0, width: 1, height: 1, overflow: 'visible', pointerEvents: 'none', zIndex: 999 }}>
        {[...boxes.entries()].map(([g, b]) => (
          <g key={g}>
            <rect
              x={b.x1 - pad}
              y={b.y1 - pad}
              width={b.x2 - b.x1 + pad * 2}
              height={b.y2 - b.y1 + pad * 2}
              rx={8 / zoom}
              fill="none"
              stroke="#1a9b62"
              strokeWidth={1.5 / zoom}
              strokeDasharray={`${6 / zoom} ${4 / zoom}`}
            />
            <text x={b.x1 - pad} y={b.y1 - pad - 6 / zoom} fontSize={12 / zoom} fill="#1a9b62" fontWeight={600}>
              群組 · {b.n}
            </text>
          </g>
        ))}
      </svg>
    </ViewportPortal>
  );
}

function GuideLines() {
  const guides = useStore((s) => s.guides);
  const { zoom } = useViewport();
  if (!guides) return null;
  const w = 1.2 / zoom;
  const cap = 5 / zoom;
  const color = '#ec4899';
  return (
    <ViewportPortal>
      <svg className="guides" style={{ position: 'absolute', left: 0, top: 0, width: 1, height: 1, overflow: 'visible', pointerEvents: 'none', zIndex: 1000 }}>
        {guides.v.map((g, i) => (
          <line key={'v' + i} x1={g.x} x2={g.x} y1={g.y1 - 12 / zoom} y2={g.y2 + 12 / zoom} stroke={color} strokeWidth={w} strokeDasharray={`${5 / zoom} ${4 / zoom}`} />
        ))}
        {guides.h.map((g, i) => (
          <line key={'h' + i} y1={g.y} y2={g.y} x1={g.x1 - 12 / zoom} x2={g.x2 + 12 / zoom} stroke={color} strokeWidth={w} strokeDasharray={`${5 / zoom} ${4 / zoom}`} />
        ))}
        {guides.gaps.map((g, i) => {
          const horizontal = g.y1 === g.y2;
          return (
            <g key={'g' + i} stroke={color} strokeWidth={w * 1.3}>
              <line x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} />
              {horizontal ? (
                <>
                  <line x1={g.x1} x2={g.x1} y1={g.y1 - cap} y2={g.y1 + cap} />
                  <line x1={g.x2} x2={g.x2} y1={g.y1 - cap} y2={g.y1 + cap} />
                </>
              ) : (
                <>
                  <line y1={g.y1} y2={g.y1} x1={g.x1 - cap} x2={g.x1 + cap} />
                  <line y1={g.y2} y2={g.y2} x1={g.x1 - cap} x2={g.x1 + cap} />
                </>
              )}
            </g>
          );
        })}
      </svg>
    </ViewportPortal>
  );
}

function BgPicker() {
  const bg = useStore((s) => s.bg);
  const [open, setOpen] = useState(false);
  return (
    <div className="bg-picker">
      <button className="btn btn-small" onClick={() => setOpen((v) => !v)} title="白板背景顏色" aria-label="白板背景顏色">
        🎨
      </button>
      {open && (
        <div className="bg-pop">
          {BG_PRESETS.map((c) => (
            <button
              key={c}
              className={'swatch' + (c === bg ? ' on' : '')}
              style={{ background: c }}
              onClick={() => useStore.getState().setBg(c)}
              aria-label={'背景 ' + c}
            />
          ))}
          <label className="swatch swatch-custom" title="自訂顏色">
            <input type="color" value={bg} onChange={(e) => useStore.getState().setBg(e.target.value)} />＋
          </label>
        </div>
      )}
    </div>
  );
}

export function Board() {
  const rawNodes = useStore((s) => s.nodes);
  const rawEdges = useStore((s) => s.edges);
  // 搜尋時，不符合的項目和線都變淡（只改畫面上的樣式，不會存進白板）
  const match = useStore((s) => searchMatches(s));
  const nodes = useMemo(
    () => (match.q ? rawNodes.map((n) => (match.nodes.has(n.id) ? n : { ...n, className: 'search-dim' })) : rawNodes),
    [rawNodes, match],
  );
  const edges = useMemo(
    () => (match.q ? rawEdges.map((e) => (match.edges.has(e.id) ? e : { ...e, className: 'search-dim' })) : rawEdges),
    [rawEdges, match],
  );
  const onNodesChange = useStore((s) => s.onNodesChange);
  const onEdgesChange = useStore((s) => s.onEdgesChange);
  const onConnect = useStore((s) => s.onConnect);
  const picking = useStore((s) => s.pickCompareFrom);
  const rf = useReactFlow<BoardNode, VersionEdge>();
  const storage = useStore((s) => s.storage);
  const boardId = useStore((s) => s.boardId);
  const bg = useStore((s) => s.bg);
  const preview = useStore((s) => s.preview);
  const empty = nodes.length === 0;
  const [panning, setPanning] = useState(false);

  // 用右鍵或中鍵拖曳畫面時，游標變成抓取的手，讓人知道有在拖
  useEffect(() => {
    const stop = () => setPanning(false);
    window.addEventListener('pointerup', stop);
    window.addEventListener('mouseup', stop);
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('mouseup', stop);
      window.removeEventListener('blur', stop);
    };
  }, []);
  // 用右鍵或中鍵拖曳畫面時，顯示一個跟著滑鼠走的標記
  const boardRef = useRef<HTMLDivElement>(null);
  const handRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const hand = handRef.current;
    const place = (e: MouseEvent) => {
      if (hand) hand.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`;
    };
    const down = (e: MouseEvent) => {
      if (e.button !== 1 && e.button !== 2) return;
      // 另外顯示一個跟著滑鼠走的「移動中」標記。
      // 系統游標在按住滑鼠時不一定會換，這個標記是網頁自己畫的，一定看得到。
      if (hand) {
        place(e);
        hand.style.display = 'flex';
        window.addEventListener('pointermove', place, true);
      }
    };
    const up = () => {
      if (hand) hand.style.display = 'none';
      window.removeEventListener('pointermove', place, true);
    };
    el.addEventListener('pointerdown', down, true);
    el.addEventListener('mousedown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('mouseup', up, true);
    window.addEventListener('blur', up);
    return () => {
      up();
      el.removeEventListener('pointerdown', down, true);
      el.removeEventListener('mousedown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('mouseup', up, true);
      window.removeEventListener('blur', up);
    };
  }, []);

  // 開啟或重新載入白板後，把全部卡片收進畫面
  useEffect(() => {
    const t = setTimeout(() => void rf.fitView({ padding: '48px', maxZoom: 1 }), 150);
    return () => clearTimeout(t);
  }, [rf, storage, boardId, preview?.entry.name]);

  // 從剪貼簿貼上截圖：有選卡片就掛到卡片上，否則直接放到白板
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      const s = useStore.getState();
      if ((s.viewer && !s.viewerMin) || s.annotate) return;
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
      const blob = item?.getAsFile();
      if (!blob) return;
      e.preventDefault();
      try {
        const selected = s.nodes.filter((n) => n.selected);
        if (selected.length === 1 && isRich(selected[0])) {
          await attachImageToCard(selected[0].id, blob);
        } else {
          const meta = await saveImage(blob, 'shot');
          const pos = rf.screenToFlowPosition({ x: window.innerWidth / 2 - 330, y: window.innerHeight / 2 - 120 });
          await addImageNode(meta, pos, blob);
        }
      } catch (err) {
        s.set({ error: '貼上失敗：' + (err instanceof Error ? err.message : String(err)) });
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [rf]);

  return (
    <div
      ref={boardRef}
      className={'board' + (picking ? ' picking' : '') + (isDark(bg) ? ' dark' : '') + (panning ? ' panning' : '')}
      onPointerDownCapture={(e) => (e.button === 1 || e.button === 2) && setPanning(true)}
      onMouseDownCapture={(e) => (e.button === 1 || e.button === 2) && setPanning(true)}
      // 右鍵用來拖曳畫面，所以不要跳出瀏覽器的右鍵選單
      onContextMenu={(e) => e.preventDefault()}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DRAG_TYPE)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={(e) => {
        const raw = e.dataTransfer.getData(DRAG_TYPE);
        if (!raw) return;
        e.preventDefault();
        if (useStore.getState().preview) return;
        const payload = JSON.parse(raw) as DragPayload;
        const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
        const pos = { x: p.x - 120, y: p.y - 90 };
        if (payload.folder) {
          // 資料夾：先問要變成一張版本卡片，還是每個檔案各一張
          useStore.getState().set({ folderDrop: { folder: payload.folder, ids: payload.ids, pos } });
        } else if (confirmBulk(payload.ids.length)) {
          useStore.getState().addFiles(payload.ids, pos);
        }
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={(_, node) => {
          const s = useStore.getState();
          s.set({ focusId: node.id });
          const from = s.nodes.find((n) => n.id === s.pickCompareFrom);
          if (from && node.id !== from.id) {
            if (isCard(from) && isCard(node)) {
              openCompare(from.id, node.id);
            } else if (isFolder(from) && isFolder(node)) {
              // 兩個版本：選取兩張卡片，右側會列出零件對照表
              s.set({ nodes: s.nodes.map((n) => ({ ...n, selected: n.id === from.id || n.id === node.id })), pickCompareFrom: null });
            } else {
              s.set({ notice: '要選同一種卡片才能比較（檔案對檔案、版本對版本）', pickCompareFrom: null });
            }
            return;
          }
          if (isCard(node) && node.data.isNew) s.updateCard(node.id, { isNew: false });
        }}
        onNodeDoubleClick={(_, node) => {
          const s = useStore.getState();
          if (isCard(node)) {
            openPreview(node.id);
          } else if (isFolder(node) && node.data.compact) {
            s.locate(s.storage?.folders?.get(node.data.folderId) ?? node.data.path);
          } else if (isFolder(node)) {
            const cover = node.data.coverFileId ? s.files[node.data.coverFileId] : pickPreviewFile(folderFiles(node.data, s.files, s.storage).filter((f) => f.size <= 40 * 1024 * 1024));
            if (cover && isPreviewable(cover.name)) s.set({ viewer: { a: cover.id, target: node.id } });
            else s.set({ notice: '這個版本沒有設定可 3D 預覽的封面。請在右側檔案清單挑一個檔案按「3D」。' });
          } else if (node.type === 'image') {
            void annotateExisting(node.data.meta, '白板圖片', (meta) => s.updateNodeData(node.id, { meta }));
          }
        }}
        // 畫面真的開始被拖動時也會觸發（滾輪縮放不算）
        onMoveStart={(e) => e && e.type !== 'wheel' && setPanning(true)}
        onMoveEnd={() => setPanning(false)}
        onNodeDragStart={() => setSnapTolerance(6 / rf.getZoom())}
        onNodeDragStop={() => useStore.getState().guides && useStore.getState().set({ guides: null })}
        onPaneClick={() => useStore.getState().pickCompareFrom && useStore.getState().set({ pickCompareFrom: null })}
        onBeforeDelete={async ({ nodes: del }) => {
          // 卡片上有說明或標註圖時先確認，避免誤按 Delete 把紀錄弄丟
          const withNotes = del.filter((n) => isRich(n) && (n.data.note || n.data.images.length)).length;
          return !withNotes || window.confirm(`有 ${withNotes} 張卡片帶有說明或標註圖，移除後這些紀錄會一併消失。確定要移除嗎？`);
        }}
        fitView
        fitViewOptions={{ padding: '48px', maxZoom: 1 }}
        minZoom={0.04}
        maxZoom={2.5}
        onlyRenderVisibleElements
        deleteKeyCode={preview ? null : ['Delete', 'Backspace']}
        multiSelectionKeyCode={['Shift', 'Control', 'Meta']}
        // 右鍵或中鍵拖曳移動畫面；左鍵在空白處拖曳是框選
        panOnDrag={[1, 2]}
        selectionOnDrag
        selectionMode={SelectionMode.Partial}
        nodesDraggable={!preview}
        nodesConnectable={!preview}
        connectionRadius={36}
        // 按兩下保留給「開啟預覽」和「在線上加節點」，不要順便放大畫面
        zoomOnDoubleClick={false}
        proOptions={{ hideAttribution: false }}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.5} color={isDark(bg) ? '#566074' : '#c3cbd6'} bgColor={bg} />
        {!preview && (
          <Panel position="top-right">
            <BgPicker />
          </Panel>
        )}
        <GuideLines />
        <GroupOutlines />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable style={{ width: 150, height: 104 }} nodeColor={(n) => (n.type === 'sticky' ? '#fde68a' : n.type === 'image' ? '#c7d2fe' : n.type === 'folder' ? '#6366f1' : n.type === 'blank' ? '#14b8a6' : '#94a3b8')} />
      </ReactFlow>
      {preview && (
        <div className="preview-banner">
          <span>
            正在檢視 <b>{formatDate(preview.entry.at)}</b> 的版本（唯讀）
          </span>
          <button
            className="btn btn-small btn-primary"
            onClick={() => {
              if (window.confirm('要把白板還原成這個版本嗎？\n\n目前的內容會先存進編輯紀錄，之後還可以再換回來。')) useStore.getState().restorePreview();
            }}
          >
            還原成這個版本
          </button>
          <button className="btn btn-small" onClick={() => useStore.getState().exitPreview()}>
            返回目前版本
          </button>
        </div>
      )}
      {empty && !preview && (
        <div className="board-empty">
          <b>這張白板還是空的</b>
          從左邊把一個版本的資料夾拖進來，就會變成一張版本卡片。
          <br />
          建議一張白板放一個專案。
        </div>
      )}
      <SpacingBox />
      <div ref={handRef} className="pan-hand" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" />
        </svg>
      </div>
      {picking && <div className="pick-banner">點選另一張卡片來比較（按空白處取消）</div>}
    </div>
  );
}
