/// <reference lib="webworker" />
// 在背景執行緒讀 Rhino 的 .3dm，輸出三角網格。
// 不用 three.js 內建的讀取器，因為它不會處理「圖塊裡還有圖塊」的位置，也會把隱藏的物件一起畫出來，
// 組合件的零件就會跑位或多出不該出現的東西。這裡自己照著圖塊的層級把每一層的位移乘起來。
import rhino3dm from 'rhino3dm/rhino3dm.module.js';
import wasmUrl from 'rhino3dm/rhino3dm.wasm?url';
import { compactGroups, type MeshGroup } from './meshdata';

/* eslint-disable @typescript-eslint/no-explicit-any */
let rhinoPromise: Promise<any> | null = null;

type Mat = number[]; // 4x4，列優先

function multiply(a: Mat, b: Mat): Mat {
  const out = new Array<number>(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      out[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + a[r * 4 + 3] * b[12 + c];
    }
  }
  return out;
}

interface Part {
  position: Float32Array;
  index: Uint32Array;
}

self.onmessage = async (e: MessageEvent<{ id: number; buffer: ArrayBuffer }>) => {
  const { id, buffer } = e.data;
  try {
    rhinoPromise ??= rhino3dm({ locateFile: () => wasmUrl });
    const rhino = await rhinoPromise;
    const doc = rhino.File3dm.fromByteArray(new Uint8Array(buffer));
    if (!doc) throw new Error('無法讀取這個 3dm 檔（檔案可能損壞，或太大超出瀏覽器記憶體）');
    const T = rhino.ObjectType;

    // 圖層是否可見（上層圖層關掉，底下的也看不到）
    const layers = doc.layers();
    const layerById = new Map<string, any>();
    for (let i = 0; i < layers.count; i++) {
      const l = layers.get(i);
      layerById.set(l.id, l);
    }
    const layerVisible = (index: number): boolean => {
      if (index < 0 || index >= layers.count) return true;
      let l = layers.get(index);
      for (let guard = 0; l && guard < 30; guard++) {
        if (!l.visible) return false;
        l = layerById.get(l.parentLayerId);
      }
      return true;
    };

    const objects = doc.objects();
    const idefs = doc.instanceDefinitions();
    const indexById = new Map<string, number>();
    for (let i = 0; i < objects.count; i++) indexById.set(objects.get(i).attributes().id, i);

    // 每個物件在自己座標系裡的網格，圖塊被引用多次時只算一次
    const partCache = new Map<number, { parts: Part[]; color: [number, number, number] | null }>();
    const partsOf = (i: number) => {
      const hit = partCache.get(i);
      if (hit) return hit;
      const obj = objects.get(i);
      const geom = obj.geometry();
      const attr = obj.attributes();
      const meshes: any[] = [];
      const owned: any[] = [];
      const type = geom.objectType;
      try {
        if (type === T.Mesh) {
          meshes.push(geom);
        } else if (type === T.Brep) {
          const faces = geom.faces();
          const merged = new rhino.Mesh();
          owned.push(merged);
          let any = false;
          for (let k = 0; k < faces.count; k++) {
            const face = faces.get(k);
            const m = face.getMesh(rhino.MeshType.Any);
            if (m) {
              merged.append(m);
              m.delete();
              any = true;
            }
            face.delete();
          }
          if (any) meshes.push(merged);
        } else if (type === T.Extrusion) {
          const m = geom.getMesh(rhino.MeshType.Any);
          if (m) {
            meshes.push(m);
            owned.push(m);
          }
        } else if (type === T.SubD) {
          geom.subdivide(3);
          const m = rhino.Mesh.createFromSubDControlNet(geom);
          if (m) {
            meshes.push(m);
            owned.push(m);
          }
        }
      } catch {
        /* 個別物件轉不出網格就跳過，不要讓整個檔案失敗 */
      }
      const parts: Part[] = [];
      for (const m of meshes) {
        const b = m.toThreejsBuffers(false);
        if (b?.position?.length && b?.index?.length) parts.push({ position: new Float32Array(b.position), index: new Uint32Array(b.index) });
      }
      for (const m of owned) m.delete();
      let color: [number, number, number] | null = null;
      try {
        const c = attr.drawColor(doc);
        if (c && c.r + c.g + c.b > 0) color = [c.r / 255, c.g / 255, c.b / 255];
      } catch {
        color = null;
      }
      const entry = { parts, color };
      partCache.set(i, entry);
      return entry;
    };

    const chunks: { position: Float32Array; index: Uint32Array; color: [number, number, number] | null }[] = [];
    let np = 0;
    let ni = 0;
    let skipped = 0;

    const emit = (i: number, m: Mat | null, depth: number) => {
      const obj = objects.get(i);
      const geom = obj.geometry();
      if (geom.objectType === T.InstanceReference) {
        if (depth > 24) return;
        const def = idefs.findId(geom.parentIdefId);
        if (!def) return;
        const xf: Mat = geom.xform.toFloatArray(true);
        const next = m ? multiply(m, xf) : xf;
        for (const childId of def.getObjectIds() as string[]) {
          const j = indexById.get(childId);
          if (j !== undefined) emit(j, next, depth + 1);
        }
        return;
      }
      const { parts, color } = partsOf(i);
      if (!parts.length) {
        skipped++;
        return;
      }
      for (const p of parts) {
        let position = p.position;
        if (m) {
          position = new Float32Array(p.position.length);
          for (let k = 0; k < position.length; k += 3) {
            const x = p.position[k];
            const y = p.position[k + 1];
            const z = p.position[k + 2];
            position[k] = m[0] * x + m[1] * y + m[2] * z + m[3];
            position[k + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
            position[k + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
          }
        }
        chunks.push({ position, index: p.index, color });
        np += position.length;
        ni += p.index.length;
      }
    };

    for (let i = 0; i < objects.count; i++) {
      const attr = objects.get(i).attributes();
      // 圖塊的定義本身不直接顯示，只有被引用時才顯示；隱藏的物件和關掉的圖層也不顯示
      if (attr.isInstanceDefinitionObject) continue;
      if (!attr.visible || attr.mode === rhino.ObjectMode.Hidden) continue;
      if (!layerVisible(attr.layerIndex)) continue;
      emit(i, null, 0);
    }
    doc.delete();

    if (!ni) {
      throw new Error(
        skipped
          ? '檔案裡的物件沒有附帶顯示用的網格。請在 Rhino 用「著色模式」開啟後重新存檔（存檔選項不要勾「僅儲存幾何圖形」）。'
          : '檔案裡沒有可顯示的物件（可能全部被隱藏，或所在的圖層被關閉）。',
      );
    }

    const positions = new Float32Array(np);
    const indices = new Uint32Array(ni);
    const groups: MeshGroup[] = [];
    let vo = 0;
    let io = 0;
    for (const c of chunks) {
      positions.set(c.position, vo);
      const base = vo / 3;
      for (let k = 0; k < c.index.length; k++) indices[io + k] = c.index[k] + base;
      groups.push({ start: io, count: c.index.length, color: c.color });
      vo += c.position.length;
      io += c.index.length;
    }
    self.postMessage({ id, ok: true, mesh: { positions, indices, groups: compactGroups(groups) } }, [positions.buffer, indices.buffer]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
