// GLUE (P0): drag the glue bottle along highlighted seams; a white bead grows on covered samples.
// Wrong paths never reduce progress. Each seam completes at 85% and auto-finishes.
import * as THREE from 'three';
import { Stage3D } from './stage3d.ts';
import type { Bot } from './base.ts';
import type { App } from '../app.ts';
import type { StepDef } from '../core/types.ts';
import { el } from '../ui/ui.ts';
import { audio } from '../core/audio.ts';
import { pxTol } from './unbox.ts';

type GlueStep = Extract<StepDef, { type: 'glue' }>;
interface Seam { id: string; pts: THREE.Vector3[]; covered: Uint8Array; done: boolean; line: THREE.Line; beads: THREE.InstancedMesh }

const beadGeo = new THREE.SphereGeometry(0.0014, 8, 6);
const beadMat = new THREE.MeshStandardMaterial({ color: '#fbfbf6', roughness: 0.25, transparent: true, opacity: 0.9 });

export class GlueStage extends Stage3D {
  private seams: Seam[] = [];
  private meter = this.app.ui.meter();
  private cursor!: (e: PointerEvent | null) => void;

  constructor(app: App, private step: GlueStep) { super(app); }

  enter(): void {
    const obj = this.viewObject(this.step.view);
    const container = obj;
    const lines: THREE.Object3D[] = [];
    for (const p of this.step.paths) {
      const raw = p.points.map((q) => new THREE.Vector3(...q));
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < raw.length - 1; i++) {
        const n = Math.max(2, Math.round(raw[i].distanceTo(raw[i + 1]) / 0.0018));
        for (let k = 0; k < n; k++) pts.push(raw[i].clone().lerp(raw[i + 1], k / n));
      }
      pts.push(raw[raw.length - 1].clone());
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(raw), new THREE.LineDashedMaterial({ color: '#2f6fd0', dashSize: 0.003, gapSize: 0.002, depthTest: true }));
      line.computeLineDistances();
      const beads = new THREE.InstancedMesh(beadGeo, beadMat, pts.length);
      beads.count = 0;
      const key = `${this.step.id}/${p.id}`;
      const done = this.rt.results.glued.includes(key);
      const seam: Seam = { id: p.id, pts, covered: new Uint8Array(pts.length).fill(done ? 1 : 0), done, line, beads };
      this.seams.push(seam);
      lines.push(line, beads);
    }
    const holder = this.show(obj, [], { el: 0.4, fill: 1.2 });
    for (const l of lines) container.add(l);
    holder.updateMatrixWorld(true);
    for (const s of this.seams) this.updateBeads(s);
    this.cursor = this.toolCursor('🧴');
    this.ui.tools.append(this.ui.row(el('span', { class: 'hint-label' }, 'Glue'), this.meter.root), this.orbitRow());
    this.route({
      down: (e) => {
        const hit = this.near(e, true);
        if (hit) this.cursor(e);
        return hit;
      },
      move: (e) => { this.cursor(e); this.near(e, false); },
      up: () => this.cursor(null),
    });
    this.refresh(true);
  }

  private near(e: PointerEvent, test: boolean): boolean {
    const loc = this.wb.toLocal(e.clientX, e.clientY);
    const tol = pxTol(this.ui.stage.clientWidth);
    let any = false;
    for (const s of this.seams) {
      if (s.done) continue;
      let added = 0;
      s.pts.forEach((p, i) => {
        const w = s.line.parent!.localToWorld(p.clone());
        const sp = this.wb.project(w);
        if (Math.hypot(sp.x - loc.x, sp.y - loc.y) <= tol) {
          any = true;
          if (!test || true) { if (!s.covered[i]) { s.covered[i] = 1; added++; } }
        }
      });
      if (added) {
        audio.play('squeeze', 90);
        this.updateBeads(s);
        const cov = s.covered.reduce((a, b) => a + b, 0) / s.covered.length;
        if (cov >= 0.85) {
          s.covered.fill(1);
          s.done = true;
          this.updateBeads(s);
          this.rt.results.glued.push(`${this.step.id}/${s.id}`);
          audio.play('snap');
          audio.haptic(10);
          this.refresh(false);
        }
      }
    }
    this.meter.set(this.seams.reduce((a, s) => a + s.covered.reduce((x, y) => x + y, 0) / s.covered.length, 0) / this.seams.length);
    return any;
  }

  private updateBeads(s: Seam): void {
    const m = new THREE.Matrix4();
    let k = 0;
    s.pts.forEach((p, i) => {
      if (!s.covered[i]) return;
      const sc = 0.85 + ((i * 7919) % 10) / 30;
      m.makeScale(sc, sc, sc).setPosition(p);
      s.beads.setMatrixAt(k++, m);
    });
    s.beads.count = k;
    s.beads.instanceMatrix.needsUpdate = true;
    (s.line.material as THREE.LineDashedMaterial).color.set(s.done ? '#5aa469' : '#2f6fd0');
    s.line.visible = !s.done;
  }

  private refresh(first: boolean): void {
    const next = this.seams.find((s) => !s.done);
    const done = this.seams.filter((s) => s.done).length;
    if (!next) {
      this.ui.instruct('All seams glued!');
      audio.play('chime');
      this.timer(() => this.finish(), 450);
      return;
    }
    this.ui.instruct(`Run the glue along the blue seam (${done}/${this.seams.length})`);
    // turn the camera toward the next seam
    const parent = next.line.parent!;
    const mid = parent.localToWorld(next.pts[Math.floor(next.pts.length / 2)].clone());
    const center = new THREE.Box3().setFromObject(this.holder!).getCenter(new THREE.Vector3());
    const d = mid.clone().sub(center);
    const az = Math.atan2(d.x, d.z);
    if (!first || true) this.wb.setOrbit({ az, el: 0.42 });
  }

  async bot(b: Bot): Promise<void> {
    for (let guard = 0; guard < 20 && this.seams.some((s) => !s.done); guard++) {
      await b.wait(700); // camera settles
      const s = this.seams.find((x) => !x.done)!;
      const r = this.wb.renderer.domElement.getBoundingClientRect();
      const pts = s.pts.map((p) => { const sp = this.wb.project(s.line.parent!.localToWorld(p.clone())); return { x: sp.x + r.left, y: sp.y + r.top }; });
      await b.drag([...pts, ...pts.slice().reverse()], { step: 4 });
    }
  }
}
