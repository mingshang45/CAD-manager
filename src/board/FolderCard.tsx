import { Handle, Position, type NodeProps } from '@xyflow/react';
import { memo, useMemo, useState, type CSSProperties } from 'react';
import { baseOf, extOf, formatDate, formatSize, hasFailed, isImage, isPreviewable, pickPreviewFile } from '../cad/formats';
import { AUTO_THUMB_LIMIT, requestThumb, useFileThumb, useMetaUrl } from '../cad/thumbs';
import { folderFiles, useStore } from '../store';
import type { CadFile, CardStatus, FolderData, FolderNode, Storage } from '../types';
import { downloadFiles } from './actions';
import { CameraIcon, exampleProps } from './bits';
import { stemOf } from './layout';
import { CardStyleFields, TagChips } from './Tags';

const ASSEMBLY_HINT = /(asm|assy|assembly|組合|總成|整機|全機|總組)/i;

/** 沒有指定封面時自動挑一個：組合件 > 資料夾裡的圖片 > 最大的可預覽檔 */
function autoCover(list: CadFile[]): CadFile | null {
  const previewable = list.filter((f) => isPreviewable(f.name) && f.size <= AUTO_THUMB_LIMIT && !hasFailed(f));
  const asm = previewable.find((f) => ASSEMBLY_HINT.test(f.name));
  if (asm) return asm;
  const img = list.find((f) => isImage(f.name) && f.size <= AUTO_THUMB_LIMIT);
  if (img) return img;
  return previewable.sort((a, b) => b.size - a.size)[0] ?? null;
}

export function useFolder(data: FolderData) {
  const files = useStore((s) => s.files);
  const storage = useStore((s) => s.storage);
  const failTick = useStore((s) => s.failTick);
  const list = useMemo(() => folderFiles(data, files, storage), [data.folderId, data.path, files, storage]); // eslint-disable-line react-hooks/exhaustive-deps
  const coverFile = useMemo(
    () => (data.customThumb ? null : ((data.coverFileId && files[data.coverFileId]) || autoCover(list))),
    [data.customThumb, data.coverFileId, files, list, failTick], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const cover = useFileThumb(coverFile);
  const custom = useMetaUrl(data.customThumb);
  return { list, coverFile, coverUrl: custom ?? cover.url, job: cover.job };
}

function extSummary(list: CadFile[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const f of list) {
    const e = extOf(f.name) || '?';
    counts.set(e, (counts.get(e) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
}

/**
 * 卡片要顯示的標題：沒自訂過就跟著 Drive 上目前的資料夾名稱（在 Drive 改名會跟著變），
 * 自訂過就用使用者取的名字。
 */
export function folderTitle(data: FolderData, storage: Storage | null): string {
  if (data.titleCustom) return data.title;
  const p = storage?.folders?.get(data.folderId);
  const name = p ? p.split('/').pop() : '';
  return name || data.title;
}

/** 同上，給元件用：檔案清單更新（例如同步到改名）時會重新算 */
function useFolderTitle(data: FolderData): string {
  const storage = useStore((s) => s.storage);
  useStore((s) => s.files);
  return folderTitle(data, storage);
}

/** 面板上的標題欄位：改了就算自訂；自訂過的可以一鍵改回跟著 Drive */
function TitleField({ id, data, label }: { id: string; data: FolderData; label: string }) {
  const update = useStore((s) => s.updateNodeData);
  const storage = useStore((s) => s.storage);
  useStore((s) => s.files);
  const driveName = folderTitle({ ...data, titleCustom: false }, storage);
  const shown = folderTitle(data, storage);
  return (
    <label className="field field-first">
      <span className="field-head">
        {label}
        {data.titleCustom && driveName !== shown && (
          <button type="button" className="link-btn" title={`改回 Drive 上的名稱「${driveName}」，之後 Drive 改名也會跟著變`} onClick={() => update(id, { title: driveName, titleCustom: false })}>
            跟著 Drive 名稱
          </button>
        )}
      </span>
      <input type="text" value={shown} onChange={(e) => update(id, { title: e.target.value, titleCustom: e.target.value !== driveName })} />
    </label>
  );
}

/** 白板上的版本卡片：一個資料夾＝一個版本 */
/** 資料夾捷徑：白板上的一個小標籤，不展開內容，只標示「東西在這個資料夾」 */
const ShortcutNodeView = memo(function ShortcutNodeView({ data, selected }: NodeProps<FolderNode>) {
  const files = useStore((s) => s.files);
  const storage = useStore((s) => s.storage);
  const count = useMemo(() => folderFiles(data, files, storage).length, [data, files, storage]);
  const title = useFolderTitle(data);
  return (
    <div className={'shortcut' + (selected ? ' selected' : '')} title="資料夾捷徑：雙擊可在左側開啟這個資料夾">
      <span className="shortcut-icon">📁</span>
      <span className="shortcut-name">{title}</span>
      <small>{count}</small>
      <Handle type="target" position={Position.Left} id="left" />
      <Handle type="target" position={Position.Top} id="top" />
      <Handle type="source" position={Position.Right} id="right" />
      <Handle type="source" position={Position.Bottom} id="bottom" />
    </div>
  );
});

export function FolderNodeView(props: NodeProps<FolderNode>) {
  return props.data.compact ? <ShortcutNodeView {...props} /> : <VersionNodeView {...props} />;
}

const VersionNodeView = memo(function VersionNodeView({ id, data, selected }: NodeProps<FolderNode>) {
  const { list, coverUrl, coverFile, job } = useFolder(data);
  const picking = useStore((s) => s.pickCompareFrom);
  const latest = list.reduce((t, f) => (f.modifiedTime > t ? f.modifiedTime : t), '');
  const title = useFolderTitle(data);
  const cls = ['card', 'folder-card', selected && 'selected', data.status === 'obsolete' && 'obsolete', picking && picking !== id && 'pickable']
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cls + (data.color ? ' tinted' : '')} style={data.color ? ({ '--card-accent': data.color } as CSSProperties) : undefined}>
      <div className="card-thumb">
        {coverUrl ? (
          <img src={coverUrl} alt="" draggable={false} />
        ) : job ? (
          <div className="thumb-msg">
            {job.state !== 'error' && <span className="spinner" />}
            {job.state === 'error' ? '封面產生失敗' : job.text}
          </div>
        ) : (
          <div className="thumb-msg">
            <b>📁</b>
            {list.length ? (coverFile ? '封面準備中' : '還沒有封面') : '資料夾是空的或已移除'}
            {list.length > 0 && <small>選取後按 Ctrl+V 貼上整機圖或照片</small>}
          </div>
        )}
        <TagChips ids={data.tagIds} />
        {data.status === 'current' && <span className="tag tag-current tag-right">現行版</span>}
        {data.status === 'obsolete' && <span className="tag tag-obsolete tag-right">已作廢</span>}
      </div>
      <div className="card-body">
        <div className="card-name" title={title}>
          {title}
        </div>
        <div className="card-meta">
          {list.length} 個檔案{latest ? ` · ${formatDate(latest).slice(0, 10)}` : ''}
        </div>
        <div className="card-foot">
          {extSummary(list).map(([e, n]) => (
            <span key={e} className="ext">
              {e} {n}
            </span>
          ))}
          {data.images.length > 0 && (
            <span className="card-size with-icon">
              <CameraIcon size={13} /> {data.images.length}
            </span>
          )}
        </div>
        {data.note && <div className="card-note">{data.note}</div>}
      </div>
      <Handle type="target" position={Position.Left} id="left" />
      <Handle type="target" position={Position.Top} id="top" />
      <Handle type="source" position={Position.Right} id="right" />
      <Handle type="source" position={Position.Bottom} id="bottom" />
    </div>
  );
});

async function showImage(file: CadFile) {
  const s = useStore.getState();
  try {
    const buf = await s.storage!.download(file);
    s.set({ lightbox: URL.createObjectURL(new Blob([buf])) });
  } catch (e) {
    s.set({ error: '無法開啟圖片：' + (e instanceof Error ? e.message : String(e)) });
  }
}

/** 右側面板：版本卡片的內容 */
export function FolderPanel({ node, gallery }: { node: FolderNode; gallery: React.ReactNode }) {
  const { id, data } = node;
  const update = useStore((s) => s.updateNodeData);
  const storage = useStore((s) => s.storage);
  const set = useStore((s) => s.set);
  const { list, coverUrl, coverFile } = useFolder(data);
  const [filter, setFilter] = useState('');
  const rootPath = storage?.folders?.get(data.folderId) ?? data.path;
  const url = storage?.folderUrl?.(data.folderId) ?? null;
  const q = filter.trim().toLowerCase();
  const shown = q ? list.filter((f) => f.name.toLowerCase().includes(q)) : list;

  const groups = useMemo(() => {
    const map = new Map<string, CadFile[]>();
    for (const f of shown) {
      const rel = f.path === rootPath ? '' : f.path.slice(rootPath.length + 1);
      if (!map.has(rel)) map.set(rel, []);
      map.get(rel)!.push(f);
    }
    return [...map.entries()];
  }, [shown, rootPath]);

  if (data.compact) {
    return (
      <div>
        <TitleField id={id} data={data} label="捷徑名稱" />
        <p className="muted small break">
          資料夾捷徑 · {list.length} 個檔案
          <br />
          {rootPath}
        </p>
        <div className="btn-row">
          <button className="btn btn-primary" onClick={() => useStore.getState().locate(rootPath)}>
            在左側開啟這個資料夾
          </button>
          {url && (
            <a className="btn" href={url} target="_blank" rel="noreferrer">
              開啟 Drive 資料夾
            </a>
          )}
        </div>
        <div className="btn-row">
          <button className="btn btn-small" onClick={() =>
              update(id, { compact: undefined, ...(!node.data.tagIds?.length && !node.data.color ? useStore.getState().folderLook() : {}) })
            }
            title="變成有封面和檔案清單的版本卡片">
            展開成版本卡片
          </button>
          <button className="btn btn-small btn-danger" onClick={() => useStore.getState().removeNode(id)}>
            從白板移除
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <TitleField id={id} data={data} label="版本名稱" />
      {coverUrl && (
        <img
          className="side-thumb side-thumb-gap"
          src={coverUrl}
          alt=""
          onClick={() => (coverFile && isPreviewable(coverFile.name) ? set({ viewer: { a: coverFile.id, target: id } }) : set({ lightbox: coverUrl }))}
        />
      )}
      <div className="btn-row">
        {url && (
          <a className="btn" href={url} target="_blank" rel="noreferrer">
            開啟 Drive 資料夾
          </a>
        )}
        <button className="btn" onClick={() => set({ pickCompareFrom: id, notice: null })}>
          與另一版比較…
        </button>
        <button className="btn" onClick={() => useStore.getState().locate(rootPath)} title="在左側檔案區跳到這個資料夾">
          顯示資料夾位置
        </button>
        {url ? (
          <button
            className="btn"
            title="由 Drive 把整個資料夾打包成 zip 下載"
            onClick={() => {
              window.open(url, '_blank', 'noopener');
              set({ notice: '已在 Drive 開啟這個資料夾：在上方資料夾名稱旁按 ▾ →「下載」，Drive 會把整個資料夾打包成 zip。' });
            }}
          >
            下載整個資料夾
          </button>
        ) : (
          list.length > 0 && (
            <button
              className="btn"
              onClick={() => {
                if (list.length <= 10 || window.confirm(`要一次下載 ${list.length} 個檔案嗎？瀏覽器可能會詢問是否允許下載多個檔案。`)) void downloadFiles(list);
              }}
            >
              下載全部（{list.length}）
            </button>
          )
        )}
      </div>

      <label className="field">
        這一版的重點
        <textarea
          value={data.note}
          {...exampleProps(data.note, '腳部改金屬鈑金（雷切＋CNC），馬達換成 J4340P', (v) => update(id, { note: v }))}
          onChange={(e) => update(id, { note: e.target.value })}
          rows={4}
        />
        {data.noteBy && data.note && (
          <small className="byline">
            {data.noteBy} · {formatDate(data.noteAt ?? '')}
          </small>
        )}
      </label>

      <CardStyleFields nodeId={id} tagIds={data.tagIds} color={data.color} />

      <div className="field">
        狀態
        <div className="seg seg-full">
          {(
            [
              ['', '未標記'],
              ['current', '現行版'],
              ['obsolete', '已作廢'],
            ] as [CardStatus, string][]
          ).map(([v, label]) => (
            <button key={v} className={data.status === v ? 'on' : ''} onClick={() => update(id, { status: v })}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        檔案（{list.length}）
        {list.length > 12 && <input className="file-filter" type="search" placeholder="篩選檔名" value={filter} onChange={(e) => setFilter(e.target.value)} />}
        <div className="folder-files">
          {groups.map(([rel, items]) => (
            <div key={rel}>
              {rel && <div className="sub-head">📁 {rel}</div>}
              {items.map((f) => (
                <FileRow key={f.id} file={f} nodeId={id} isCover={data.coverFileId === f.id && !data.customThumb} />
              ))}
            </div>
          ))}
          {!shown.length && <p className="muted small">{list.length ? '沒有符合的檔案' : '這個資料夾是空的，或已被移除、搬走。'}</p>}
        </div>
      </div>

      {gallery}

      <div className="btn-row">
        <button className="btn btn-small" onClick={() => update(id, { compact: true })} title="縮成一個小標籤，只當捷徑用">
          縮成捷徑
        </button>
        <button
          className="btn btn-small btn-danger"
          onClick={() => {
            if (!(data.note || data.images.length) || window.confirm('這張卡片的說明和標註圖會一併移除。確定嗎？')) useStore.getState().removeNode(id);
          }}
        >
          從白板移除
        </button>
      </div>
    </div>
  );
}

function FileRow({ file, nodeId, isCover }: { file: CadFile; nodeId: string; isCover: boolean }) {
  const set = useStore((s) => s.set);
  const update = useStore((s) => s.updateNodeData);
  const can3d = isPreviewable(file.name);
  const img = isImage(file.name);
  return (
    <div className="file-row file-row-compact">
      <span className="ext">{extOf(file.name) || '?'}</span>
      <div className="file-info">
        <div className="break">{file.name}</div>
        <small>
          {formatSize(file.size)} · {formatDate(file.modifiedTime).slice(0, 10)}
          {file.modifiedBy ? ` · ${file.modifiedBy}` : ''}
        </small>
      </div>
      <div className="file-acts">
        {can3d && (
          <button title="3D 預覽" onClick={() => set({ viewer: { a: file.id, target: nodeId } })}>
            3D
          </button>
        )}
        {img && (
          <button title="看圖" onClick={() => void showImage(file)}>
            看
          </button>
        )}
        {(can3d || img) && (
          <button
            title={isCover ? '目前的封面' : '設為封面'}
            className={isCover ? 'on' : ''}
            onClick={() => {
              update(nodeId, { coverFileId: file.id, customThumb: undefined });
              if (file.size > AUTO_THUMB_LIMIT) requestThumb(file);
            }}
          >
            ★
          </button>
        )}
        <button title="下載這個檔案" aria-label={'下載 ' + file.name} onClick={() => void downloadFiles([file])}>
          ⬇
        </button>
        {file.webUrl && (
          <a title="在 Drive 開啟" href={file.webUrl} target="_blank" rel="noreferrer">
            ↗
          </a>
        )}
      </div>
    </div>
  );
}

interface Pair {
  name: string;
  a: CadFile;
  b: CadFile;
  same: boolean;
}

/** 把兩個版本資料夾裡的零件配對起來：先比主檔名，再比去掉版本字樣後的零件名 */
function matchFiles(listA: CadFile[], listB: CadFile[]) {
  const index = (list: CadFile[]) => {
    const groups = new Map<string, CadFile[]>();
    for (const f of list) {
      const k = baseOf(f.name).toLowerCase();
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(f);
    }
    return groups;
  };
  const A = index(listA);
  const B = index(listB);
  const pairs: Pair[] = [];
  const onlyA: string[] = [];
  const onlyB: string[] = [];
  const restA = new Map<string, CadFile[]>();
  const restB = new Map<string, CadFile[]>();

  const push = (name: string, ga: CadFile[], gb: CadFile[]) => {
    const a = pickPreviewFile(ga);
    const b = pickPreviewFile(gb);
    if (a && b) pairs.push({ name, a, b, same: a.version === b.version });
  };
  for (const [k, ga] of A) {
    const gb = B.get(k);
    if (gb) push(baseOf(ga[0].name), ga, gb);
    else restA.set(k, ga);
  }
  for (const [k, gb] of B) if (!A.has(k)) restB.set(k, gb);

  // 檔名帶版本字樣（arm_v2 對 arm_v3）的情況：用零件名再配一次，只配一對一的
  const byStem = (rest: Map<string, CadFile[]>) => {
    const m = new Map<string, string[]>();
    for (const k of rest.keys()) {
      const s = stemOf(k);
      if (!m.has(s)) m.set(s, []);
      m.get(s)!.push(k);
    }
    return m;
  };
  const stemA = byStem(restA);
  const stemB = byStem(restB);
  for (const [stem, keysA] of stemA) {
    const keysB = stemB.get(stem);
    if (keysA.length === 1 && keysB?.length === 1) {
      const ga = restA.get(keysA[0])!;
      const gb = restB.get(keysB[0])!;
      push(`${baseOf(ga[0].name)} → ${baseOf(gb[0].name)}`, ga, gb);
      restA.delete(keysA[0]);
      restB.delete(keysB[0]);
    }
  }
  for (const g of restA.values()) onlyA.push(g[0].name);
  for (const g of restB.values()) onlyB.push(g[0].name);
  pairs.sort((x, y) => Number(x.same) - Number(y.same) || x.name.localeCompare(y.name, 'zh-Hant', { numeric: true }));
  return { pairs, onlyA: onlyA.sort(), onlyB: onlyB.sort() };
}

/** 兩個版本之間的零件對照表：哪些改了、哪些沒變、哪些新增或移除 */
export function FolderCompare({ older, newer }: { older: FolderNode; newer: FolderNode }) {
  const files = useStore((s) => s.files);
  const storage = useStore((s) => s.storage);
  const [showSame, setShowSame] = useState(false);
  const { pairs, onlyA, onlyB } = useMemo(
    () => matchFiles(folderFiles(older.data, files, storage), folderFiles(newer.data, files, storage)),
    [older.data, newer.data, files, storage],
  );
  const changed = pairs.filter((p) => !p.same);
  const same = pairs.filter((p) => p.same);

  return (
    <div className="pair-list">
      <p className="muted small break">
        <span className="chip chip-a chip-mini">舊</span> {folderTitle(older.data, storage)}
        <br />
        <span className="chip chip-b chip-mini">新</span> {folderTitle(newer.data, storage)}
      </p>
      <div className="pair-stats">
        <span>
          <b>{changed.length}</b> 個有改
        </span>
        <span>
          <b>{same.length}</b> 個沒變
        </span>
        <span>
          <b>{onlyB.length}</b> 個新增
        </span>
        <span>
          <b>{onlyA.length}</b> 個移除
        </span>
      </div>
      {changed.length > 0 && <div className="sub-head">有改的零件（可 3D 比較）</div>}
      {changed.map((p) => (
        <div key={p.a.id + p.b.id} className="file-row file-row-compact">
          <div className="file-info">
            <div className="break">{p.name}</div>
          </div>
          <button className="btn btn-small btn-primary" onClick={() => useStore.getState().set({ viewer: { a: p.a.id, b: p.b.id, target: newer.id } })}>
            比較
          </button>
        </div>
      ))}
      {onlyB.length > 0 && <div className="sub-head">新版新增</div>}
      {onlyB.map((n) => (
        <div key={n} className="pair-plain added break">
          ＋ {n}
        </div>
      ))}
      {onlyA.length > 0 && <div className="sub-head">新版移除</div>}
      {onlyA.map((n) => (
        <div key={n} className="pair-plain removed break">
          － {n}
        </div>
      ))}
      {same.length > 0 && (
        <button className="btn btn-small btn-ghost" onClick={() => setShowSame((v) => !v)}>
          {showSame ? '收起' : '顯示'}沒變的 {same.length} 個
        </button>
      )}
      {showSame &&
        same.map((p) => (
          <div key={p.a.id} className="pair-plain break">
            {p.name}
          </div>
        ))}
      {!pairs.length && !onlyA.length && !onlyB.length && <p className="muted small">兩個資料夾裡都沒有檔案。</p>}
      <p className="muted small">「有改」是指檔案內容不同。只有 STEP、3dm、STL 等可預覽的格式能做 3D 比較；新增與移除是以主檔名判斷。</p>
    </div>
  );
}

/** 依最後修改時間判斷哪個版本比較舊 */
export function orderFolders(x: FolderNode, y: FolderNode): [FolderNode, FolderNode] {
  const s = useStore.getState();
  const latest = (n: FolderNode) => folderFiles(n.data, s.files, s.storage).reduce((t, f) => (f.modifiedTime > t ? f.modifiedTime : t), '');
  return latest(x) <= latest(y) ? [x, y] : [y, x];
}

/** 拖資料夾進來時的選擇：一張版本卡片，或每個檔案各一張 */
export function FolderDropDialog() {
  const drop = useStore((s) => s.folderDrop);
  if (!drop) return null;
  const close = () => useStore.getState().set({ folderDrop: null });
  return (
    <div className="modal modal-top dialog-wrap" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog">
        <h3>把「{drop.folder.name}」加入白板</h3>
        <p className="muted small">裡面有 {drop.ids.length} 個檔案。</p>
        <button
          className="choice"
          autoFocus
          onClick={() => {
            useStore.getState().addFolderCard(drop.folder, drop.pos);
            close();
          }}
        >
          <b>一張版本卡片（建議）</b>
          <span>整個資料夾代表一個版本。卡片裡可以看所有檔案、挑封面，並和另一個版本逐一比對零件。</span>
        </button>
        <button
          className="choice"
          onClick={() => {
            useStore.getState().addFolderCard(drop.folder, drop.pos, true);
            close();
          }}
        >
          <b>資料夾捷徑</b>
          <span>只放一個小標籤，不展開內容。用來標示「這些東西在這個資料夾」，雙擊可以在左側開啟它。</span>
        </button>
        <button
          className="choice"
          onClick={() => {
            close();
            if (drop.ids.length <= 60 || window.confirm(`要一次加入 ${drop.ids.length} 個檔案嗎？`)) useStore.getState().addFiles(drop.ids, drop.pos);
          }}
        >
          <b>每個檔案各一張卡片</b>
          <span>適合資料夾裡是同一個零件的多個版本，想排出它的演變過程。</span>
        </button>
        <div className="btn-row dialog-actions">
          <button className="btn" onClick={close}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}
