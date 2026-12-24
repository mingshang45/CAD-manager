/** 最近幾天的紀錄全部保留；更早的每天只留當天最後一份 */
export const HIST_KEEP_ALL_DAYS = 7;

/**
 * 整理編輯紀錄：近 7 天的全部保留，更早的每天只留最後一份，總數最多 HIST_LIMIT 筆。
 * 這樣同樣的筆數可以往回涵蓋好幾個月，而不是只有幾天。
 */
export function thinHistory<T extends { name: string; at: string }>(list: T[], limit = 300, now = Date.now()): T[] {
  const cutoff = now - HIST_KEEP_ALL_DAYS * 86_400_000;
  const lastOfDay = new Map<string, T>();
  for (const e of list) {
    const t = Date.parse(e.at);
    if (!(t < cutoff)) continue;
    lastOfDay.set(new Date(t).toLocaleDateString('sv'), e); // 清單是由舊到新，最後寫入的就是當天最後一份
  }
  const keepOld = new Set([...lastOfDay.values()].map((e) => e.name));
  return list.filter((e) => !(Date.parse(e.at) < cutoff) || keepOld.has(e.name)).slice(-limit);
}

