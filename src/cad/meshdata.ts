/** 統一的三角網格格式：所有 CAD 格式轉換後都變成這個，也是快取檔的內容 */
export interface MeshGroup {
  start: number;
  count: number;
  color: [number, number, number] | null;
}

export interface MeshData {
  positions: Float32Array<ArrayBuffer>;
  indices: Uint32Array<ArrayBuffer>;
  groups: MeshGroup[];
}

const MAGIC = 0x4d444143;

/** 合併相鄰且同色的群組，減少繪製批次 */
export function compactGroups(groups: MeshGroup[]): MeshGroup[] {
  const out: MeshGroup[] = [];
  for (const g of groups) {
    if (g.count <= 0) continue;
    const last = out[out.length - 1];
    const same =
      last &&
      last.start + last.count === g.start &&
      ((last.color === null && g.color === null) ||
        (last.color !== null && g.color !== null && last.color.every((v, i) => Math.abs(v - g.color![i]) < 1e-4)));
    if (same) last.count += g.count;
    else out.push({ start: g.start, count: g.count, color: g.color });
  }
  return out;
}

export async function encodeMesh(m: MeshData): Promise<Blob> {
  const header = new TextEncoder().encode(
    JSON.stringify({ v: 1, np: m.positions.length, ni: m.indices.length, groups: m.groups }),
  );
  const pad = (4 - (header.length % 4)) % 4;
  const head = new Uint32Array([MAGIC, header.length + pad]);
  const raw = new Blob([head, header, new Uint8Array(pad).fill(32), m.positions, m.indices]);
  return new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob();
}

export async function decodeMesh(buf: ArrayBuffer): Promise<MeshData> {
  const raw = await new Response(
    new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip')),
  ).arrayBuffer();
  const head = new Uint32Array(raw, 0, 2);
  if (head[0] !== MAGIC) throw new Error('快取檔格式不符');
  const headerLen = head[1];
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 8, headerLen)));
  const pOff = 8 + headerLen;
  return {
    positions: new Float32Array(raw.slice(pOff, pOff + h.np * 4)),
    indices: new Uint32Array(raw.slice(pOff + h.np * 4, pOff + h.np * 4 + h.ni * 4)),
    groups: h.groups,
  };
}
