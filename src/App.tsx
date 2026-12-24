import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import '@xyflow/react/style.css';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { addSticky } from './board/actions';
import { Board } from './board/Board';
import { Browser } from './board/Browser';
import { FolderDropDialog } from './board/FolderCard';
import { HelpDialog } from './board/Help';
import { HistoryPanel } from './board/History';
import { SidePanel } from './board/SidePanel';
import { DemoStorage, resetDemoBoard } from './storage/demo';
import { DriveStorage, hasSavedToken, parseFolderId } from './storage/drive';
import { localFolderSupported, pickLocalFolder } from './storage/local';
import { Icon } from './board/icons';
import { searchMatches, useStore } from './store';
import './styles.css';
import './theme.css';
import { Annotator } from './viewer/Annotator';
import { LoadTray } from './viewer/Tray';
import { Viewer } from './viewer/Viewer';

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';
const FOLDER_KEY = 'cadboard.folder';
const RECENT_KEY = 'cadboard.recent';

function setFolderInUrl(id: string | null) {
  const url = new URL(location.href);
  if (id) url.searchParams.set('folder', id);
  else url.searchParams.delete('folder');
  history.replaceState(null, '', url);
}

async function openDrive(input: string) {
  const id = parseFolderId(input);
  if (!id) throw new Error('看不懂這個連結。請貼上 Google Drive 資料夾的網址。');
  const storage = new DriveStorage(CLIENT_ID, id);
  await storage.init();
  await useStore.getState().open(storage);
  localStorage.setItem(FOLDER_KEY, id);
  rememberRecent(id, storage.label);
  setFolderInUrl(id);
}

interface Recent {
  id: string;
  name: string;
}

function loadRecents(): Recent[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function rememberRecent(id: string, name: string) {
  const list = [{ id, name }, ...loadRecents().filter((r) => r.id !== id)].slice(0, 5);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
}

function StartScreen() {
  const busy = useStore((s) => s.busy);
  const params = new URLSearchParams(location.search);
  const urlFolder = params.get('folder');
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  // 正在做什麼：null 表示閒置，可以操作
  const [working, setWorking] = useState<string | null>(null);
  const [showLocal, setShowLocal] = useState(!CLIENT_ID);
  const recents = loadRecents();

  const run = async (label: string, fn: () => Promise<void>) => {
    setError('');
    setWorking(label);
    try {
      await fn();
    } catch (e) {
      // 使用者自己關掉選資料夾的視窗不算錯誤
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(e instanceof Error ? e.message : String(e));
    }
    setWorking(null);
  };

  const openLink = (value: string) => run('正在登入 Google…', () => openDrive(value));

  // 從分享連結進來、而且這個分頁已登入過，就直接打開；示範專案只留給網址帶 ?demo 的情況
  useEffect(() => {
    if (params.has('demo')) void run('開啟示範專案…', () => useStore.getState().open(new DemoStorage()));
    else if (CLIENT_ID && urlFolder && hasSavedToken()) void openLink(urlFolder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (working) {
    return (
      <div className="start">
        <div className="start-card start-loading">
          <span className="spinner spinner-big" />
          <h2>{busy ?? working}</h2>
          <p className="muted small">
            第一次開啟要讀過所有子資料夾，團隊資料夾很大的話可能要一兩分鐘。上面的數字有在增加就表示正常運作中。
          </p>
          <button
            className="btn"
            onClick={() => {
              // 最乾淨的取消方式：回到沒有帶資料夾參數的首頁
              location.href = location.pathname;
            }}
          >
            取消
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="start">
      <div className="start-card">
        <h1 className="brand-title">
          <img className="logo" src="./logo-cs.png" alt="" />
          CSL CAD manager
        </h1>
        <p className="lead">瀏覽團隊雲端資料夾裡的 CAD 檔，把同一個專案的版本拖到白板上排成版本樹，用 3D 預覽和差異比對看出每一版改了哪裡。</p>

        {error && <p className="callout callout-err">{error}</p>}

        {CLIENT_ID ? (
          <section>
            <h2>開啟 Google Drive 資料夾</h2>
            <input
              type="text"
              value={link}
              placeholder="貼上 Drive 資料夾網址，例如 https://drive.google.com/drive/folders/…"
              onChange={(e) => setLink(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && link.trim() && openLink(link)}
            />
            <button className="btn btn-primary btn-block" disabled={!link.trim()} onClick={() => openLink(link)}>
              登入 Google 並開啟
            </button>
            {!link.trim() && <p className="muted small">先貼上資料夾網址，按鈕才能按。</p>}
            {recents.length > 0 && (
              <div className="recents">
                <h2>最近開啟</h2>
                {recents.map((r) => (
                  <button key={r.id} className="recent-row" onClick={() => openLink(r.id)}>
                    <span>📁</span>
                    <b>{r.name}</b>
                    <span className="recent-go">開啟 →</span>
                  </button>
                ))}
              </div>
            )}
            <p className="muted small">只有對這個資料夾有權限的帳號看得到內容。白板資料會存在資料夾內的 _cadboard 子資料夾。</p>
          </section>
        ) : (
          <section>
            <p className="callout">
              尚未設定 Google 登入。請依 README 的「連接 Google Drive」步驟建立用戶端 ID，填進 <code>.env.local</code> 後重新啟動。
            </p>
          </section>
        )}

        <section className="start-alt">
          {showLocal ? (
            <>
              <h2>改用這台電腦上的資料夾</h2>
              <p className="muted small">
                這是另一種獨立的用法，和上面的 Drive 資料夾<b>不會合併</b>：白板資料會存在你選的本機資料夾裡，只有這台電腦看得到。適合單人整理還沒上傳的檔案，或是沒有網路的時候。
              </p>
              <button
                className="btn btn-block"
                disabled={!localFolderSupported()}
                onClick={() => run('讀取本機資料夾…', async () => useStore.getState().open(await pickLocalFolder()))}
              >
                選擇資料夾…
              </button>
              {!localFolderSupported() && <p className="err small">這個瀏覽器不支援讀取本機資料夾，請改用 Chrome 或 Edge。</p>}
            </>
          ) : (
            <button className="link-btn" onClick={() => setShowLocal(true)}>
              檔案不在 Drive 上？改用這台電腦上的資料夾
            </button>
          )}
        </section>
      </div>
    </div>
  );
}

/** 復原／重做按鈕，並接上 Ctrl+Z、Ctrl+Y（Ctrl+Shift+Z）快捷鍵 */
function UndoButtons() {
  const undoCount = useStore((s) => s.undoCount);
  const redoCount = useStore((s) => s.redoCount);
  const preview = useStore((s) => !!s.preview);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k !== 'z' && k !== 'y' && k !== 'a' && k !== 'g') return;
      // 在輸入框裡打字時，交給瀏覽器處理文字
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      // 3D 預覽或對話框開著時不動白板
      const s = useStore.getState();
      if ((s.viewer && !s.viewerMin) || s.ask || s.folderDrop || s.preview) return;
      e.preventDefault();
      if (k === 'g') {
        // Ctrl+G 群組，Ctrl+Shift+G 取消群組
        if (e.shiftKey) s.ungroupSelected();
        else s.groupSelected();
        return;
      }
      if (k === 'a') {
        // Ctrl+A：選取白板上所有東西（而不是反白整個網頁的文字）
        s.set({ nodes: s.nodes.map((n) => (n.hidden || n.selected ? n : { ...n, selected: true })) });
        return;
      }
      if (k === 'y' || e.shiftKey) s.redo();
      else s.undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <>
      <button className="tb-icon" disabled={preview || !undoCount} onClick={() => useStore.getState().undo()} title="復原（Ctrl+Z）" aria-label="復原">
        <Icon name="undo" />
      </button>
      <button className="tb-icon" disabled={preview || !redoCount} onClick={() => useStore.getState().redo()} title="重做（Ctrl+Y）" aria-label="重做">
        <Icon name="redo" />
      </button>
    </>
  );
}

/**
 * 按工具列上的資料夾名稱跳出的選單。
 * 只是看一眼不會離開目前的資料夾（按外面或 Esc 就關掉），
 * 真的要換才重新讀取。
 */
function FolderMenu({ kind, fileCount, onClose, onLeave }: { kind: string; fileCount: number; onClose: () => void; onLeave: () => void }) {
  const storage = useStore((s) => s.storage)!;
  const ref = useRef<HTMLDivElement>(null);
  const currentId = new URLSearchParams(location.search).get('folder');
  const others = storage.kind === 'drive' ? loadRecents().filter((r) => r.id !== currentId) : [];

  useEffect(() => {
    const down = (e: PointerEvent) => {
      // 按在選單外面（包含原本那顆按鈕以外的地方）就關掉
      const btn = ref.current?.parentElement?.querySelector('.tb-folder');
      if (!ref.current?.contains(e.target as Node) && !btn?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key);
    };
  }, [onClose]);

  const switchTo = (id: string) => {
    if (useStore.getState().saveState === 'dirty') void useStore.getState().saveNow();
    // 把目標放進網址再回到開始畫面，開始畫面會用已登入的帳號直接打開它
    setFolderInUrl(id);
    useStore.getState().close();
  };

  return (
    <div className="folder-menu" ref={ref} role="menu">
      <div className="fm-current">
        <small>目前開啟 · {kind}</small>
        <b className="break">{storage.label}</b>
        <small>{fileCount} 個檔案</small>
      </div>
      {storage.rescanFiles && (
        <button
          className="fm-item"
          role="menuitem"
          title="平常開啟時只抓有變動的檔案。如果覺得清單怪怪的（少了檔案、路徑不對），可以整個重新讀一次，會比較久"
          onClick={() => {
            onClose();
            void useStore.getState().refreshFiles(false, true);
          }}
        >
          <Icon name="refresh" size={16} />
          <span>重新完整讀取檔案清單</span>
        </button>
      )}
      {others.length > 0 && (
        <>
          <div className="fm-head">最近開過</div>
          {others.map((r) => (
            <button key={r.id} className="fm-item" role="menuitem" onClick={() => switchTo(r.id)}>
              <Icon name="folder" size={16} />
              <span className="break">{r.name}</span>
            </button>
          ))}
        </>
      )}
      <button
        className="fm-item fm-other"
        role="menuitem"
        onClick={() => {
          onClose();
          onLeave();
        }}
      >
        <Icon name="swap" size={16} />
        <span>開啟其他資料夾…</span>
      </button>
    </div>
  );
}

function Toolbar() {
  const storage = useStore((s) => s.storage)!;
  const saveState = useStore((s) => s.saveState);
  const saveError = useStore((s) => s.saveError);
  const search = useStore((s) => s.search);
  const busy = useStore((s) => s.busy);
  const syncing = useStore((s) => s.syncing);
  const hiddenCount = useStore((s) => s.nodes.filter((n) => n.hidden).length);
  const fileCount = useStore((s) => Object.keys(s.files).length);
  const set = useStore((s) => s.set);
  const rf = useReactFlow();

  const leave = () => {
    if (useStore.getState().saveState === 'dirty') void useStore.getState().saveNow();
    if (storage.kind === 'demo' && window.confirm('要把示範白板恢復成初始狀態嗎？')) resetDemoBoard();
    setFolderInUrl(null);
    useStore.getState().close();
  };

  const saveLabel = { saved: '已儲存', dirty: '有未儲存的變更…', saving: '儲存中…', error: '儲存失敗' }[saveState];

  const historyOpen = useStore((s) => s.historyOpen);
  const matchCount = useStore((s) => searchMatches(s).nodes.size);
  const [menuOpen, setMenuOpen] = useState(false);
  // 每次稍微錯開，連按幾次不會完全疊在一起
  const jitter = () => Math.round(Math.random() * 120 - 60);
  const kind = storage.kind === 'drive' ? 'Google Drive' : storage.kind === 'local' ? '本機資料夾' : '示範專案';

  return (
    <header className="toolbar">
      {/* 左：品牌＋目前開的資料夾 */}
      <div className="tb-group tb-brand">
        <strong className="brand">
          <img className="logo" src="./logo-cs.png" alt="" />
          CSL CAD manager
        </strong>
        <span className="tb-divider" />
        <button className={'tb-folder' + (menuOpen ? ' open' : '')} onClick={() => setMenuOpen((v) => !v)} title={`${kind}：${storage.label}`} aria-expanded={menuOpen}>
          <Icon name="folder" size={16} />
          <span className="tb-folder-name">{storage.label}</span>
          <Icon name="swap" size={14} />
        </button>
        {menuOpen && <FolderMenu kind={kind} fileCount={fileCount} onClose={() => setMenuOpen(false)} onLeave={leave} />}
      </div>

      {/* 中：搜尋 */}
      <label className="tb-group tb-search">
        <Icon name="search" size={17} />
        <input
          type="search"
          placeholder="搜尋檔名、說明或標籤"
          value={search}
          onChange={(e) => set({ search: e.target.value })}
          onKeyDown={(e) => {
            // Enter：把畫面移到符合的項目
            if (e.key === 'Enter' && matchCount) {
              // 留出左右面板和工具列的位置，符合的項目才不會被蓋住
              const left = (Number(localStorage.getItem('cadboard.browserW')) || 280) + 48;
              const right = document.querySelector('.main > .side') ? (Number(localStorage.getItem('cadboard.sideW')) || 320) + 48 : 48;
              rf.fitView({
                nodes: [...searchMatches(useStore.getState()).nodes].map((id) => ({ id })),
                duration: 400,
                maxZoom: 1.2,
                padding: { top: '100px', bottom: '40px', left: `${left}px`, right: `${right}px` },
              });
            }
            if (e.key === 'Escape') set({ search: '' });
          }}
        />
        {search.trim() && (
          <span className={'tb-count' + (matchCount ? '' : ' none')} title={matchCount ? '按 Enter 把畫面移到符合的項目' : undefined}>
            {matchCount ? `${matchCount} 個符合` : '沒有符合'}
          </span>
        )}
      </label>

      {/* 右：編輯工具 */}
      <div className="tb-group">
        <UndoButtons />
        <span className="tb-divider" />
        <button
          className="tb-icon"
          title="新增便利貼"
          aria-label="新增便利貼"
          onClick={() => addSticky(rf.screenToFlowPosition({ x: window.innerWidth / 2 - 280 + jitter(), y: window.innerHeight / 2 - 80 + jitter() }))}
        >
          <Icon name="sticky" />
        </button>
        <button
          className="tb-icon"
          title="新增空白卡片（沒有檔案的版本：自己放照片和文字）"
          aria-label="新增空白卡片"
          onClick={() =>
            useStore.getState().addBlankCard(rf.screenToFlowPosition({ x: window.innerWidth / 2 - 120 + jitter(), y: window.innerHeight / 2 - 160 + jitter() }))
          }
        >
          <Icon name="card" />
        </button>
        {hiddenCount > 0 && (
          <button className="tb-icon tb-badge" title={`顯示已隱藏的 ${hiddenCount} 個項目`} aria-label="顯示已隱藏" onClick={() => useStore.getState().showAllHidden()}>
            <Icon name="eye" />
            <i>{hiddenCount}</i>
          </button>
        )}
        <span className="tb-divider" />
        <button
          className={'tb-icon' + (busy || syncing ? ' spinning' : '')}
          disabled={!!busy}
          title={busy ?? (syncing ? '正在背景同步檔案清單…' : '重新整理檔案清單（只抓有變動的檔案）')} aria-label="重新整理檔案" onClick={() => useStore.getState().refreshFiles()}>
          <Icon name="refresh" />
        </button>
        <button
          className={'tb-icon' + (historyOpen ? ' on' : '')}
          title="編輯紀錄：查看過去的版本，找回被刪掉的東西"
          aria-label="編輯紀錄"
          onClick={() => set({ historyOpen: !useStore.getState().historyOpen })}
        >
          <Icon name="history" />
        </button>
        <button className="tb-icon" title="使用教學" aria-label="使用教學" onClick={() => set({ helpOpen: true })}>
          <Icon name="help" />
        </button>
      </div>

      {/* 存檔狀態 */}
      <div
        className={'tb-group tb-save save-' + saveState}
        title={saveError || (saveState === 'saved' ? '白板已存到雲端' : saveState === 'error' ? '儲存失敗' : '有變更，正在存到雲端…')}
      >
        <Icon name={saveState === 'saved' ? 'cloudOk' : saveState === 'error' ? 'cloudErr' : 'cloudBusy'} size={20} />
        <span>{saveLabel}</span>
        {saveState === 'error' && (
          <button className="btn btn-small" onClick={() => useStore.getState().saveNow()}>
            重試
          </button>
        )}
      </div>
    </header>
  );
}

/** 取代瀏覽器內建的輸入視窗：內建的可能被瀏覽器擋掉，而且出錯時沒有任何提示 */
function AskDialog() {
  const ask = useStore((s) => s.ask);
  const [value, setValue] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setValue(ask?.initial ?? '');
    setWorking(false);
    setError('');
  }, [ask]);

  if (!ask) return null;
  const close = () => !working && useStore.getState().set({ ask: null });
  const submit = async () => {
    const v = value.trim();
    if (!v || working) return;
    setWorking(true);
    setError('');
    try {
      await ask.onSubmit(v);
      useStore.getState().set({ ask: null });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setWorking(false);
    }
  };

  return (
    <div className="modal modal-top dialog-wrap" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form
        className="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h3>{ask.title}</h3>
        {ask.hint && <p className="muted small">{ask.hint}</p>}
        <input
          type="text"
          autoFocus
          value={value}
          placeholder={ask.placeholder}
          disabled={working}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && close()}
        />
        {working && <p className="muted small">{ask.workingText ?? '處理中…'}</p>}
        {error && <p className="err small">{error}</p>}
        <div className="btn-row dialog-actions">
          <button type="button" className="btn" onClick={close} disabled={working}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={working || !value.trim()}>
            {ask.confirmText ?? '確定'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** 兩欄之間可以拖的分隔線 */
function Splitter({ onDrag, side }: { onDrag: (dx: number) => void; side: 'left' | 'right' }) {
  return (
    <div
      className={'splitter splitter-' + side}
      role="separator"
      aria-orientation="vertical"
      title="拖曳調整寬度"
      onPointerDown={(e) => {
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        let x = e.clientX;
        const move = (ev: PointerEvent) => {
          onDrag(ev.clientX - x);
          x = ev.clientX;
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

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function Workspace() {
  const [browserW, setBrowserW] = useState(() => Number(localStorage.getItem('cadboard.browserW')) || 280);
  const [sideW, setSideW] = useState(() => Number(localStorage.getItem('cadboard.sideW')) || 320);
  useEffect(() => {
    localStorage.setItem('cadboard.browserW', String(browserW));
    localStorage.setItem('cadboard.sideW', String(sideW));
  }, [browserW, sideW]);
  const viewer = useStore((s) => s.viewer);
  const annotate = useStore((s) => s.annotate);
  const lightbox = useStore((s) => s.lightbox);
  const historyOpen = useStore((s) => s.historyOpen);
  const notice = useStore((s) => s.notice);
  const error = useStore((s) => s.error);
  const set = useStore((s) => s.set);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => set({ notice: null }), 4500);
    return () => clearTimeout(t);
  }, [notice, set]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (useStore.getState().saveState !== 'saved') e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  return (
    <ReactFlowProvider>
      <div className="app">
        <Toolbar />
        <div className="main" style={{ '--browser-w': browserW + 'px', '--side-w': sideW + 'px' } as CSSProperties}>
          <Browser />
          <Splitter side="left" onDrag={(dx) => setBrowserW((w) => clamp(w + dx, 200, 700))} />
          <Board />
          <Splitter side="right" onDrag={(dx) => setSideW((w) => clamp(w - dx, 260, 760))} />
          {historyOpen ? <HistoryPanel /> : <SidePanel />}
        </div>
        {viewer && <Viewer key={viewer.a + '|' + (viewer.b ?? '')} />}
        <LoadTray />
        {annotate && <Annotator />}
        <AskDialog />
        <FolderDropDialog />
        <HelpDialog />
        {lightbox && (
          <div className="modal modal-top lightbox" onClick={() => set({ lightbox: null })}>
            <img src={lightbox} alt="" />
          </div>
        )}
        {notice && <div className="toast toast-global">{notice}</div>}
        {error && (
          <div className="toast toast-global toast-err" onClick={() => set({ error: null })}>
            {error}（點一下關閉）
          </div>
        )}
      </div>
    </ReactFlowProvider>
  );
}

export function App() {
  const storage = useStore((s) => s.storage);
  return storage ? <Workspace /> : <StartScreen />;
}
