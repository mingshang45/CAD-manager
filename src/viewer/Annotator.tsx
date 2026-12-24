import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';

type Tool = 'pen' | 'arrow' | 'rect' | 'ellipse' | 'text';

interface Shape {
  tool: Tool;
  color: string;
  width: number;
  pts: number[];
  text?: string;
}

const COLORS = ['#dc2626', '#f59e0b', '#16a34a', '#2563eb', '#111827', '#ffffff'];
const TOOLS: [Tool, string][] = [
  ['pen', '畫筆'],
  ['arrow', '箭頭'],
  ['rect', '方框'],
  ['ellipse', '圈選'],
  ['text', '文字'],
];

function drawShape(ctx: CanvasRenderingContext2D, s: Shape) {
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = s.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const [x1, y1, x2, y2] = s.pts;
  if (s.tool === 'pen') {
    ctx.beginPath();
    ctx.moveTo(s.pts[0], s.pts[1]);
    for (let i = 2; i < s.pts.length; i += 2) ctx.lineTo(s.pts[i], s.pts[i + 1]);
    ctx.stroke();
  } else if (s.tool === 'arrow') {
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const head = s.width * 4.5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2 - Math.cos(ang) * head * 0.6, y2 - Math.sin(ang) * head * 0.6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - head * Math.cos(ang - 0.42), y2 - head * Math.sin(ang - 0.42));
    ctx.lineTo(x2 - head * Math.cos(ang + 0.42), y2 - head * Math.sin(ang + 0.42));
    ctx.closePath();
    ctx.fill();
  } else if (s.tool === 'rect') {
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
  } else if (s.tool === 'ellipse') {
    ctx.beginPath();
    ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (s.tool === 'text' && s.text) {
    const size = s.width * 6;
    ctx.font = `600 ${size}px system-ui, "Microsoft JhengHei", sans-serif`;
    ctx.textBaseline = 'top';
    const pad = size * 0.25;
    const w = ctx.measureText(s.text).width;
    ctx.fillStyle = s.color === '#ffffff' ? 'rgba(17,24,39,.75)' : 'rgba(255,255,255,.85)';
    ctx.fillRect(x1 - pad, y1 - pad, w + pad * 2, size + pad * 2);
    ctx.fillStyle = s.color;
    ctx.fillText(s.text, x1, y1);
  }
}

/** 在截圖上畫記號：圈出改動範圍、加箭頭與文字 */
export function Annotator() {
  const req = useStore((s) => s.annotate)!;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const draft = useRef<Shape | null>(null);
  const [tool, setTool] = useState<Tool>('ellipse');
  const [color, setColor] = useState(COLORS[0]);
  const [textAt, setTextAt] = useState<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [, force] = useState(0);

  const close = () => useStore.getState().set({ annotate: null });

  useEffect(() => {
    const url = URL.createObjectURL(req.image);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      const c = canvasRef.current!;
      const scale = Math.min(1, 1800 / img.naturalWidth);
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      force((n) => n + 1);
    };
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [req.image]);

  const redraw = () => {
    const c = canvasRef.current;
    const img = imgRef.current;
    if (!c || !img) return;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    for (const s of shapes) drawShape(ctx, s);
    if (draft.current) drawShape(ctx, draft.current);
  };
  useEffect(redraw);

  const lineWidth = () => Math.max(2, (canvasRef.current?.width ?? 900) / 260);

  const toCanvas = (e: React.PointerEvent) => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height };
  };

  const onDown = (e: React.PointerEvent) => {
    if (!imgRef.current) return;
    // 文字工具改在 click 時開輸入框：若在按下的瞬間開，瀏覽器接著會把焦點移走
    if (tool === 'text') return;
    const p = toCanvas(e);
    (e.target as Element).setPointerCapture(e.pointerId);
    draft.current = { tool, color, width: lineWidth(), pts: [p.x, p.y, p.x, p.y] };
  };

  const onMove = (e: React.PointerEvent) => {
    const d = draft.current;
    if (!d) return;
    const p = toCanvas(e);
    if (d.tool === 'pen') d.pts.push(p.x, p.y);
    else {
      d.pts[2] = p.x;
      d.pts[3] = p.y;
    }
    redraw();
  };

  const onUp = () => {
    const d = draft.current;
    if (!d) return;
    draft.current = null;
    const moved = d.tool === 'pen' ? d.pts.length > 4 : Math.hypot(d.pts[2] - d.pts[0], d.pts[3] - d.pts[1]) > 4;
    if (moved) setShapes((s) => [...s, d]);
    else redraw();
  };

  const commitText = (value: string) => {
    if (textAt && value.trim()) {
      setShapes((s) => [...s, { tool: 'text', color, width: lineWidth(), pts: [textAt.x, textAt.y], text: value.trim() }]);
    }
    setTextAt(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'Escape') close();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') setShapes((s) => s.slice(0, -1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      redraw();
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvasRef.current!.toBlob((b) => (b ? resolve(b) : reject(new Error('無法輸出圖片'))), 'image/png'),
      );
      await req.onSave(blob);
      close();
    } catch (e) {
      useStore.getState().set({ error: '儲存標註失敗：' + (e instanceof Error ? e.message : String(e)) });
      setSaving(false);
    }
  };

  return (
    <div className="modal modal-top">
      <div className="annotator">
        <header className="viewer-head">
          <div className="viewer-titles">
            <strong>標註</strong>
            <small>{req.title}</small>
          </div>
          <div className="seg">
            {TOOLS.map(([t, label]) => (
              <button key={t} className={tool === t ? 'on' : ''} onClick={() => setTool(t)}>
                {label}
              </button>
            ))}
          </div>
          <div className="swatches">
            {COLORS.map((c) => (
              <button
                key={c}
                className={'swatch' + (c === color ? ' on' : '')}
                style={{ background: c }}
                onClick={() => setColor(c)}
                aria-label={'顏色 ' + c}
              />
            ))}
          </div>
          <button className="btn" onClick={() => setShapes((s) => s.slice(0, -1))} disabled={!shapes.length}>
            復原
          </button>
          <span className="spacer" />
          <button className="btn" onClick={close}>
            取消
          </button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? '儲存中…' : '儲存'}
          </button>
        </header>
        <div className="annot-stage">
          <canvas
            ref={canvasRef}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onClick={(e) => {
              if (tool !== 'text' || !imgRef.current) return;
              const c = e.currentTarget;
              const r = c.getBoundingClientRect();
              setTextAt({
                x: ((e.clientX - r.left) / r.width) * c.width,
                y: ((e.clientY - r.top) / r.height) * c.height,
                cx: e.clientX,
                cy: e.clientY,
              });
            }}
            style={{ cursor: tool === 'text' ? 'text' : 'crosshair' }}
          />
          {textAt && (
            <input
              className="annot-text"
              autoFocus
              style={{ left: textAt.cx, top: textAt.cy }}
              placeholder="輸入文字後按 Enter"
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitText(e.currentTarget.value);
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setTextAt(null);
                }
              }}
              onBlur={(e) => commitText(e.currentTarget.value)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
