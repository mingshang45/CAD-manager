import { MarkerType } from '@xyflow/react';
import { baseOf, isImage } from '../cad/formats';
import type { BoardNode, CadFile, CardNode, EdgeData, VersionEdge } from '../types';

export const CARD_W = 240;
export const CARD_H = 270;
const COL = 400;
const ROW = 340;
const SINGLES_PER_ROW = 5;

export const uid = (prefix: string) => prefix + Math.random().toString(36).slice(2, 10);

/**
 * 去掉檔名裡的版本字樣，得到「零件名」。
 * bracket_v2、bracket-rev3、bracket final(1)、bracket_20240105 都會變成 bracket。
 */
export function stemOf(name: string): string {
  const original = baseOf(name).toLowerCase();
  let s = original;
  for (let pass = 0; pass < 4; pass++) {
    s = s
      .replace(/\(\d+\)/g, ' ')
      .replace(/(^|[-_ .])(v|ver|version|rev|r)[-_ .]?\d+[a-z]?(?=$|[-_ .])/g, ' ')
      .replace(/(^|[-_ .])(19|20)?\d{6}(?=$|[-_ .])/g, ' ')
      .replace(/(^|[-_ .])(final|new|old|copy|backup|bak|test|latest|fix|fixed|mod)\d*(?=$|[-_ .])/g, ' ')
      .replace(/(複製|副本|修改|修正|最終版?|最新版?|新版|舊版|備份|改)\d*/g, ' ')
      .replace(/[-_ .]+\d{1,3}$/g, ' ')
      .replace(/[-_ .]+/g, ' ')
      .trim();
  }
  return s || original;
}

export function styleEdge(e: VersionEdge): VersionEdge {
  const major = e.data?.kind === 'major';
  const color = major ? '#ea580c' : '#7d8088';
  const marker = { type: MarkerType.ArrowClosed, color, width: 18, height: 18 };
  const arrow = e.data?.arrow ?? 'end';
  return {
    ...e,
    type: 'version',
    markerEnd: arrow === 'end' || arrow === 'both' ? marker : undefined,
    markerStart: arrow === 'start' || arrow === 'both' ? marker : undefined,
  };
}

export function makeEdge(source: string, target: string, data: EdgeData, handles?: { s?: string | null; t?: string | null }): VersionEdge {
  return styleEdge({
    id: uid('e_'),
    source,
    target,
    sourceHandle: handles?.s ?? 'right',
    targetHandle: handles?.t ?? 'left',
    type: 'version',
    data,
  });
}

/**
 * 同資料夾、同主檔名的檔案（bracket.sldprt + bracket.step）視為同一個版本。
 * 圖片自成一組，不會和同名的 CAD 檔併在一起。
 */
export const groupKey = (f: CadFile) => `${f.path}/${baseOf(f.name)}${isImage(f.name) ? '#img' : ''}`.toLowerCase();

/** 白板上已經用到的檔案 ID → 所在卡片 ID */
export function fileToCard(nodes: BoardNode[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const n of nodes) {
    if (n.type !== 'card') continue;
    for (const id of n.data.fileIds) map.set(id, n.id);
  }
  return map;
}

export interface AddResult {
  nodes: BoardNode[];
  edges: VersionEdge[];
  /** 新增的卡片數 */
  added: number;
  /** 原本就在白板上的檔案數 */
  skipped: number;
  newCardIds: string[];
}

/**
 * 把使用者拖進來的檔案變成卡片，從 origin 開始排：
 * 零件名相同的排成一列版本鏈並預先連上建議的箭頭，其餘排成格狀。
 */
export function addFilesToBoard(
  nodes: BoardNode[],
  edges: VersionEdge[],
  files: Record<string, CadFile>,
  ids: string[],
  origin: { x: number; y: number },
): AddResult {
  // 只放使用者拖進來的檔案。一起拖進來的同名檔（例如 .sldprt + .step）併成一張卡片；
  // 白板上已經有同名卡片時，新檔案加進那張卡片
  const requested = ids.map((id) => files[id]).filter((f) => !!f);
  const byGroup = new Map<string, CadFile[]>();
  for (const n of nodes) {
    if (n.type !== 'card') continue;
    for (const id of n.data.fileIds) {
      const f = files[id];
      if (!f) continue;
      const k = groupKey(f);
      if (!byGroup.has(k)) byGroup.set(k, []);
      byGroup.get(k)!.push(f);
    }
  }
  for (const f of requested) {
    const k = groupKey(f);
    if (!byGroup.has(k)) byGroup.set(k, []);
    byGroup.get(k)!.push(f);
  }
  const onBoard = fileToCard(nodes);
  const wantedGroups = new Set<string>();
  let skipped = 0;
  for (const id of ids) {
    const f = files[id];
    if (!f) continue;
    if (onBoard.has(id)) {
      skipped++;
      continue;
    }
    wantedGroups.add(groupKey(f));
  }

  const patched = new Map<string, string[]>();
  const newCards: CardNode[] = [];
  for (const key of wantedGroups) {
    const members = byGroup.get(key)!.filter((f) => !onBoard.has(f.id));
    if (!members.length) continue;
    const existingCard = byGroup.get(key)!.map((f) => onBoard.get(f.id)).find(Boolean);
    if (existingCard) {
      patched.set(existingCard, [...(patched.get(existingCard) ?? []), ...members.map((f) => f.id)]);
      continue;
    }
    newCards.push({
      id: uid('c_'),
      type: 'card',
      position: { x: 0, y: 0 },
      initialWidth: CARD_W,
      initialHeight: CARD_H,
      data: { fileIds: members.map((f) => f.id), note: '', status: '', images: [] },
    });
  }

  const firstFile = (c: CardNode) => files[c.data.fileIds[0]];
  const time = (c: CardNode) => c.data.fileIds.reduce((t, id) => (files[id].modifiedTime > t ? files[id].modifiedTime : t), '');
  newCards.sort((a, b) => time(a).localeCompare(time(b)));

  const chains = new Map<string, CardNode[]>();
  for (const c of newCards) {
    const f = firstFile(c);
    const key = `${f.path}|${stemOf(f.name)}`;
    if (!chains.has(key)) chains.set(key, []);
    chains.get(key)!.push(c);
  }
  const newEdges: VersionEdge[] = [];
  let y = origin.y;
  const singles: CardNode[] = [];
  for (const chain of chains.values()) {
    if (chain.length < 2) {
      singles.push(chain[0]);
      continue;
    }
    chain.forEach((c, i) => {
      c.position = { x: origin.x + i * COL, y };
      if (i > 0) newEdges.push(makeEdge(chain[i - 1].id, c.id, { kind: 'minor', note: '', auto: true }));
    });
    y += ROW;
  }
  singles.forEach((c, i) => {
    c.position = { x: origin.x + (i % SINGLES_PER_ROW) * COL, y: y + Math.floor(i / SINGLES_PER_ROW) * ROW };
  });

  return {
    nodes: [
      ...nodes.map((n) =>
        n.type === 'card' && patched.has(n.id) ? { ...n, data: { ...n.data, fileIds: [...n.data.fileIds, ...patched.get(n.id)!] } } : n,
      ),
      ...newCards,
    ],
    edges: [...edges, ...newEdges],
    added: newCards.length,
    skipped,
    newCardIds: newCards.map((c) => c.id),
  };
}

/** 白板上所有東西的下緣，新東西要放在這之下才不會疊到 */
export function bottomOf(nodes: BoardNode[]): number {
  let max = -Infinity;
  for (const n of nodes) max = Math.max(max, n.position.y + (n.height ?? n.measured?.height ?? CARD_H));
  return isFinite(max) ? max + 90 : 0;
}
