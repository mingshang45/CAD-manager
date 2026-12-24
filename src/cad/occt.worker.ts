/// <reference lib="webworker" />
// 在背景執行緒用 OpenCascade 把 STEP / IGES / BREP 轉成三角網格，避免卡住畫面
import occtimportjs from 'occt-import-js';
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url';
import { compactGroups, type MeshGroup } from './meshdata';

interface OcctMesh {
  color?: [number, number, number];
  attributes: { position: { array: number[] } };
  index: { array: number[] };
  brep_faces?: { first: number; last: number; color: [number, number, number] | null }[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let occtPromise: Promise<any> | null = null;

// 網格精細度：[線性偏差（相對外框大小）, 角度偏差（弧度）]，數字越大越粗、越快
const QUALITY: [number, number][] = [
  [0.001, 0.5],
  [0.003, 0.7],
  [0.006, 0.9],
];

self.onmessage = async (e: MessageEvent<{ id: number; ext: string; buffer: ArrayBuffer; quality?: number }>) => {
  const { id, ext, buffer } = e.data;
  const [linear, angular] = QUALITY[e.data.quality ?? 0] ?? QUALITY[0];
  try {
    occtPromise ??= occtimportjs({ locateFile: () => wasmUrl });
    const occt = await occtPromise;
    const bytes = new Uint8Array(buffer);
    const params = {
      linearUnit: 'millimeter',
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection: linear,
      angularDeflection: angular,
    };
    const res =
      ext === 'iges' || ext === 'igs'
        ? occt.ReadIgesFile(bytes, params)
        : ext === 'brep'
          ? occt.ReadBrepFile(bytes, params)
          : occt.ReadStepFile(bytes, params);
    if (!res.success) {
      const mb = bytes.length / 1e6;
      throw new Error(
        mb > 50
          ? `這個檔案有 ${mb.toFixed(0)} MB，超出瀏覽器裡轉換器的記憶體上限（2 GB），無法轉換。可以改用同名的 .3dm，或只預覽單一零件。`
          : '無法解析這個檔案（格式可能損壞或不支援）',
      );
    }
    const meshes: OcctMesh[] = res.meshes;

    let np = 0;
    let ni = 0;
    for (const m of meshes) {
      np += m.attributes.position.array.length;
      ni += m.index.array.length;
    }
    if (ni === 0) {
      const mb = (bytes.length / 1e6).toFixed(0);
      throw new Error(
        `轉換器讀完了檔案（${mb} MB，${meshes.length} 個物件），但沒有產生任何可顯示的面。` +
          '常見原因：檔案太大超出瀏覽器記憶體、檔案裡只有曲線或網格而沒有實體，或匯出時用了這個轉換器不支援的 STEP 版本。',
      );
    }
    const positions = new Float32Array(np);
    const indices = new Uint32Array(ni);
    const groups: MeshGroup[] = [];
    let vo = 0;
    let io = 0;
    for (const m of meshes) {
      const pos = m.attributes.position.array;
      const idx = m.index.array;
      positions.set(pos, vo);
      const base = vo / 3;
      for (let k = 0; k < idx.length; k++) indices[io + k] = idx[k] + base;

      const meshColor = m.color ?? null;
      const faces = (m.brep_faces ?? []).filter((f) => f.color).sort((a, b) => a.first - b.first);
      let cursor = 0;
      for (const f of faces) {
        const start = f.first * 3;
        const end = (f.last + 1) * 3;
        if (start > cursor) groups.push({ start: io + cursor, count: start - cursor, color: meshColor });
        groups.push({ start: io + start, count: end - start, color: f.color });
        cursor = end;
      }
      if (cursor < idx.length) groups.push({ start: io + cursor, count: idx.length - cursor, color: meshColor });
      vo += pos.length;
      io += idx.length;
    }
    self.postMessage({ id, ok: true, mesh: { positions, indices, groups: compactGroups(groups) } }, [
      positions.buffer,
      indices.buffer,
    ]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
