// 產生示範專案用的模型檔（public/demo）。執行：npm run demo
import { mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const OUT = 'public/demo';
mkdirSync(OUT, { recursive: true });
const exporter = new STLExporter();
const manifest = [];

function hole(shape, x, y, r) {
  const p = new THREE.Path();
  p.absarc(x, y, r, 0, Math.PI * 2, true);
  shape.holes.push(p);
}

function slot(shape, x1, x2, y, r) {
  const p = new THREE.Path();
  p.moveTo(x1, y - r);
  p.lineTo(x2, y - r);
  p.absarc(x2, y, r, -Math.PI / 2, Math.PI / 2, false);
  p.lineTo(x1, y + r);
  p.absarc(x1, y, r, Math.PI / 2, (Math.PI * 3) / 2, false);
  shape.holes.push(p);
}

function roundedRect(w, h, r) {
  const s = new THREE.Shape();
  s.moveTo(r, 0);
  s.lineTo(w - r, 0);
  s.absarc(w - r, r, r, -Math.PI / 2, 0, false);
  s.lineTo(w, h - r);
  s.absarc(w - r, h - r, r, 0, Math.PI / 2, false);
  s.lineTo(r, h);
  s.absarc(r, h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(0, r);
  s.absarc(r, r, r, Math.PI, (Math.PI * 3) / 2, false);
  return s;
}

const extrude = (shape, depth) =>
  new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 24 });

function box(w, d, h, x, y, z) {
  return new THREE.BoxGeometry(w, d, h).translate(x + w / 2, y + d / 2, z + h / 2).toNonIndexed();
}

function strip(g) {
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', g.getAttribute('position'));
  return out;
}

function save(name, parts, daysAgo, by) {
  const geom = mergeGeometries(parts.map(strip));
  geom.computeVertexNormals();
  const data = exporter.parse(new THREE.Mesh(geom), { binary: true });
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  writeFileSync(`${OUT}/${name}`, buf);
  add(name, buf.length, daysAgo, by);
}

function add(name, size, daysAgo, by) {
  // 固定的基準日期，讓示範資料每次產生都一樣
  const t = new Date(Date.UTC(2026, 10, 20, 6, 30) - daysAgo * 86400000);
  manifest.push({
    id: name,
    name,
    path: name.startsWith('bracket_redesign') ? '固定架/L型改版' : name.startsWith('bracket') ? '固定架' : name.startsWith('motor') ? '馬達座' : '',
    size,
    modifiedTime: t.toISOString(),
    version: `${size}-${daysAgo}`,
    modifiedBy: by,
  });
}

// ── 固定架：三次小修改 ───────────────────────────────
{
  const s = roundedRect(80, 50, 6);
  hole(s, 12, 12, 3);
  hole(s, 68, 38, 3);
  save('bracket_v1.stl', [extrude(s, 6)], 62, '阿凱');
}
{
  const s = roundedRect(80, 50, 6);
  for (const [x, y] of [[12, 12], [68, 12], [12, 38], [68, 38]]) hole(s, x, y, 3);
  save('bracket_v2.stl', [extrude(s, 6)], 48, '阿凱');
}
{
  const s = roundedRect(100, 50, 6);
  for (const [x, y] of [[12, 12], [88, 12], [12, 38], [88, 38]]) hole(s, x, y, 3.5);
  slot(s, 35, 65, 25, 5);
  save('bracket_v3.stl', [extrude(s, 6), box(60, 4, 10, 20, 2, 6)], 30, 'Amy');
  // 同名的原生檔：會和 STL 併成同一張卡片
  const native = Buffer.from('示範用的假 SolidWorks 檔，沒有實際內容。\n'.repeat(400));
  writeFileSync(`${OUT}/bracket_v3.sldprt`, native);
  add('bracket_v3.sldprt', native.length, 30, 'Amy');
}

// ── 固定架：整個改成 L 型 ─────────────────────────────
function lBracket(legA, legB, t, width, gusset) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(legA, 0);
  s.lineTo(legA, t);
  s.lineTo(t, t);
  s.lineTo(t, legB);
  s.lineTo(0, legB);
  s.closePath();
  const parts = [extrude(s, width).rotateX(Math.PI / 2).translate(0, width, 0)];
  if (gusset) {
    const g = new THREE.Shape();
    g.moveTo(t, t);
    g.lineTo(t + gusset, t);
    g.lineTo(t, t + gusset);
    g.closePath();
    parts.push(extrude(g, 5).rotateX(Math.PI / 2).translate(0, width / 2 + 2.5, 0));
  }
  return parts;
}
save('bracket_redesign_A.stl', lBracket(70, 45, 6, 50, 0), 21, 'Amy');
save('bracket_redesign_B.stl', lBracket(70, 60, 6, 50, 28), 9, '小陳');

// ── 馬達座：檔名沒有規則的例子 ─────────────────────────
function motorMount(bolts, boltR, bore) {
  const s = new THREE.Shape();
  s.absarc(0, 0, 32, 0, Math.PI * 2, false);
  hole(s, 0, 0, bore);
  for (let i = 0; i < bolts; i++) {
    const a = (i / bolts) * Math.PI * 2 + Math.PI / 4;
    hole(s, Math.cos(a) * 24, Math.sin(a) * 24, boltR);
  }
  return extrude(s, 8);
}
save('motor_mount_final.stl', [motorMount(4, 2.2, 11)], 40, '小陳');
save('motor_mount_final2.stl', [motorMount(6, 2.2, 14)], 16, '小陳');
{
  const native = Buffer.from('示範用的假 Fusion 檔，沒有實際內容。\n'.repeat(300));
  writeFileSync(`${OUT}/motor_mount_concept.f3d`, native);
  add('motor_mount_concept.f3d', native.length, 55, '小陳');
}

// 非 CAD 的檔案：資料夾裡通常也會有文件和照片
{
  const doc = Buffer.from('示範用的測試紀錄。\n'.repeat(60));
  writeFileSync(`${OUT}/bracket_測試紀錄.txt`, doc);
  add('bracket_測試紀錄.txt', doc.length, 28, 'Amy');
}

// 如果資料夾裡有額外放的 STEP 範例，也一起列進去
if (existsSync(`${OUT}/spacer.step`)) add('spacer.step', statSync(`${OUT}/spacer.step`).size, 5, 'Amy');

writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2));
console.log(`示範資料已產生：${manifest.length} 個檔案`);
