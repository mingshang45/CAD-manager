// 把 rhino3dm 的執行檔複製到 public/，讓 .3dm 預覽不必連外部 CDN
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('public/rhino3dm', { recursive: true });
for (const f of ['rhino3dm.js', 'rhino3dm.wasm']) {
  copyFileSync(`node_modules/rhino3dm/${f}`, `public/rhino3dm/${f}`);
}
console.log('rhino3dm assets copied');
