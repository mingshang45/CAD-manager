import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { compactGroups, type MeshData, type MeshGroup } from './meshdata';

export const DEFAULT_COLOR = 0xb9c2cf;
export const EDGE_COLOR = 0x1f2937;
/** 超過這個三角形數就不畫輪廓線，避免卡頓 */
export const EDGE_TRI_LIMIT = 400_000;

export function buildGeometry(m: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  g.computeVertexNormals();
  g.computeBoundingBox();
  return g;
}

/** 依原始零件顏色建立可顯示的模型 */
export function buildMesh(m: MeshData, geometry = buildGeometry(m)): THREE.Mesh {
  const materials: THREE.MeshStandardMaterial[] = [];
  const byColor = new Map<string, number>();
  geometry.clearGroups();
  for (const grp of m.groups) {
    const key = grp.color ? grp.color.map((v) => v.toFixed(3)).join(',') : 'default';
    let idx = byColor.get(key);
    if (idx === undefined) {
      const color = new THREE.Color(DEFAULT_COLOR);
      if (grp.color) color.setRGB(grp.color[0], grp.color[1], grp.color[2], THREE.SRGBColorSpace);
      idx = materials.length;
      materials.push(solidMaterial(color));
      byColor.set(key, idx);
    }
    geometry.addGroup(grp.start, grp.count, idx);
  }
  if (!materials.length) {
    materials.push(solidMaterial(new THREE.Color(DEFAULT_COLOR)));
    geometry.addGroup(0, m.indices.length, 0);
  }
  return new THREE.Mesh(geometry, materials);
}

export function solidMaterial(color: THREE.ColorRepresentation, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.62,
    metalness: 0.08,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    ...extra,
  });
}

export function buildEdges(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation = EDGE_COLOR) {
  const lines = new THREE.LineSegments(
    new THREE.EdgesGeometry(geometry, 28),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55 }),
  );
  lines.userData.isEdges = true;
  return lines;
}

export const triCount = (m: MeshData) => m.indices.length / 3;

/** 把 three.js 載入器產生的物件樹壓平成統一的網格格式 */
export function flattenObject(obj: THREE.Object3D): MeshData {
  obj.updateMatrixWorld(true);
  const parts: { pos: Float32Array; idx: Uint32Array; color: [number, number, number] | null }[] = [];
  const v = new THREE.Vector3();
  const rgb = { r: 0, g: 0, b: 0 };
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
    // 只留位置重新整理頂點：曲面上相鄰的三角形共用頂點（光影平滑），
    // 夾角大的稜邊則拆開（保持銳利）。這樣之後只靠索引就能算出正確的法線。
    const bare = new THREE.BufferGeometry();
    bare.setAttribute('position', mesh.geometry.attributes.position);
    if (mesh.geometry.index) bare.setIndex(mesh.geometry.index);
    const welded = bare.index ? bare : mergeVertices(bare, 1e-5);
    const geom = mergeVertices(toCreasedNormals(welded, THREE.MathUtils.degToRad(32)), 1e-5);
    const src = geom.attributes.position;
    const pos = new Float32Array(src.count * 3);
    for (let i = 0; i < src.count; i++) {
      v.fromBufferAttribute(src, i).applyMatrix4(mesh.matrixWorld);
      pos[i * 3] = v.x;
      pos[i * 3 + 1] = v.y;
      pos[i * 3 + 2] = v.z;
    }
    const idx = Uint32Array.from(geom.index!.array);
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
    let color: [number, number, number] | null = null;
    if (mat?.color && mat.color.getHex() !== 0xffffff) {
      mat.color.getRGB(rgb, THREE.SRGBColorSpace);
      color = [rgb.r, rgb.g, rgb.b];
    }
    parts.push({ pos, idx, color });
  });
  let np = 0;
  let ni = 0;
  for (const p of parts) {
    np += p.pos.length;
    ni += p.idx.length;
  }
  if (!ni) throw new Error('檔案裡沒有可顯示的網格（Rhino 檔請確認存檔時有包含彩現網格）');
  const positions = new Float32Array(np);
  const indices = new Uint32Array(ni);
  const groups: MeshGroup[] = [];
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    positions.set(p.pos, vo);
    const base = vo / 3;
    for (let k = 0; k < p.idx.length; k++) indices[io + k] = p.idx[k] + base;
    groups.push({ start: io, count: p.idx.length, color: p.color });
    vo += p.pos.length;
    io += p.idx.length;
  }
  return { positions, indices, groups: compactGroups(groups) };
}

export function addLights(scene: THREE.Scene): THREE.DirectionalLight {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a94a6, 1.5));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  scene.add(key);
  scene.add(key.target);
  return key;
}

/** 讓主光源跟著相機走，模型轉到哪一面都看得清楚 */
export function aimLight(light: THREE.DirectionalLight, camera: THREE.Camera, target: THREE.Vector3) {
  const offset = new THREE.Vector3(0.4, 0.7, 0).applyQuaternion(camera.quaternion);
  const dist = camera.position.distanceTo(target) || 1;
  light.position.copy(camera.position).addScaledVector(offset, dist);
  light.target.position.copy(target);
  light.target.updateMatrixWorld();
}

export function fitCamera(
  camera: THREE.PerspectiveCamera,
  box: THREE.Box3,
  dir = new THREE.Vector3(1, 0.75, 1),
  margin = 1.02,
): THREE.Vector3 {
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1e-6);
  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
  const dist = (radius / Math.sin(Math.min(vFov, hFov) / 2)) * margin;
  camera.position.copy(center).addScaledVector(dir.clone().normalize(), dist);
  camera.near = dist / 200;
  camera.far = dist * 20;
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  return center;
}

export const upRotation = (zUp: boolean) => (zUp ? -Math.PI / 2 : 0);

let thumbRenderer: THREE.WebGLRenderer | null = null;

/** 把模型畫成一張等角視圖的 PNG，給白板卡片用 */
export async function renderThumb(m: MeshData, zUp: boolean): Promise<Blob> {
  const W = 480;
  const H = 360;
  if (!thumbRenderer) {
    thumbRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    thumbRenderer.setPixelRatio(1);
    thumbRenderer.setSize(W, H, false);
  }
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf1f4f8);
  const light = addLights(scene);
  const root = new THREE.Group();
  root.rotation.x = upRotation(zUp);
  const mesh = buildMesh(m);
  root.add(mesh);
  let edges: THREE.LineSegments | null = null;
  if (triCount(m) <= EDGE_TRI_LIMIT) {
    edges = buildEdges(mesh.geometry);
    root.add(edges);
  }
  scene.add(root);
  const camera = new THREE.PerspectiveCamera(32, W / H, 0.1, 1000);
  const center = fitCamera(camera, new THREE.Box3().setFromObject(root), undefined, 0.84);
  aimLight(light, camera, center);
  thumbRenderer.render(scene, camera);
  const blob = await new Promise<Blob>((resolve, reject) =>
    thumbRenderer!.domElement.toBlob((b) => (b ? resolve(b) : reject(new Error('無法產生預覽圖'))), 'image/png'),
  );
  mesh.geometry.dispose();
  (mesh.material as THREE.Material[]).forEach((mat) => mat.dispose());
  if (edges) {
    edges.geometry.dispose();
    (edges.material as THREE.Material).dispose();
  }
  return blob;
}
