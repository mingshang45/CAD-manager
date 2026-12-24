import type { KeyboardEvent } from 'react';

/** 簡單的相機圖示，用線條畫，縮小也不會糊掉 */
export function CameraIcon({ size = 30 }: { size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13.5" r="3.5" />
    </svg>
  );
}

/**
 * 欄位空白時顯示範例文字，按 Tab 就把範例填進去。
 * 用法：<input value={v} onChange={…} {...exampleProps(v, '範例', set)} />
 */
export function exampleProps(value: string, example: string, apply: (text: string) => void) {
  return {
    placeholder: `例：${example}（按 Tab 套用）`,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Tab' && !e.shiftKey && !value) {
        e.preventDefault();
        apply(example);
      }
    },
  };
}
