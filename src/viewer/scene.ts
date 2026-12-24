import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { addLights, aimLight, fitCamera, upRotation } from '../cad/three-utils';

export type ClipAxis = '' | 'x' | 'y' | 'z';

/**
 * 3D 檢視畫面。可以單一畫面，也可以左右並排；
 * 並排時兩邊共用同一台相機，所以轉動、縮放永遠同步。
 */
export class CadView {
  private renderer: THREE.WebGLRenderer;
  private camera = new THREE.PerspectiveCamera(32, 1, 0.1, 1000);
  private controls: OrbitControls;
  private scenes = [new THREE.Scene(), new THREE.Scene()];
  private roots = [new THREE.Group(), new THREE.Group()];
  private lights: THREE.DirectionalLight[];
  private split = false;
  private dirty = true;
  private raf = 0;
  private observer: ResizeObserver;
  private clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  private clipAxis: ClipAxis = '';
  private clipT = 0.5;
  private fitted = false;

  constructor(
    private canvas: HTMLCanvasElement,
    private host: HTMLElement,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.localClippingEnabled = true;
    this.lights = this.scenes.map((scene, i) => {
      scene.background = new THREE.Color(0xececec);
      scene.add(this.roots[i]);
      return addLights(scene);
    });
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener('change', () => (this.dirty = true));
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.controls.update();
      if (this.dirty) this.render();
    };
    loop();
  }

  private resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.updateAspect();
    this.dirty = true;
  }

  private updateAspect() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.camera.aspect = (this.split ? w / 2 : w) / h;
    this.camera.updateProjectionMatrix();
  }

  private render() {
    this.dirty = false;
    const size = this.renderer.getSize(new THREE.Vector2());
    const r = this.renderer;
    if (this.split) {
      const half = Math.floor(size.x / 2);
      r.setScissorTest(true);
      for (let i = 0; i < 2; i++) {
        const x = i === 0 ? 0 : size.x - half;
        r.setViewport(x, 0, half, size.y);
        r.setScissor(x, 0, half, size.y);
        aimLight(this.lights[i], this.camera, this.controls.target);
        r.render(this.scenes[i], this.camera);
      }
      r.setScissorTest(false);
    } else {
      r.setViewport(0, 0, size.x, size.y);
      aimLight(this.lights[0], this.camera, this.controls.target);
      r.render(this.scenes[0], this.camera);
    }
  }

  private static disposeTree(obj: THREE.Object3D) {
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      mats.forEach((mat) => mat.dispose());
    });
  }

  /** 換掉畫面內容。right 有值時變成左右並排 */
  setContent(left: THREE.Object3D[], right: THREE.Object3D[] | null) {
    this.roots.forEach((root) => {
      [...root.children].forEach((c) => {
        root.remove(c);
        CadView.disposeTree(c);
      });
    });
    left.forEach((o) => this.roots[0].add(o));
    right?.forEach((o) => this.roots[1].add(o));
    const split = !!right;
    if (split !== this.split) {
      this.split = split;
      this.updateAspect();
    }
    this.applyClip();
    if (!this.fitted && left.length) {
      this.fit();
      this.fitted = true;
    }
    this.dirty = true;
  }

  private bounds(): THREE.Box3 {
    const box = new THREE.Box3();
    this.roots.forEach((r) => {
      r.updateMatrixWorld(true);
      if (r.children.length) box.expandByObject(r);
    });
    return box;
  }

  fit() {
    const box = this.bounds();
    if (box.isEmpty()) return;
    const center = fitCamera(this.camera, box);
    this.controls.target.copy(center);
    this.controls.update();
    this.dirty = true;
  }

  setZUp(zUp: boolean) {
    this.roots.forEach((r) => (r.rotation.x = upRotation(zUp)));
    this.applyClip();
    this.dirty = true;
  }

  setClip(axis: ClipAxis, t: number) {
    this.clipAxis = axis;
    this.clipT = t;
    this.applyClip();
    this.dirty = true;
  }

  private applyClip() {
    const on = this.clipAxis !== '';
    if (on) {
      // 剖面軸以模型自己的座標為準，所以要跟著 Z 軸朝上的旋轉一起轉
      const n = new THREE.Vector3(this.clipAxis === 'x' ? 1 : 0, this.clipAxis === 'y' ? 1 : 0, this.clipAxis === 'z' ? 1 : 0);
      n.applyEuler(this.roots[0].rotation);
      const box = this.bounds();
      if (!box.isEmpty()) {
        // 把外框 8 個角點投影到剖面軸上，取得可滑動的範圍
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < 8; i++) {
          const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
          const d = p.dot(n);
          min = Math.min(min, d);
          max = Math.max(max, d);
        }
        const pos = min + this.clipT * (max - min);
        this.clipPlane.normal.copy(n).negate();
        this.clipPlane.constant = pos;
      }
    }
    const planes = on ? [this.clipPlane] : null;
    this.roots.forEach((root) =>
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        mats.forEach((mat) => {
          const had = !!mat.clippingPlanes?.length;
          mat.clippingPlanes = planes;
          if (had !== on) mat.needsUpdate = true;
        });
      }),
    );
  }

  requestRender() {
    this.dirty = true;
  }

  snapshot(): Promise<Blob> {
    this.render();
    return new Promise((resolve, reject) =>
      this.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('截圖失敗'))), 'image/png'),
    );
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    this.controls.dispose();
    this.roots.forEach((r) => CadView.disposeTree(r));
    this.renderer.dispose();
  }
}
