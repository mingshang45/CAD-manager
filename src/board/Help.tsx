import { useEffect, useState } from 'react';
import { useStore } from '../store';

const SEEN_KEY = 'cadboard.helpSeen';

/** 第一次進來時自動顯示的教學；之後可以從工具列的「？」再打開 */
export function HelpDialog() {
  const open = useStore((s) => s.helpOpen);
  const [skip, setSkip] = useState(localStorage.getItem(SEEN_KEY) === '1');

  useEffect(() => {
    if (localStorage.getItem(SEEN_KEY) !== '1') useStore.getState().set({ helpOpen: true });
  }, []);

  if (!open) return null;
  const close = () => {
    if (skip) localStorage.setItem(SEEN_KEY, '1');
    else localStorage.removeItem(SEEN_KEY);
    useStore.getState().set({ helpOpen: false });
  };

  return (
    <div className="modal modal-top dialog-wrap" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog dialog-wide help" onKeyDown={(e) => e.key === 'Escape' && close()}>
        <h3>怎麼用</h3>
        <div className="help-cols">
          <div>
            <h4>把檔案放上白板</h4>
            <ul>
              <li>
                左邊像雲端硬碟一樣瀏覽資料夾。把<b>資料夾</b>拖到白板上，變成一張<b>版本卡片</b>，代表那一整個版本。
              </li>
              <li>把<b>單一檔案</b>拖進來則是檔案卡片，適合追蹤某個零件的演變。</li>
              <li>
                選取卡片後按 <kbd>Ctrl</kbd>+<kbd>V</kbd> 可貼上截圖或照片。沒選卡片時會貼到白板上。
              </li>
            </ul>
            <h4>記錄版本關係</h4>
            <ul>
              <li>滑鼠移到卡片上，從邊緣的圓點拉線到另一張卡片，表示「這一版是從那一版改來的」。</li>
              <li>
                點箭頭可以標成<b>小修改</b>或<b>大改版</b>，並寫下改了什麼。
              </li>
              <li>在線上<b>按兩下</b>可以加節點，拖曳節點調整線的走向；右側可以換成直線或折線。</li>
            </ul>
          </div>
          <div>
            <h4>預覽和比較</h4>
            <ul>
              <li>雙擊卡片開 3D 預覽。</li>
              <li>
                按住 <kbd>Ctrl</kbd> 點兩張卡片，或點它們之間的箭頭，可以比較兩版。
              </li>
            </ul>
            <h4>操作白板</h4>
            <ul>
              <li>
                按住<b>滑鼠右鍵</b>（或中鍵）拖曳來移動畫面，滾輪縮放。
              </li>
              <li>
                在空白處按住<b>左鍵</b>拖曳可以框選多張卡片。
              </li>
              <li>拖曳卡片或便利貼時，靠近其他東西的邊緣、中線或相等間隔會自動吸附，並出現粉紅色輔助線。</li>
              <li>選取多個項目後，拖外框上的控制點可以把彼此的間距拉寬或縮窄。</li>
              <li>選取多個項目後按 <b>Ctrl+G</b> 組成群組，之後點其中一個就整組選取、一起移動；<b>Ctrl+Shift+G</b> 取消群組。</li>
              <li><b>Ctrl+Z</b> 復原、<b>Ctrl+Y</b> 重做，<b>Ctrl+A</b> 選取白板上全部。</li>
              <li>右上角的調色盤可以換背景顏色。</li>
              <li>工具列的「編輯紀錄」可以找回被刪掉的東西。</li>
            </ul>
          </div>
        </div>
        <div className="help-legend">
          <span>
            <svg width="44" height="10">
              <line x1="0" y1="5" x2="44" y2="5" stroke="#64748b" strokeWidth="2" />
            </svg>
            小修改
          </span>
          <span>
            <svg width="44" height="10">
              <line x1="0" y1="5" x2="44" y2="5" stroke="#ea580c" strokeWidth="3.5" />
            </svg>
            大改版
          </span>
          <span>
            <svg width="44" height="10">
              <line x1="0" y1="5" x2="44" y2="5" stroke="#64748b" strokeWidth="2" strokeDasharray="7 6" />
            </svg>
            依檔名推測，尚未確認
          </span>
        </div>
        <div className="btn-row dialog-actions help-actions">
          <label className="tool">
            <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />
            下次不再自動顯示
          </label>
          <span className="spacer" />
          <button className="btn btn-primary" autoFocus onClick={close}>
            知道了
          </button>
        </div>
      </div>
    </div>
  );
}
