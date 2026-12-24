// 產生一個含「圖塊裡還有圖塊」、隱藏圖層、隱藏物件的 3dm，用來驗證 Rhino 檔的讀取
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const rhino = await createRequire(import.meta.url)('rhino3dm')();

function box(w, d, h, x = 0, y = 0, z = 0) {
  const m = new rhino.Mesh();
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) m.vertices().add(x + (sx * w) / 2, y + (sy * d) / 2, z + (sz * h) / 2);
  // 頂點編號 = (x 位元 4) + (y 位元 2) + (z 位元 1)
  for (const f of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]) m.faces().addQuadFace(...f);
  return m;
}

const doc = new rhino.File3dm();
// 先建一個看得見的預設圖層（索引 0），物件預設都在這一層
const base = new rhino.Layer();
base.name = 'Default';
doc.layers().add(base);
const attrs = () => new rhino.ObjectAttributes();

// 圖塊 bolt：原點上的小方塊
const boltIdx = doc.instanceDefinitions().add('bolt', '', '', '', [0, 0, 0], [box(10, 10, 10)], [attrs()]);
const boltId = doc.instanceDefinitions().get(boltIdx).id;
// 圖塊 arm：一根長條，加上一個往 +X 移 100 的 bolt
const boltRef = new rhino.InstanceReference(boltId, rhino.Transform.translationXYZ(100, 0, 0));
const armIdx = doc.instanceDefinitions().add('arm', '', '', '', [0, 0, 0], [box(100, 10, 10), boltRef], [attrs(), attrs()]);
const armId = doc.instanceDefinitions().get(armIdx).id;

// 最上層：原點的方塊、往 +Y 移 200 的 arm
doc.objects().addMesh(box(20, 20, 20), attrs());
doc.objects().addInstanceObject(new rhino.InstanceReference(armId, rhino.Transform.translationXYZ(0, 200, 0)), attrs());

// 不該出現的東西：關掉的圖層上的方塊、被隱藏的方塊
const layer = new rhino.Layer();
layer.name = 'hidden-layer';
layer.visible = false;
const hiddenLayer = doc.layers().add(layer);
const a1 = attrs();
a1.layerIndex = hiddenLayer;
doc.objects().addMesh(box(10, 10, 10, 1000, 1000, 1000), a1);
const a2 = attrs();
a2.visible = false;
doc.objects().addMesh(box(10, 10, 10, -1000, -1000, -1000), a2);

writeFileSync('test-files/nested-blocks.3dm', Buffer.from(doc.toByteArray()));
console.log('objects:', doc.objects().count, 'definitions:', doc.instanceDefinitions().count);
