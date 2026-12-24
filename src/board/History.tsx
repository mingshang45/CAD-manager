import { useEffect, useState } from 'react';
import { formatDate } from '../cad/formats';
import { useStore } from '../store';

/** 編輯紀錄：列出白板過去的快照，可以檢視、比對目前少了什麼，並還原 */
export function HistoryPanel() {
  const history = useStore((s) => s.history);
  const preview = useStore((s) => s.preview);
  const boardId = useStore((s) => s.boardId);

  useEffect(() => {
    void useStore.getState().loadHistory();
  }, [boardId]);

  const close = () => {
    const s = useStore.getState();
    s.exitPreview();
    s.set({ historyOpen: false });
  };

  return (
    <aside className="side">
      <div className="side-head">
        <h3>編輯紀錄</h3>
        <button className="btn btn-ghost btn-small" onClick={close} title="關閉" aria-label="關閉編輯紀錄">
          ✕
        </button>
      </div>
      <p className="muted small">
        編輯時大約每 5 分鐘會自動留一份紀錄；刪除東西之前也會先留一份。點任一筆可以看當時的白板，並比對現在少了什麼。
      </p>

      {preview && (
        <div className="hist-compare">
          <b>{formatDate(preview.entry.at)} 的版本</b>
          <Diff title="這個版本有、現在沒有" items={preview.missing} cls="removed" empty="沒有東西被刪掉" />
          <Diff title="現在有、這個版本還沒有" items={preview.extra} cls="added" />
          <Diff title="說明文字不同" items={preview.changed} cls="" />
          <button
            className="btn btn-primary btn-block"
            onClick={() => {
              if (window.confirm('要把白板還原成這個版本嗎？\n\n目前的內容會先存進編輯紀錄，之後還可以再換回來。')) useStore.getState().restorePreview();
            }}
          >
            還原成這個版本
          </button>
          <button className="btn btn-block" onClick={() => useStore.getState().exitPreview()}>
            返回目前版本
          </button>
        </div>
      )}

      <div className="hist-list">
        {history === null && <p className="muted small">讀取中…</p>}
        {history?.length === 0 && <p className="muted small">這張白板還沒有紀錄。開始編輯後就會自動產生。</p>}
        {history?.map((h) => (
          <button
            key={h.name}
            className={'hist-row' + (preview?.entry.name === h.name ? ' on' : '')}
            onClick={() => void useStore.getState().previewSnapshot(h)}
          >
            <b>{formatDate(h.at)}</b>
            <small>
              {h.by ? `${h.by} · ` : ''}
              {h.cards} 張卡片{h.others ? `、${h.others} 個便利貼或圖片` : ''}
            </small>
          </button>
        ))}
      </div>
    </aside>
  );
}

function Diff({ title, items, cls, empty }: { title: string; items: string[]; cls: string; empty?: string }) {
  const [all, setAll] = useState(false);
  if (!items.length) return empty ? <p className="muted small">{empty}</p> : null;
  const shown = all ? items : items.slice(0, 8);
  return (
    <div className="hist-diff">
      <div className="sub-head">
        {title}（{items.length}）
      </div>
      {shown.map((t, i) => (
        <div key={i} className={'pair-plain break ' + cls}>
          {t}
        </div>
      ))}
      {items.length > shown.length && (
        <button className="btn btn-small btn-ghost" onClick={() => setAll(true)}>
          顯示全部 {items.length} 項
        </button>
      )}
    </div>
  );
}
