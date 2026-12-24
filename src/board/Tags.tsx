import { useState } from 'react';
import { useStore } from '../store';

/** 標籤和外框可以選的顏色 */
export const TAG_COLORS = ['#6366f1', '#14b8a6', '#f59e0b', '#ef4444', '#ec4899', '#22c55e', '#0ea5e9', '#64748b'];

/** 卡片左上角的標籤 */
export function TagChips({ ids }: { ids?: string[] }) {
  const tags = useStore((s) => s.tags);
  if (!ids?.length) return null;
  const list = ids.map((id) => tags.find((t) => t.id === id)).filter((t) => !!t);
  if (!list.length) return null;
  return (
    <span className="tag-chips">
      {list.slice(0, 3).map((t) => (
        <span key={t.id} className="tag" style={{ background: t.color }}>
          {t.name}
        </span>
      ))}
      {list.length > 3 && <span className="tag tag-more">+{list.length - 3}</span>}
    </span>
  );
}

/** 右側面板：替卡片選標籤、管理這張白板的標籤，以及選外框顏色 */
export function CardStyleFields({ nodeId, tagIds, color }: { nodeId: string; tagIds?: string[]; color?: string }) {
  const tags = useStore((s) => s.tags);
  const update = useStore((s) => s.updateNodeData);
  const [manage, setManage] = useState(false);
  const mine = tagIds ?? [];

  const toggle = (id: string) => update(nodeId, { tagIds: mine.includes(id) ? mine.filter((t) => t !== id) : [...mine, id] });

  const create = () =>
    useStore.getState().set({
      ask: {
        title: '新標籤',
        hint: '標籤屬於這張白板，建好之後每張卡片都可以用。',
        placeholder: '例如：版本、已送廠、待確認',
        confirmText: '建立',
        onSubmit: (name) => {
          const s = useStore.getState();
          const id = s.addTag(name, TAG_COLORS[s.tags.length % TAG_COLORS.length]);
          const node = s.nodes.find((n) => n.id === nodeId);
          const current = ((node?.data as { tagIds?: string[] } | undefined)?.tagIds ?? []) as string[];
          s.updateNodeData(nodeId, { tagIds: [...current, id] });
        },
      },
    });

  return (
    <>
      <div className="field">
        <span className="field-head">
          標籤
          {tags.length > 0 && (
            <button className="link-btn" onClick={() => setManage((v) => !v)}>
              {manage ? '完成' : '管理標籤'}
            </button>
          )}
        </span>
        <div className="tag-pick">
          {tags.map((t) => {
            const on = mine.includes(t.id);
            return (
              <button
                key={t.id}
                className="tag-toggle"
                style={on ? { background: t.color, borderColor: t.color, color: '#fff' } : { borderColor: t.color, color: t.color }}
                onClick={() => toggle(t.id)}
                title={on ? '點一下從這張卡片拿掉' : '點一下加到這張卡片'}
              >
                {t.name}
              </button>
            );
          })}
          <button className="tag-toggle add" onClick={create}>
            ＋ 新標籤
          </button>
        </div>
        {manage &&
          tags.map((t) => (
            <div key={t.id} className="tag-manage">
              <span className="tag tag-static" style={{ background: t.color }}>
                {t.name}
              </span>
              <span className="swatches swatches-small">
                {TAG_COLORS.map((c) => (
                  <button
                    key={c}
                    className={'swatch' + (c === t.color ? ' on' : '')}
                    style={{ background: c }}
                    onClick={() => useStore.getState().updateTag(t.id, { color: c })}
                    aria-label={'標籤顏色 ' + c}
                  />
                ))}
              </span>
              <button
                className="btn btn-small"
                onClick={() =>
                  useStore.getState().set({
                    ask: { title: '標籤改名', initial: t.name, confirmText: '儲存', onSubmit: (name) => useStore.getState().updateTag(t.id, { name }) },
                  })
                }
              >
                改名
              </button>
              <button
                className="btn btn-small btn-danger"
                onClick={() => {
                  if (window.confirm(`要刪除標籤「${t.name}」嗎？\n\n所有卡片上的這個標籤都會一起拿掉。`)) useStore.getState().removeTag(t.id);
                }}
              >
                刪除
              </button>
            </div>
          ))}
      </div>

      <div className="field">
        外框顏色
        <div className="swatches swatches-wrap">
          <button className={'swatch swatch-none' + (!color ? ' on' : '')} onClick={() => update(nodeId, { color: undefined })} title="預設" aria-label="預設外框" />
          {TAG_COLORS.map((c) => (
            <button key={c} className={'swatch' + (c === color ? ' on' : '')} style={{ background: c }} onClick={() => update(nodeId, { color: c })} aria-label={'外框 ' + c} />
          ))}
          <label className="swatch swatch-custom" title="自訂顏色">
            <input type="color" value={color ?? '#6366f1'} onChange={(e) => update(nodeId, { color: e.target.value })} />＋
          </label>
        </div>
      </div>
    </>
  );
}
