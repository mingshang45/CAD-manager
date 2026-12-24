import { useReactFlow } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { extOf, formatDate, formatSize } from '../cad/formats';
import { useStore } from '../store';
import type { CadFile } from '../types';
import { fileToCard } from './layout';

export const DRAG_TYPE = 'application/x-cadboard-files';

export interface DragPayload {
  ids: string[];
  /** 拖的是整個資料夾時才有 */
  folder?: { id: string; path: string; name: string };
}

/** 一次加入超過這個數量會先問一下，避免手滑把整個團隊資料夾倒進白板 */
const CONFIRM_OVER = 60;

interface Dir {
  name: string;
  path: string;
  dirs: Map<string, Dir>;
  files: CadFile[];
  total: number;
}

function buildTree(files: Record<string, CadFile>): Dir {
  const root: Dir = { name: '', path: '', dirs: new Map(), files: [], total: 0 };
  for (const f of Object.values(files)) {
    let dir = root;
    dir.total++;
    if (f.path) {
      for (const part of f.path.split('/')) {
        let next = dir.dirs.get(part);
        if (!next) {
          next = { name: part, path: dir.path ? `${dir.path}/${part}` : part, dirs: new Map(), files: [], total: 0 };
          dir.dirs.set(part, next);
        }
        dir = next;
        dir.total++;
      }
    }
    dir.files.push(f);
  }
  return root;
}

function findDir(root: Dir, path: string): Dir | null {
  let dir = root;
  if (!path) return dir;
  for (const part of path.split('/')) {
    const next = dir.dirs.get(part);
    if (!next) return null;
    dir = next;
  }
  return dir;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'zh-Hant', { numeric: true });

function allFiles(dir: Dir, out: CadFile[] = []): CadFile[] {
  for (const f of dir.files) out.push(f);
  for (const d of dir.dirs.values()) allFiles(d, out);
  return out;
}

export function confirmBulk(count: number): boolean {
  return count <= CONFIRM_OVER || window.confirm(`要一次加入 ${count} 個檔案嗎？\n\n數量較多，建議一次只拖一個專案或一個版本的資料夾。`);
}

/**
 * 左側的檔案瀏覽區，操作方式比照 Google 雲端硬碟：
 * 一次顯示一個資料夾的內容，點資料夾進去，用上方的路徑或返回鍵回來。
 */
export function Browser() {
  const files = useStore((s) => s.files);
  const nodes = useStore((s) => s.nodes);
  const storage = useStore((s) => s.storage)!;
  // 瀏覽紀錄：stack[index] 是目前所在的資料夾路徑
  const [nav, setNav] = useState<{ stack: string[]; index: number }>({ stack: [''], index: 0 });
  const [filter, setFilter] = useState('');
  const [highlight, setHighlight] = useState<string | null>(null);
  const browseTo = useStore((s) => s.browseTo);
  const rf = useReactFlow();

  // 右側按了「顯示檔案位置」：跳到那個資料夾，並把那個檔案標出來
  useEffect(() => {
    if (!browseTo) return;
    setFilter('');
    setHighlight(browseTo.fileId ?? null);
    setNav((n) => (n.stack[n.index] === browseTo.path ? n : { stack: [...n.stack.slice(0, n.index + 1), browseTo.path], index: n.index + 1 }));
  }, [browseTo]);

  const tree = useMemo(() => buildTree(files), [files]);
  const onBoard = useMemo(() => fileToCard(nodes), [nodes]);
  const folderOnBoard = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of nodes) if (n.type === 'folder') map.set(n.data.folderId, n.id);
    return map;
  }, [nodes]);

  const cwdPath = nav.stack[nav.index];
  const cwd = findDir(tree, cwdPath);

  // 所在的資料夾被搬走或改名時，退回最上層
  useEffect(() => {
    if (!cwd) setNav({ stack: [''], index: 0 });
  }, [cwd]);

  const go = (path: string) => {
    if (path === cwdPath) return;
    setFilter('');
    setNav((n) => ({ stack: [...n.stack.slice(0, n.index + 1), path], index: n.index + 1 }));
  };
  const back = () => {
    setFilter('');
    setNav((n) => (n.index > 0 ? { ...n, index: n.index - 1 } : n));
  };
  const forward = () => {
    setFilter('');
    setNav((n) => (n.index < n.stack.length - 1 ? { ...n, index: n.index + 1 } : n));
  };
  const parentPath = cwdPath.includes('/') ? cwdPath.slice(0, cwdPath.lastIndexOf('/')) : '';

  const q = filter.trim().toLowerCase();
  const matches = useMemo(
    () => (q && cwd ? allFiles(cwd).filter((f) => f.name.toLowerCase().includes(q)).sort(byName).slice(0, 300) : []),
    [cwd, q],
  );

  const add = (ids: string[]) => {
    if (!ids.length || !confirmBulk(ids.length)) return;
    const created = useStore.getState().addFiles(ids);
    if (created.length) setTimeout(() => void rf.fitView({ nodes: created.map((id) => ({ id })), padding: '80px', maxZoom: 1, duration: 300 }), 60);
  };

  const focusCard = (cardId: string) => {
    const s = useStore.getState();
    s.set({ nodes: s.nodes.map((n) => ({ ...n, selected: n.id === cardId, hidden: n.id === cardId ? false : n.hidden })) });
    setTimeout(() => void rf.fitView({ nodes: [{ id: cardId }], padding: '200px', maxZoom: 1, duration: 300 }), 30);
  };

  const dragStart = (e: React.DragEvent, ids: string[], folder?: DragPayload['folder']) => {
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ ids, folder } satisfies DragPayload));
    e.dataTransfer.effectAllowed = 'copy';
  };

  /** 樹狀結構是由檔案路徑推出來的，要另外查這個路徑對應的資料夾識別碼 */
  const folderInfo = (d: Dir): DragPayload['folder'] => {
    if (!d.path) return undefined;
    for (const [id, path] of storage.folders ?? []) if (path === d.path) return { id, path, name: d.name };
    return undefined;
  };

  const addFolder = (d: Dir) => {
    const folder = folderInfo(d);
    const ids = allFiles(d).map((f) => f.id);
    if (folder) useStore.getState().set({ folderDrop: { folder, ids } });
    else add(ids);
  };

  const changeSources = async (fn: () => Promise<void>) => {
    try {
      await fn();
      await useStore.getState().refreshFiles();
    } catch (e) {
      useStore.getState().set({ error: e instanceof Error ? e.message : String(e) });
    }
  };

  const addSource = () =>
    useStore.getState().set({
      ask: {
        title: '加入其他 Drive 資料夾',
        hint: '在 Google Drive 打開那個資料夾，複製網址列的網址貼到這裡。你的帳號要有那個資料夾的權限。',
        placeholder: 'https://drive.google.com/drive/folders/…',
        confirmText: '加入',
        workingText: '讀取資料夾中，檔案多的話要等一下…',
        onSubmit: async (link) => {
          await storage.addSource!(link);
          await useStore.getState().refreshFiles();
          const added = storage.sources?.[storage.sources.length - 1];
          const count = Object.values(useStore.getState().files).filter((f) => added && (f.path === added.name || f.path.startsWith(added.name + '/'))).length;
          useStore.getState().set({
            notice: count ? `已加入「${added?.name}」，找到 ${count} 個檔案` : `已加入「${added?.name}」，但裡面沒有任何檔案，所以左側不會顯示它`,
          });
        },
      },
    });

  const fileRow = (f: CadFile, showPath = false) => {
    const cardId = onBoard.get(f.id);
    const rel = showPath && f.path !== cwdPath ? f.path.slice(cwdPath ? cwdPath.length + 1 : 0) : '';
    return (
      <div
        key={f.id}
        ref={highlight === f.id ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
        className={'br-row br-file' + (cardId ? ' placed' : '') + (highlight === f.id ? ' highlight' : '')}
        draggable={!cardId}
        onDragStart={(e) => dragStart(e, [f.id])}
        onDoubleClick={() => (cardId ? focusCard(cardId) : add([f.id]))}
        title={cardId ? '已在白板上，雙擊可以找到它' : '拖到白板上，或雙擊加入'}
      >
        <span className="ext">{extOf(f.name) || '?'}</span>
        <span className="br-name">
          {f.name}
          <small>
            {rel ? `${rel} · ` : ''}
            {formatDate(f.modifiedTime)}
          </small>
        </span>
        {cardId ? (
          <button className="br-act" onClick={() => focusCard(cardId)} title="在白板上找到它" aria-label="在白板上找到它">
            ✓
          </button>
        ) : (
          <button className="br-act" onClick={() => add([f.id])} title="加入白板" aria-label="加入白板">
            ＋
          </button>
        )}
      </div>
    );
  };

  const dirRow = (d: Dir) => {
    const info = folderInfo(d);
    const cardId = info ? folderOnBoard.get(info.id) : undefined;
    const source = !cwdPath ? storage.sources?.find((s) => s.name === d.name) : undefined;
    return (
      <div
        key={'d:' + d.path}
        className={'br-row br-dir' + (cardId ? ' placed' : '')}
        draggable
        onDragStart={(e) => dragStart(e, allFiles(d).map((f) => f.id), info)}
        onClick={() => go(d.path)}
        title="點一下進入；拖到白板可變成一張版本卡片"
      >
        <span className="br-folder-icon">📁</span>
        <span className="br-name">{d.name}</span>
        <small>{d.total}</small>
        {source && (
          <button
            className="br-act"
            title="不再顯示這個資料夾（不會刪除任何檔案）"
            aria-label="移除這個來源資料夾"
            onClick={(e) => {
              e.stopPropagation();
              if (window.confirm(`不再顯示「${d.name}」？\n\n只是從這個網站移除，Drive 上的檔案不受影響。`)) void changeSources(() => storage.removeSource!(source.id));
            }}
          >
            ✕
          </button>
        )}
        {cardId ? (
          <button
            className="br-act"
            title="已是白板上的版本卡片，點一下找到它"
            aria-label="在白板上找到它"
            onClick={(e) => {
              e.stopPropagation();
              focusCard(cardId);
            }}
          >
            ✓
          </button>
        ) : (
          <button
            className="br-act"
            title="把這個資料夾加入白板"
            aria-label="把這個資料夾加入白板"
            onClick={(e) => {
              e.stopPropagation();
              addFolder(d);
            }}
          >
            ＋
          </button>
        )}
      </div>
    );
  };

  // 路徑列：最上層 › 專案 › 版本，每一段都可以點
  const crumbs: { label: string; path: string }[] = [{ label: storage.sources?.length ? '全部來源' : storage.label || '最上層', path: '' }];
  if (cwdPath) {
    const parts = cwdPath.split('/');
    parts.forEach((p, i) => crumbs.push({ label: p, path: parts.slice(0, i + 1).join('/') }));
  }
  const subDirs = cwd ? [...cwd.dirs.values()].sort(byName) : [];
  const ownFiles = cwd ? [...cwd.files].sort(byName) : [];

  return (
    <aside
      className="browser"
      onMouseUp={(e) => {
        // 滑鼠側鍵：上一頁、下一頁
        if (e.button === 3) back();
        if (e.button === 4) forward();
      }}
    >
      <BoardSwitcher />
      <div className="br-nav">
        <button className="br-navbtn" onClick={back} disabled={nav.index === 0} title="上一頁" aria-label="上一頁">
          ←
        </button>
        <button className="br-navbtn" onClick={forward} disabled={nav.index >= nav.stack.length - 1} title="下一頁" aria-label="下一頁">
          →
        </button>
        <button className="br-navbtn" onClick={() => go(parentPath)} disabled={!cwdPath} title="回上一層資料夾" aria-label="回上一層資料夾">
          ↑
        </button>
        <div className="br-crumbs" ref={(el) => void (el && (el.scrollLeft = el.scrollWidth))}>
          {crumbs.map((c, i) => (
            <span key={c.path}>
              {i > 0 && <i>›</i>}
              {i === crumbs.length - 1 ? <b title={c.label}>{c.label}</b> : <button onClick={() => go(c.path)}>{c.label}</button>}
            </span>
          ))}
        </div>
      </div>
      <div className="br-head">
        <input type="search" placeholder={cwdPath ? '在這個資料夾裡搜尋' : '搜尋所有檔案'} value={filter} onChange={(e) => setFilter(e.target.value)} />
        {cwd && cwdPath && folderInfo(cwd) && !q && (
          <button className="btn btn-small btn-block br-add-cwd" onClick={() => addFolder(cwd)}>
            ＋ 把「{cwd.name}」加入白板
          </button>
        )}
      </div>
      <div className="br-list">
        {q ? (
          matches.length ? (
            matches.map((f) => fileRow(f, true))
          ) : (
            <p className="muted small br-empty">沒有符合的檔案</p>
          )
        ) : subDirs.length || ownFiles.length ? (
          <>
            {subDirs.map(dirRow)}
            {ownFiles.map((f) => fileRow(f))}
          </>
        ) : (
          <p className="muted small br-empty">這個資料夾是空的。</p>
        )}
      </div>
      {storage.addSource && (
        <button className="btn btn-small br-add-source" onClick={addSource}>
          ＋ 加入其他 Drive 資料夾
        </button>
      )}
      <CacheRow />
    </aside>
  );
}

function BoardSwitcher() {
  const boards = useStore((s) => s.boards);
  const boardId = useStore((s) => s.boardId);
  const hasNodes = useStore((s) => s.nodes.length > 0);
  const run = (p: Promise<void>) => p.catch((e) => useStore.getState().set({ error: e instanceof Error ? e.message : String(e) }));
  const current = boards.find((b) => b.id === boardId);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);

  // 按選單外面或 Esc 就關掉
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key);
    };
  }, [open]);

  const newBoard = () =>
    useStore.getState().set({
      ask: { title: '新白板', hint: '建議一個專案一張白板。', placeholder: '白板名稱，例如專案名', confirmText: '建立', onSubmit: (name) => useStore.getState().createBoard(name) },
    });

  return (
    <div className="br-boards">
      {/* 自己畫的下拉選單：瀏覽器內建的 <select> 展開後的樣子無法改 */}
      <div className="board-pick" ref={wrap}>
        <button className={'board-pick-btn' + (open ? ' open' : '')} onClick={() => setOpen((v) => !v)} aria-haspopup="listbox" aria-expanded={open}>
          <small>白板</small>
          <b>{current?.name ?? '主白板'}</b>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        {open && (
          <div className="board-pick-menu" role="listbox">
            {boards.map((b) => (
              <button
                key={b.id}
                role="option"
                aria-selected={b.id === boardId}
                className={'board-pick-item' + (b.id === boardId ? ' on' : '')}
                onClick={() => {
                  setOpen(false);
                  if (b.id !== boardId) void run(useStore.getState().loadBoard(b.id));
                }}
              >
                <span className="break">{b.name}</span>
                {b.id === boardId && (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m5 12 5 5 9-10" />
                  </svg>
                )}
              </button>
            ))}
            <button
              className="board-pick-item board-pick-new"
              onClick={() => {
                setOpen(false);
                newBoard();
              }}
            >
              ＋ 新白板
            </button>
          </div>
        )}
      </div>
      <div className="br-board-actions">
        <button className="btn btn-small" onClick={newBoard}>
          ＋ 新白板
        </button>
        <button
          className="btn btn-small"
          onClick={() =>
            useStore.getState().set({
              ask: { title: '白板改名', initial: current?.name ?? '', confirmText: '儲存', onSubmit: (name) => useStore.getState().renameBoard(name) },
            })
          }
        >
          改名
        </button>
        <button
          className="btn btn-small btn-danger"
          disabled={!hasNodes}
          onClick={() => {
            if (window.confirm(`要清空「${current?.name}」嗎？\n\n卡片、連線、說明和便利貼都會移除。CAD 檔本身不受影響。`)) useStore.getState().clearBoard();
          }}
        >
          清空
        </button>
      </div>
    </div>
  );
}

function UsageIcon({ d }: { d: string }) {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** 快取佔用的空間與清理按鈕。快取只是加速用，清掉不會影響白板內容 */
function CacheRow() {
  const info = useStore((s) => s.cacheInfo);
  const busy = useStore((s) => s.busy);
  const kind = useStore((s) => s.storage?.kind);
  // 預覽圖或模型轉換完成後，佔用量會變，重新算一次
  const jobCount = useStore((s) => Object.keys(s.jobs).length);
  useEffect(() => {
    const t = setTimeout(() => void useStore.getState().refreshCacheInfo(), 1500);
    return () => clearTimeout(t);
  }, [jobCount]);

  const clear = () => {
    const where = kind === 'drive' ? '快取會移到 Google Drive 的垃圾桶，30 天內可以還原。' : '快取會直接刪除。';
    if (
      window.confirm(
        `要清掉 ${info?.count ?? 0} 個快取檔（${formatSize(info?.bytes ?? 0)}）嗎？\n\n` +
          '快取是網站自動從 CAD 檔轉出來的 3D 模型和卡片縮圖，清掉後下次開啟會重新轉換，比較慢。\n\n' +
          '不會受影響：白板、說明、編輯紀錄、你自己貼上或上傳的圖片和示意圖、雲端資料夾裡的任何檔案（包括 PNG）。\n\n' +
          where,
      )
    ) {
      void useStore.getState().clearCache();
    }
  };

  // 一行三個小圖示＋大小，詳細說明放在滑鼠提示裡，不多佔版面
  const items: { key: 'cache' | 'history' | 'images'; icon: React.ReactNode; tip: string }[] = [
    { key: 'cache', icon: <UsageIcon d="M12 3 4 7.5v9L12 21l8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />, tip: '3D 快取：網站自動從 CAD 檔轉出來的模型和卡片縮圖，只是用來加速，清掉會重新產生' },
    { key: 'history', icon: <UsageIcon d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2" />, tip: '編輯紀錄：近 7 天全部保留，更早的每天留一份，舊的會自動移到垃圾桶' },
    { key: 'images', icon: <UsageIcon d="M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01" />, tip: '你加的圖片：貼上或上傳的示意圖、照片、標註圖。不會被「清理」刪掉' },
  ];
  const usage = useStore((s) => s.usageInfo);

  return (
    <div className="cache-row">
      <span className="usage">
        {usage
          ? items.map((it) => (
              <span key={it.key} className="usage-item" title={`${it.tip}\n${usage[it.key].count} 個檔案，共 ${formatSize(usage[it.key].bytes)}`}>
                {it.icon}
                {formatSize(usage[it.key].bytes)}
              </span>
            ))
          : '計算中…'}
      </span>
      <button className="btn btn-small" disabled={!info?.count || !!busy} onClick={clear} title="清掉 3D 快取（自動產生的模型和縮圖）。你加的圖片不受影響">
        清理
      </button>
    </div>
  );
}
