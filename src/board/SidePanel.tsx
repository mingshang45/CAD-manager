import { useReactFlow } from '@xyflow/react';
import { baseOf, extOf, formatDate, formatSize, isPreviewable } from '../cad/formats';
import { requestThumb, useCardThumb, useMetaUrl } from '../cad/thumbs';
import { cardFiles, cardPreviewFile, groupOf, isBlank, isCard, isFolder, isRich, useStore } from '../store';
import type { BlankNode, BoardNode, CardImage, CardNode, CardStatus, VersionEdge } from '../types';
import { addImageNode, annotateExisting, attachImageToCard, downloadFiles, openCompare, openPreview, STICKY_COLORS } from './actions';
import { exampleProps } from './bits';
import { FolderCompare, FolderPanel, orderFolders } from './FolderCard';
import { CardStyleFields } from './Tags';

export function SidePanel() {
  const nodes = useStore((s) => s.nodes);
  const edges = useStore((s) => s.edges);
  useStore((s) => s.failTick); // 有檔案轉換失敗時，重新判斷哪些檔案可以預覽
  const focusId = useStore((s) => s.focusId);
  const allSel = nodes.filter((n) => n.selected);
  const selEdges = edges.filter((e) => e.selected);

  // 剛好選了一整個群組：上方顯示群組列，下面照常顯示「最後點的那一個」的內容，
  // 這樣不用拆開群組也能改裡面某張卡片的說明
  const gid = allSel.length > 1 ? groupOf(allSel[0]) : undefined;
  const wholeGroup =
    !!gid && allSel.every((n) => groupOf(n) === gid) && nodes.filter((n) => groupOf(n) === gid && !n.hidden).length === allSel.length;
  const focus = wholeGroup ? (allSel.find((n) => n.id === focusId) ?? allSel[0]) : null;
  const selNodes = focus ? [focus] : allSel;
  const cards = selNodes.filter(isCard);
  const folders = selNodes.filter(isFolder);

  const groupBar =
    allSel.length > 1 ? (
      <div className="group-bar">
        {wholeGroup ? (
          <>
            <span>
              <b>群組</b> · {allSel.length} 個項目
            </span>
            <button className="btn btn-small" onClick={() => useStore.getState().ungroupSelected()} title="Ctrl+Shift+G">
              取消群組
            </button>
          </>
        ) : (
          <>
            <span>已選取 {allSel.length} 個項目</span>
            <button className="btn btn-small btn-primary" onClick={() => useStore.getState().groupSelected()} title="Ctrl+G">
              組成群組
            </button>
          </>
        )}
      </div>
    ) : null;

  let body;
  if (selNodes.length === 2 && cards.length === 2) body = <TwoCards a={cards[0]} b={cards[1]} />;
  else if (selNodes.length === 2 && folders.length === 2) {
    const [older, newer] = orderFolders(folders[0], folders[1]);
    body = (
      <div>
        <h3>比較兩個版本</h3>
        <FolderCompare older={older} newer={newer} />
      </div>
    );
  } else if (selNodes.length === 1 && cards.length === 1) body = <CardPanel key={cards[0].id} node={cards[0]} />;
  else if (selNodes.length === 1 && folders.length === 1)
    body = <FolderPanel key={folders[0].id} node={folders[0]} gallery={<Gallery nodeId={folders[0].id} images={folders[0].data.images} customThumb={folders[0].data.customThumb} />} />;
  else if (selNodes.length === 1 && isBlank(selNodes[0])) body = <BlankPanel key={selNodes[0].id} node={selNodes[0]} />;
  else if (selNodes.length === 1 && selNodes[0].type === 'sticky') body = <StickyPanel id={selNodes[0].id} color={selNodes[0].data.color} />;
  else if (selNodes.length === 1 && selNodes[0].type === 'image') body = <ImagePanel id={selNodes[0].id} meta={selNodes[0].data.meta} />;
  else if (selNodes.length === 0 && selEdges.length === 1) body = <EdgePanel key={selEdges[0].id} edge={selEdges[0]} />;
  else if (selNodes.length > 1)
    body = <p className="muted small">快捷鍵 Ctrl+G。組好後點其中一個就整組選取、一起移動。</p>;
  else return null; // 沒選東西時不佔位置，把空間留給白板

  return (
    <aside className="side">
      {groupBar}
      {focus && <p className="muted small group-hint">下面是你點的那一個項目；點群組裡其他項目可以切換。</p>}
      {body}
    </aside>
  );
}

function TwoCards({ a, b }: { a: CardNode; b: CardNode }) {
  const files = useStore((s) => s.files);
  const name = (n: CardNode) => cardFiles(n.data, files)[0]?.name ?? '（檔案已移除）';
  return (
    <div>
      <h3>已選取兩個版本</h3>
      <p className="muted break">{name(a)}</p>
      <p className="muted break">{name(b)}</p>
      <button className="btn btn-primary btn-block" onClick={() => openCompare(a.id, b.id)}>
        比較這兩版
      </button>
    </div>
  );
}

/** 卡片裡已經不在雲端的檔案：列出最後看到時的檔名和位置 */
function MissingFiles({ data }: { data: CardNode['data'] }) {
  const files = useStore((s) => s.files);
  const gone = data.fileIds.filter((fid) => !files[fid]);
  if (!gone.length) return null;
  return (
    <div className="missing-list">
      {gone.map((fid) => {
        const k = data.known?.[fid];
        return (
          <div key={fid} className="file-row file-missing">
            <span className="ext">{k ? extOf(k.name) || '?' : '?'}</span>
            <div className="file-info">
              <div className="break">{k?.name ?? '（沒有記下檔名）'}</div>
              <small className="break">已移除或搬走{k ? ` · 原本在 ${k.path || '最上層'}` : ''}</small>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function CardPanel({ node }: { node: CardNode }) {
  const { id, data } = node;
  const files = useStore((s) => s.files);
  const update = useStore((s) => s.updateCard);
  const set = useStore((s) => s.set);
  const list = cardFiles(data, files);
  const { url, previewFile } = useCardThumb(data);
  const main = previewFile ?? list[0];

  if (!main) {
    return (
      <div>
        <h3>檔案已移除或搬走</h3>
        <p className="muted small">這張卡片對應的檔案已經不在開啟的資料夾裡（被刪除，或搬到範圍外）。檔案搬回來或從垃圾桶還原後，卡片會自動接回去。</p>
        <MissingFiles data={data} />
        <label className="field">
          說明
          <textarea value={data.note} onChange={(e) => update(id, { note: e.target.value })} rows={3} />
        </label>
        <button className="btn btn-block btn-danger" onClick={() => useStore.getState().removeNode(id)}>
          從白板移除
        </button>
      </div>
    );
  }

  return (
    <div>
      <h3 className="break">{baseOf(main.name)}</h3>
      {url && <img className="side-thumb" src={url} alt="" onClick={() => (previewFile ? openPreview(id) : set({ lightbox: url }))} />}
      <div className="btn-row">
        <button className="btn btn-primary" disabled={!previewFile} onClick={() => openPreview(id)}>
          3D 預覽
        </button>
        <button className="btn" disabled={!previewFile} onClick={() => set({ pickCompareFrom: id, notice: null })}>
          與另一版比較…
        </button>
        <button className="btn" onClick={() => useStore.getState().locate(main.path, main.id)} title="在左側檔案區跳到這個檔案所在的資料夾">
          顯示檔案位置
        </button>
        <button className="btn" onClick={() => void downloadFiles(list)} title={list.map((f) => f.name).join('\n')}>
          {list.length > 1 ? `下載全部（${list.length}）` : '下載'}
        </button>
      </div>
      {!previewFile && (
        <p className="muted small">
          .{extOf(main.name)} 無法在瀏覽器裡 3D 預覽。如果是 CAD 原生檔，在同一資料夾放一份同名的 STEP 就能預覽與比較；也可以按 Ctrl+V 貼上截圖。
        </p>
      )}

      <label className="field">
        這一版改了什麼
        <textarea
          value={data.note}
          {...exampleProps(data.note, '安裝孔由 M4 改 M5，加強肋加厚', (v) => update(id, { note: v }))}
          onChange={(e) => update(id, { note: e.target.value })}
          rows={3}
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
        檔案
        {list.map((f) => (
          <div key={f.id} className="file-row">
            <span className="ext">{extOf(f.name) || '?'}</span>
            <div className="file-info">
              <div className="break">{f.name}</div>
              <small>
                {formatSize(f.size)} · {formatDate(f.modifiedTime)}
                {f.modifiedBy ? ` · ${f.modifiedBy}` : ''}
                {f.path ? ` · ${f.path}` : ''}
              </small>
            </div>
            <div className="file-acts">
              {isPreviewable(f.name) && (
                <button title="用這個檔案開 3D 預覽" onClick={() => set({ viewer: { a: f.id, target: id } })}>
                  3D
                </button>
              )}
              {isPreviewable(f.name) && list.filter((o) => isPreviewable(o.name)).length > 1 && (
                <button
                  title={previewFile?.id === f.id ? '目前用這個檔案預覽和比較' : '改用這個檔案預覽和比較'}
                  className={previewFile?.id === f.id ? 'on' : ''}
                  onClick={() => {
                    update(id, { previewFileId: f.id, customThumb: undefined });
                    requestThumb(f);
                  }}
                >
                  ★
                </button>
              )}
              <button title="下載這個檔案" aria-label={'下載 ' + f.name} onClick={() => void downloadFiles([f])}>
                ⬇
              </button>
              {f.webUrl && (
                <a title="在 Drive 開啟" href={f.webUrl} target="_blank" rel="noreferrer">
                  ↗
                </a>
              )}
            </div>
          </div>
        ))}
        {list.filter((o) => isPreviewable(o.name)).length > 1 && <p className="muted small">★ 表示目前用哪個檔案預覽和比較，可以自己換。</p>}
        <MissingFiles data={data} />
      </div>

      <Gallery nodeId={id} images={data.images} customThumb={data.customThumb} />

      <div className="btn-row">
        {previewFile && (
          <button
            className="btn btn-small"
            onClick={() => {
              if (data.customThumb) update(id, { customThumb: undefined });
              requestThumb(previewFile);
            }}
          >
            重新產生預覽
          </button>
        )}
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

/** 卡片上的標註圖與照片（檔案卡片和版本卡片共用） */
function Gallery({ nodeId, images, customThumb }: { nodeId: string; images: CardImage[]; customThumb?: string }) {
  return (
    <div className="field">
      標註圖與照片（{images.length}）
      <label className="btn btn-small upload-btn">
        ＋ 上傳圖片
        <input
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={async (e) => {
            const picked = [...(e.target.files ?? [])];
            e.target.value = '';
            try {
              for (const f of picked) await attachImageToCard(nodeId, f);
            } catch (err) {
              useStore.getState().set({ error: '上傳失敗：' + (err instanceof Error ? err.message : String(err)) });
            }
          }}
        />
      </label>
      {images.length === 0 && <p className="muted small">也可以選取卡片後按 Ctrl+V 貼上截圖、照片，或在 3D 預覽裡按「截圖並標註」。</p>}
      <div className="gallery">
        {images.map((img) => (
          <GalleryItem key={img.id} nodeId={nodeId} img={img} isThumb={customThumb === img.meta} />
        ))}
      </div>
    </div>
  );
}

function GalleryItem({ nodeId, img, isThumb }: { nodeId: string; img: CardImage; isThumb: boolean }) {
  const url = useMetaUrl(img.meta);
  const rf = useReactFlow();
  const patchImages = (fn: (images: CardImage[]) => CardImage[], extra: Record<string, unknown> = {}) => {
    const s = useStore.getState();
    const node = s.nodes.find((n) => n.id === nodeId);
    if (isRich(node)) s.updateNodeData(nodeId, { images: fn(node.data.images), ...extra });
  };
  return (
    <div className="gallery-item">
      {url ? <img src={url} alt="" onClick={() => useStore.getState().set({ lightbox: url })} /> : <div className="thumb-msg">…</div>}
      {img.by && (
        <small className="byline gallery-by">
          {img.by} · {formatDate(img.at ?? '')}
        </small>
      )}
      <div className="gallery-actions">
        <button
          title="再標註"
          onClick={() =>
            annotateExisting(img.meta, '標註圖', (meta) =>
              patchImages((imgs) => imgs.map((i) => (i.id === img.id ? { ...i, meta } : i)), isThumb ? { customThumb: meta } : {}),
            )
          }
        >
          ✎
        </button>
        <button
          title="放到白板上"
          onClick={() => {
            const node = rf.getNode(nodeId);
            const pos = node ? { x: node.position.x, y: node.position.y + 320 } : { x: 0, y: 0 };
            void addImageNode(img.meta, pos);
          }}
        >
          ⧉
        </button>
        <button
          title={isThumb ? '取消當作卡片封面' : '當作卡片封面'}
          className={isThumb ? 'on' : ''}
          onClick={() => useStore.getState().updateNodeData(nodeId, { customThumb: isThumb ? undefined : img.meta })}
        >
          ★
        </button>
        <button title="刪除" onClick={() => patchImages((imgs) => imgs.filter((i) => i.id !== img.id), isThumb ? { customThumb: undefined } : {})}>
          🗑
        </button>
      </div>
    </div>
  );
}

function BlankPanel({ node }: { node: BlankNode }) {
  const { id, data } = node;
  const update = useStore((s) => s.updateNodeData);
  const url = useMetaUrl(data.customThumb);
  return (
    <div>
      <label className="field field-first">
        版本名稱
        <input
          type="text"
          value={data.title}
          autoFocus={!data.title}
          onChange={(e) => update(id, { title: e.target.value })}
          {...exampleProps(data.title, 'little_white_V1', (v) => update(id, { title: v }))}
        />
      </label>
      {url && <img className="side-thumb side-thumb-gap" src={url} alt="" onClick={() => useStore.getState().set({ lightbox: url })} />}
      <label className="field">
        這一版的重點
        <textarea
          value={data.note}
          onChange={(e) => update(id, { note: e.target.value })}
          rows={4}
          {...exampleProps(data.note, '全 3D 列印，尚未建立完整 CAD 檔', (v) => update(id, { note: v }))}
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
      <Gallery nodeId={id} images={data.images} customThumb={data.customThumb} />
      <p className="muted small">第一張加入的圖片會自動當作封面；按圖片下方的 ★ 可以換。</p>
      <div className="btn-row">
        <button
          className="btn btn-small btn-danger"
          onClick={() => {
            if (!(data.note || data.images.length) || window.confirm('這張卡片的說明和圖片會一併移除。確定嗎？')) useStore.getState().removeNode(id);
          }}
        >
          從白板移除
        </button>
      </div>
    </div>
  );
}

/** 線的粗細分成固定幾級，不同的線比較容易調成一樣粗 */
const WIDTH_STEPS: [number, string][] = [
  [1, '極細'],
  [2, '細'],
  [3.5, '中'],
  [5, '粗'],
  [7, '特粗'],
];

function EdgePanel({ edge }: { edge: VersionEdge }) {
  const files = useStore((s) => s.files);
  const nodes = useStore((s) => s.nodes);
  const update = useStore((s) => s.updateEdge);
  const src = nodes.find((n) => n.id === edge.source);
  const dst = nodes.find((n) => n.id === edge.target);
  const name = (n: BoardNode | undefined) =>
    isCard(n)
      ? (cardFiles(n.data, files)[0]?.name ?? '（檔案已移除）')
      : isFolder(n)
        ? n.data.title
        : isBlank(n)
          ? n.data.title || '未命名的版本'
          : n?.type === 'sticky'
            ? '便利貼：' + (n.data.text.trim().slice(0, 20) || '（空白）')
            : n?.type === 'image'
              ? '圖片'
              : '—';
  const bothCards = isCard(src) && isCard(dst);
  const bothFolders = isFolder(src) && isFolder(dst);
  const canCompare = bothCards && !!cardPreviewFile(src.data, files) && !!cardPreviewFile(dst.data, files);
  const kind = edge.data?.kind ?? 'minor';
  // 箭頭指向起點時，代表實際的方向是反過來的：說明文字和版本比較都跟著對調
  const arrow = edge.data?.arrow ?? 'end';
  const [from, to] = arrow === 'start' ? [dst, src] : [src, dst];

  return (
    <div>
      <h3>版本變更</h3>
      <p className="muted break">
        {name(from)}
        <br />
        {arrow === 'both' ? '↔' : arrow === 'none' ? '—' : '→'} {name(to)}
      </p>
      {edge.data?.auto && <p className="callout">這條線是依檔名推測的。確認無誤請按下方任一類型，不對就刪除。</p>}
      <div className="field">
        類型
        <div className="seg seg-full">
          <button className={kind === 'minor' && !edge.data?.auto ? 'on' : ''} onClick={() => update(edge.id, { kind: 'minor' })}>
            小修改
          </button>
          <button className={kind === 'major' ? 'on major' : ''} onClick={() => update(edge.id, { kind: 'major' })}>
            大改版
          </button>
        </div>
      </div>
      <div className="field">
        箭頭方向
        <div className="seg seg-full arrow-steps">
          {(
            [
              ['end', '→', '指向終點'],
              ['start', '←', '反過來，指向起點'],
              ['both', '↔', '兩端都有箭頭'],
              ['none', '—', '不畫箭頭'],
            ] as const
          ).map(([v, icon, label]) => (
            <button key={v} className={arrow === v ? 'on' : ''} onClick={() => update(edge.id, { arrow: v })} title={label} aria-label={'箭頭：' + label}>
              {icon}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        線型
        <div className="seg seg-full">
          {(
            [
              ['curve', '曲線'],
              ['straight', '直線'],
              ['step', '折線'],
            ] as const
          ).map(([v, label]) => (
            <button key={v} className={(edge.data?.shape ?? 'curve') === v ? 'on' : ''} onClick={() => update(edge.id, { shape: v })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        樣式
        <div className="seg seg-full">
          {(
            [
              ['solid', '實線'],
              ['dashed', '虛線'],
              ['dotted', '點線'],
            ] as const
          ).map(([v, label]) => (
            <button key={v} className={(edge.data?.dash ?? 'solid') === v && !edge.data?.auto ? 'on' : ''} onClick={() => update(edge.id, { dash: v })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        粗細
        <div className="seg seg-full width-steps">
          {WIDTH_STEPS.map(([w, label]) => (
            <button
              key={w}
              className={Math.abs((edge.data?.width ?? (kind === 'major' ? 3.5 : 2)) - w) < 0.26 ? 'on' : ''}
              onClick={() => update(edge.id, { width: w })}
              title={label}
              aria-label={'粗細：' + label}
            >
              <svg width="30" height="14" aria-hidden="true">
                <line x1="2" y1="7" x2="28" y2="7" stroke="currentColor" strokeWidth={w} strokeLinecap="round" />
              </svg>
            </button>
          ))}
        </div>
      </div>
      <p className="muted small">
        在線上<b>按兩下</b>可以加一個節點，拖曳節點調整線的走向，再對節點按兩下可以刪除。
        {(edge.data?.points?.length ?? 0) > 0 && (
          <>
            {' '}
            <button className="link-btn" onClick={() => update(edge.id, { points: [] })}>
              清除全部 {edge.data!.points!.length} 個節點
            </button>
          </>
        )}
      </p>
      <label className="field">
        改了什麼
        <textarea
          value={edge.data?.note ?? ''}
          placeholder="會顯示在箭頭上"
          onChange={(e) => update(edge.id, { note: e.target.value })}
          rows={3}
        />
        {edge.data?.noteBy && edge.data.note && (
          <small className="byline">
            {edge.data.noteBy} · {formatDate(edge.data.noteAt ?? '')}
          </small>
        )}
      </label>
      {bothCards && (
        <>
          <button className="btn btn-primary btn-block" disabled={!canCompare} onClick={() => openCompare(edge.source, edge.target)}>
            比較這兩版
          </button>
          {!canCompare && <p className="muted small">兩端都要有可預覽的檔案（STEP、3dm、STL 等）才能比較。</p>}
        </>
      )}
      {bothFolders && (
        <div className="field">
          零件對照
          <FolderCompare older={isFolder(from) ? from : src} newer={isFolder(to) ? to : dst} />
        </div>
      )}
      <button className="btn btn-block btn-danger" onClick={() => useStore.getState().removeEdge(edge.id)}>
        刪除這條線
      </button>
    </div>
  );
}

function StickyPanel({ id, color }: { id: string; color: string }) {
  const update = useStore((s) => s.updateNodeData);
  return (
    <div>
      <h3>便利貼</h3>
      <div className="swatches">
        {STICKY_COLORS.map((c) => (
          <button
            key={c}
            className={'swatch' + (c === color ? ' on' : '')}
            style={{ background: c }}
            onClick={() => update(id, { color: c })}
            aria-label={'顏色 ' + c}
          />
        ))}
      </div>
      <p className="muted small">拖上緣的深色條可以移動。</p>
      <button className="btn btn-block btn-danger" onClick={() => useStore.getState().removeNode(id)}>
        刪除便利貼
      </button>
    </div>
  );
}

function ImagePanel({ id, meta }: { id: string; meta: string }) {
  const url = useMetaUrl(meta);
  return (
    <div>
      <h3>圖片</h3>
      {url && <img className="side-thumb" src={url} alt="" onClick={() => useStore.getState().set({ lightbox: url })} />}
      <button
        className="btn btn-primary btn-block"
        onClick={() => annotateExisting(meta, '白板圖片', (m) => useStore.getState().updateNodeData(id, { meta: m }))}
      >
        標註這張圖
      </button>
      <button className="btn btn-block btn-danger" onClick={() => useStore.getState().removeNode(id)}>
        從白板移除
      </button>
    </div>
  );
}
