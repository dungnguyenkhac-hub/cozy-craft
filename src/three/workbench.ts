// Workbench: the single persistent WebGL scene (table, lights, orbit camera, tweens, picking, thumbnails).
import * as THREE from 'three';
import { tableTexture } from './textures.ts';

export const ease = {
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outBack: (t: number) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2),
};

interface Tween { start: number; dur: number; fn: (t: number) => void; resolve: () => void }

export class Workbench {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(35, 1, 0.01, 30);
  readonly stageRoot = new THREE.Group();
  readonly orbit = { target: new THREE.Vector3(0, 0.03, 0), az: 0.7, el: 0.55, dist: 0.45 };
  private orbitGoal: { target: THREE.Vector3; az: number; el: number; dist: number } | null = null;
  private tweens: Tween[] = [];
  private frameFns = new Set<(dt: number) => void>();
  private last = performance.now();
  private thumbRenderer: THREE.WebGLRenderer | null = null;
  private thumbScene = new THREE.Scene();
  visible = false;
  readonly raycaster = new THREE.Raycaster();
  readonly sun: THREE.DirectionalLight;

  constructor(readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.className = 'gl';
    host.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color('#EFE2CF');
    this.scene.fog = new THREE.Fog('#EFE2CF', 1.2, 3);

    const hemi = new THREE.HemisphereLight('#fff6e8', '#b8946a', 1.25);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight('#fff1dc', 2.1);
    this.sun.position.set(0.5, 1.1, 0.7);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = sc.bottom = -0.35;
    sc.right = sc.top = 0.35;
    sc.near = 0.1;
    sc.far = 3;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.radius = 4;
    this.scene.add(this.sun);
    const fill = new THREE.DirectionalLight('#dfe8ff', 0.5);
    fill.position.set(-0.6, 0.4, -0.3);
    this.scene.add(fill);

    const tt = tableTexture();
    tt.repeat.set(5, 5);
    const table = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshStandardMaterial({ map: tt, roughness: 0.85 }));
    table.rotation.x = -Math.PI / 2;
    table.receiveShadow = true;
    table.name = 'table';
    this.scene.add(table);
    this.scene.add(this.stageRoot);

    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      this.tick();
    };
    loop();
  }

  resize(): void {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.renderer.domElement.classList.toggle('hidden', !v);
  }

  onFrame(fn: (dt: number) => void): () => void {
    this.frameFns.add(fn);
    return () => this.frameFns.delete(fn);
  }

  private tick(): void {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    for (const tw of [...this.tweens]) {
      const t = Math.min(1, (now - tw.start) / tw.dur);
      tw.fn(t);
      if (t >= 1) {
        this.tweens.splice(this.tweens.indexOf(tw), 1);
        tw.resolve();
      }
    }
    for (const f of this.frameFns) f(dt);
    if (this.orbitGoal) {
      const k = 1 - Math.pow(0.0015, dt);
      const g = this.orbitGoal;
      this.orbit.target.lerp(g.target, k);
      this.orbit.az += (g.az - this.orbit.az) * k;
      this.orbit.el += (g.el - this.orbit.el) * k;
      this.orbit.dist += (g.dist - this.orbit.dist) * k;
      if (this.orbit.target.distanceTo(g.target) < 1e-5 && Math.abs(g.dist - this.orbit.dist) < 1e-5 && Math.abs(g.az - this.orbit.az) < 1e-4) this.orbitGoal = null;
    }
    this.applyOrbit();
    if (this.visible) this.renderer.render(this.scene, this.camera);
  }

  applyOrbit(): void {
    const { target, az, el, dist } = this.orbit;
    this.camera.position.set(target.x + Math.sin(az) * Math.cos(el) * dist, target.y + Math.sin(el) * dist, target.z + Math.cos(az) * Math.cos(el) * dist);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();
  }

  tween(ms: number, fn: (t: number) => void): Promise<void> {
    return new Promise((resolve) => this.tweens.push({ start: performance.now(), dur: Math.max(1, ms), fn, resolve }));
  }

  setOrbit(o: Partial<{ target: THREE.Vector3; az: number; el: number; dist: number }>, instant = false): void {
    const goal = {
      target: (o.target ?? this.orbitGoal?.target ?? this.orbit.target).clone(),
      az: o.az ?? this.orbitGoal?.az ?? this.orbit.az,
      el: o.el ?? this.orbitGoal?.el ?? this.orbit.el,
      dist: o.dist ?? this.orbitGoal?.dist ?? this.orbit.dist,
    };
    if (instant) {
      Object.assign(this.orbit, { ...goal, target: goal.target.clone() });
      this.orbitGoal = null;
      this.applyOrbit();
    } else this.orbitGoal = goal;
  }

  /** Frame an object (or box) so it fills the view; keeps current azimuth unless given. */
  frame(obj: THREE.Object3D | THREE.Box3, opts: { az?: number; el?: number; fill?: number; instant?: boolean; lift?: number } = {}): void {
    const box = obj instanceof THREE.Box3 ? obj : new THREE.Box3().setFromObject(obj);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * this.camera.aspect);
    const fov = Math.min(vFov, hFov);
    const dist = (sphere.radius / Math.sin(fov / 2)) * (opts.fill ?? 1.05);
    const target = sphere.center.clone();
    target.y += (opts.lift ?? 0) * sphere.radius;
    this.setOrbit({ target, dist, az: opts.az, el: opts.el }, opts.instant);
  }

  orbitBy(dx: number, dy: number): void {
    const g = this.orbitGoal ?? { ...this.orbit, target: this.orbit.target.clone() };
    g.az -= dx * 0.008;
    g.el = THREE.MathUtils.clamp(g.el + dy * 0.006, 0.08, 1.45);
    this.orbit.az = g.az;
    this.orbit.el = g.el;
    if (this.orbitGoal) { this.orbitGoal.az = g.az; this.orbitGoal.el = g.el; }
  }

  zoomBy(f: number): void {
    const d = THREE.MathUtils.clamp((this.orbitGoal?.dist ?? this.orbit.dist) * f, 0.08, 2);
    this.orbit.dist = d;
    if (this.orbitGoal) this.orbitGoal.dist = d;
  }

  /** Project a world point to CSS pixels relative to the canvas. */
  project(v: THREE.Vector3): { x: number; y: number; behind: boolean } {
    const p = v.clone().project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: ((p.x + 1) / 2) * r.width, y: ((1 - p.y) / 2) * r.height, behind: p.z > 1 };
  }

  toLocal(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  }

  setRay(clientX: number, clientY: number): THREE.Raycaster {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster;
  }

  pick(clientX: number, clientY: number, objects: THREE.Object3D[]): THREE.Intersection[] {
    return this.setRay(clientX, clientY).intersectObjects(objects, true).filter((h) => h.object.visible && !(h.object as any).userData?.ghost);
  }

  /** Point under the cursor on a plane facing the camera through `through`. */
  pointOnViewPlane(clientX: number, clientY: number, through: THREE.Vector3): THREE.Vector3 {
    const n = this.camera.getWorldDirection(new THREE.Vector3()).negate();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, through);
    const out = new THREE.Vector3();
    return this.setRay(clientX, clientY).ray.intersectPlane(plane, out) ?? through.clone();
  }

  /** Pixel scale factor relative to the 450px reference viewport. */
  get uiScale(): number {
    return Math.max(0.7, this.renderer.domElement.getBoundingClientRect().width / 450);
  }

  /** Offscreen thumbnail of an object (rendered on a separate small renderer). */
  thumbnail(obj: THREE.Object3D, size = 128, opts: { az?: number; el?: number; bg?: string | null } = {}): string {
    if (!this.thumbRenderer) {
      this.thumbRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      this.thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
      this.thumbRenderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.thumbScene.add(new THREE.HemisphereLight('#fff6e8', '#9a7b58', 1.6));
      const d = new THREE.DirectionalLight('#ffffff', 2);
      d.position.set(0.5, 1, 0.8);
      this.thumbScene.add(d);
    }
    const r = this.thumbRenderer;
    r.setPixelRatio(1);
    r.setSize(size, size, false);
    r.setClearColor(opts.bg ?? '#000000', opts.bg ? 1 : 0);
    const clone = obj.clone(true);
    clone.position.set(0, 0, 0);
    clone.updateMatrixWorld(true);
    this.thumbScene.add(clone);
    const box = new THREE.Box3().setFromObject(clone);
    const s = box.getBoundingSphere(new THREE.Sphere());
    const cam = new THREE.PerspectiveCamera(30, 1, 0.001, 10);
    const az = opts.az ?? 0.7, el = opts.el ?? 0.6;
    const dist = (s.radius / Math.sin(THREE.MathUtils.degToRad(15))) * 1.02;
    cam.position.set(s.center.x + Math.sin(az) * Math.cos(el) * dist, s.center.y + Math.sin(el) * dist, s.center.z + Math.cos(az) * Math.cos(el) * dist);
    cam.lookAt(s.center);
    r.render(this.thumbScene, cam);
    const url = r.domElement.toDataURL();
    this.thumbScene.remove(clone);
    return url;
  }

  clearStage(): void {
    for (const c of [...this.stageRoot.children]) this.stageRoot.remove(c);
  }
}
