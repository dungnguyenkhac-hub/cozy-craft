// Shared 3D stage plumbing: presenting a view on the bench, orbit (drag empty space / buttons),
// pointer routing, and the drag-preview -> snap-to-ghost interaction used by assembly, skins and decals.
import * as THREE from 'three';
import { Stage, type Bot } from './base.ts';
import { el } from '../ui/ui.ts';
import { audio } from '../core/audio.ts';
import { ease } from '../three/workbench.ts';

export interface SnapTarget {
  id: string;
  ghost: THREE.Object3D;
  /** world matrix of the final transform */
  world: () => THREE.Matrix4;
}

export abstract class Stage3D extends Stage {
  protected holder: THREE.Group | null = null;
  private orbiting = false;

  /** Resolve a view string to the object to show on the bench. */
  protected viewObject(view: string): THREE.Object3D {
    if (view === 'product') return this.rt.product;
    if (view.startsWith('g:')) {
      const gid = view.slice(2);
      this.rt.ensureAnchors(gid);
      const c = this.rt.containers.get(gid)!;
      if (c.parent === this.rt.product) return this.rt.product;
      c.position.set(0, 0, 0);
      c.quaternion.identity();
      return c;
    }
    const part = this.rt.part(view.slice(2));
    const flat = new THREE.Group();
    flat.rotation.x = -Math.PI / 2;
    part.root.position.set(0, 0, 0);
    part.root.quaternion.identity();
    flat.add(part.root);
    return flat;
  }

  protected show(obj: THREE.Object3D, extra: THREE.Object3D[] = [], frame: { az?: number; el?: number; fill?: number } = {}): THREE.Group {
    this.holder = this.app.present(obj, extra);
    this.wb.setVisible(true);
    this.wb.frame(this.holder, { az: frame.az ?? 0.75, el: frame.el ?? 0.6, fill: frame.fill ?? 1.15, instant: false });
    return this.holder;
  }

  /** Sets up pointer routing: handler returns true if it consumed the press; otherwise drag orbits. */
  protected route(h: { down?: (e: PointerEvent) => boolean; move?: (e: PointerEvent) => void; up?: (e: PointerEvent) => void }): void {
    let consumed = false;
    this.drag(this.ui.stage, {
      down: (e) => {
        if ((e.target as Element).closest('.tools, button')) return false;
        consumed = h.down?.(e) ?? false;
        this.orbiting = !consumed;
      },
      move: (e, dx, dy) => {
        if (consumed) h.move?.(e);
        else if (this.orbiting) this.wb.orbitBy(dx, dy);
      },
      up: (e) => {
        if (consumed) h.up?.(e);
        consumed = false;
        this.orbiting = false;
      },
    });
  }

  protected orbitRow(...extra: HTMLElement[]): HTMLDivElement {
    return this.ui.row(
      this.ui.btn('⟲', () => this.wb.setOrbit({ az: this.wb.orbit.az + Math.PI / 4 }), 'small', 'rotate view left'),
      ...extra,
      this.ui.btn('⟳', () => this.wb.setOrbit({ az: this.wb.orbit.az - Math.PI / 4 }), 'small', 'rotate view right'),
    );
  }

  /** Turn the camera to look at a world point from the side its normal faces. */
  protected faceTowards(point: THREE.Vector3, normal: THREE.Vector3, el = 0.35): void {
    const az = Math.atan2(normal.x, normal.z);
    this.wb.setOrbit({ az, el: Math.abs(normal.y) > 0.7 ? 1.1 : el });
    void point;
  }

  protected screenOf(obj: THREE.Object3D): { x: number; y: number; r: number } {
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    const c = box.getCenter(new THREE.Vector3());
    const p = this.wb.project(c);
    const s = box.getBoundingSphere(new THREE.Sphere());
    const edge = this.wb.project(c.clone().add(this.wb.camera.up.clone().multiplyScalar(s.radius)));
    return { x: p.x, y: p.y, r: Math.hypot(edge.x - p.x, edge.y - p.y) };
  }

  protected clientOf(obj: THREE.Object3D): { x: number; y: number } {
    const s = this.screenOf(obj);
    const r = this.wb.renderer.domElement.getBoundingClientRect();
    return { x: s.x + r.left, y: s.y + r.top };
  }

  /**
   * Drag a preview from the tray. Preview follows the pointer at the depth of the first target; on drop
   * it snaps to the nearest candidate ghost within ~60px (responsive) or returns gently.
   */
  protected dragPreview(start: PointerEvent, opts: {
    make: () => THREE.Object3D;
    candidates: () => SnapTarget[];
    others: () => SnapTarget[];
    onSnap: (t: SnapTarget) => void;
    onEnd?: () => void;
  }): { move: (e: PointerEvent) => void; up: (e: PointerEvent) => void } {
    const preview = opts.make();
    preview.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
    this.wb.scene.add(preview);
    const cands = opts.candidates();
    const ref = cands[0];
    const refM = ref.world();
    const q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3();
    refM.decompose(pos, q, sc);
    preview.quaternion.copy(q);
    preview.scale.copy(sc);
    preview.position.copy(pos);
    preview.updateMatrixWorld(true);
    const centerOff = new THREE.Box3().setFromObject(preview).getCenter(new THREE.Vector3()).sub(pos);
    const depthPoint = pos.clone().add(centerOff);
    const lift = 34 * this.wb.uiScale;
    const follow = (e: PointerEvent) => {
      const p = this.wb.pointOnViewPlane(e.clientX, e.clientY - lift, depthPoint);
      preview.position.copy(p.sub(centerOff));
      preview.rotation.setFromQuaternion(q);
      preview.rotateY(Math.sin(performance.now() / 300) * 0.04);
    };
    follow(start);
    audio.play('rustle', 150);
    const radius = 60 * this.wb.uiScale;
    const nearest = (list: SnapTarget[], x: number, y: number) => {
      let best: SnapTarget | null = null, bd = Infinity;
      for (const t of list) {
        const s = this.screenOf(t.ghost);
        const d = Math.hypot(s.x - x, s.y - y);
        const lim = Math.max(radius, Math.min(s.r * 0.6, radius * 2));
        if (d < lim && d < bd) { bd = d; best = t; }
      }
      return best;
    };
    return {
      move: follow,
      up: (e) => {
        const loc = this.wb.toLocal(e.clientX, e.clientY - lift);
        const hit = nearest(opts.candidates(), loc.x, loc.y);
        if (hit) {
          const m = hit.world();
          const tp = new THREE.Vector3(), tq = new THREE.Quaternion(), ts = new THREE.Vector3();
          m.decompose(tp, tq, ts);
          const p0 = preview.position.clone(), q0 = preview.quaternion.clone();
          void this.wb.tween(380, (t) => {
            const k = ease.outCubic(t);
            preview.position.lerpVectors(p0, tp, k);
            preview.quaternion.slerpQuaternions(q0, tq, k);
          }).then(() => {
            this.wb.scene.remove(preview); // hide preview only at swap: exact final object appears in the same frame
            opts.onSnap(hit);
            audio.play('snap');
            audio.haptic(12);
            this.puff(tp);
            opts.onEnd?.();
          });
          return;
        }
        const wrong = nearest(opts.others(), loc.x, loc.y);
        if (wrong) { this.ui.toast("That piece doesn't go there"); audio.play('error'); }
        const p0 = preview.position.clone();
        const back = this.wb.pointOnViewPlane(e.clientX, this.ui.tools.getBoundingClientRect().top + 20, depthPoint).sub(centerOff);
        void this.wb.tween(260, (t) => preview.position.lerpVectors(p0, back, ease.outCubic(t))).then(() => {
          this.wb.scene.remove(preview);
          opts.onEnd?.();
        });
      },
    };
  }

  /** Small fibre puff at a world point. */
  protected puff(at: THREE.Vector3): void {
    const n = 10;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(n * 3);
    const vel: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      pos.set([at.x, at.y, at.z], i * 3);
      vel.push(new THREE.Vector3((Math.random() - 0.5) * 0.06, Math.random() * 0.05, (Math.random() - 0.5) * 0.06));
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: '#f3e2c2', size: 0.003, transparent: true });
    const pts = new THREE.Points(geo, mat);
    this.wb.scene.add(pts);
    void this.wb.tween(450, (t) => {
      for (let i = 0; i < n; i++) {
        pos[i * 3] = at.x + vel[i].x * t * 0.5;
        pos[i * 3 + 1] = at.y + vel[i].y * t * 0.5;
        pos[i * 3 + 2] = at.z + vel[i].z * t * 0.5;
      }
      geo.attributes.position.needsUpdate = true;
      mat.opacity = 1 - t;
    }).then(() => { this.wb.scene.remove(pts); geo.dispose(); mat.dispose(); });
  }

  /** Floating tool cursor (glue bottle, brush, scraper). */
  protected toolCursor(icon: string): (e: PointerEvent | null) => void {
    const c = el('div', { class: 'cursor-tool' }, icon);
    this.ui.overlay.append(c);
    this.own(() => c.remove());
    return (e) => {
      if (!e) { c.style.display = 'none'; return; }
      const r = this.ui.stage.getBoundingClientRect();
      c.style.display = 'block';
      c.style.transform = `translate(${e.clientX - r.left - 6}px, ${e.clientY - r.top - 36}px)`;
    };
  }

  exit(): void {
    super.exit();
  }

  protected async botWaitIdle(b: Bot, ms = 450): Promise<void> {
    await b.wait(ms);
  }
}
