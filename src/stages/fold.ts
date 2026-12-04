// FOLD / BEND (P0 fold, P1 bend): swipe in the indicated direction; the highlighted panel rotates around
// its preset hinge (segmented mesh pivots). Auto-completes past ~70%. Bend = all segments at once.
import * as THREE from 'three';
import { Stage3D } from './stage3d.ts';
import type { Bot } from './base.ts';
import type { App } from '../app.ts';
import type { FoldPanel, StepDef } from '../core/types.ts';
import { el } from '../ui/ui.ts';
import { centroid } from '../core/geom.ts';
import { MM } from '../core/foldMath.ts';
import { audio } from '../core/audio.ts';
import { ease } from '../three/workbench.ts';
import type { PartObject } from '../three/partObject.ts';

type FoldStep = Extract<StepDef, { type: 'fold' }>;

export class FoldStage extends Stage3D {
  private partIdx = 0;
  private queue: FoldPanel[][] = [];
  private obj!: PartObject;
  private arrow!: HTMLDivElement;
  private dir = new THREE.Vector2(0, -1);
  private len = 100;
  private progress = 0;
  private animating = false;

  constructor(app: App, private step: FoldStep) { super(app); }

  enter(): void {
    this.arrow = el('div', { class: 'passthrough', style: { position: 'absolute', left: '50%', top: '50%', width: '0', height: '0', zIndex: '6' } });
    this.arrow.innerHTML = `<svg width="140" height="40" viewBox="0 0 140 40" style="position:absolute;left:-10px;top:-20px;overflow:visible" class="pulse"><path d="M0 20 H110" stroke="#2f6fd0" stroke-width="9" stroke-linecap="round"/><path d="M100 4 L132 20 L100 36Z" fill="#2f6fd0"/></svg>`;
    this.ui.overlay.append(this.arrow);
    this.ui.tools.append(this.orbitRow(), el('div', { class: 'hint-label' }, 'Swipe along the arrow to fold'));
    this.route({
      down: (e) => { (this as any)._last = { x: e.clientX, y: e.clientY }; return !this.animating && this.queue.length > 0; },
      move: (e) => this.onMove(e),
      up: () => this.onUp(),
    });
    this.startPart();
  }

  private startPart(): void {
    const id = this.step.partIds[this.partIdx];
    if (!id) { audio.play('chime'); this.finish(); return; }
    this.obj = this.rt.part(id);
    if (this.rt.results.folded.includes(id)) { this.obj.setAllFold(1); this.partIdx++; this.startPart(); return; }
    this.wb.clearStage();
    const fold = this.obj.part.fold!;
    this.queue = fold.mode === 'simultaneous' ? [fold.panels.filter((p) => p.parent)] : fold.panels.filter((p) => p.parent).map((p) => [p]);
    this.obj.setAllFold(0);
    this.show(this.viewObject(`p:${id}`), [], { el: 0.95, az: 0.25, fill: 1.25 });
    this.timer(() => this.nextPanel(), 60);
  }

  private panelWorld(p: FoldPanel, t: number): THREE.Vector3 {
    const prev = this.obj.foldT.get(p.id) ?? 0;
    this.obj.setFold(p.id, t);
    const mesh = this.obj.meshes.get(p.id)!;
    mesh.updateMatrixWorld(true);
    const c = centroid(p.polygon);
    const w = mesh.localToWorld(new THREE.Vector3(c[0] * MM, c[1] * MM, (this.obj.part.thickness * MM) / 2));
    this.obj.setFold(p.id, prev);
    return w;
  }

  private nextPanel(): void {
    const group = this.queue[0];
    if (!group) {
      this.obj.highlightPanel(null);
      if (!this.rt.results.folded.includes(this.obj.part.id)) this.rt.results.folded.push(this.obj.part.id);
      this.partIdx++;
      this.arrow.style.display = 'none';
      this.timer(() => this.startPart(), 450);
      return;
    }
    const label = this.obj.part.label;
    this.ui.instruct(group.length > 1 ? `Bend the ${label.toLowerCase()} — swipe along the arrow` : `Fold up the ${label.toLowerCase()} — swipe along the arrow`);
    // mark the moving panel(s)
    for (const m of this.obj.meshes.values()) (((m.material as THREE.Material[])[0]) as THREE.MeshStandardMaterial).emissive.set('#000');
    for (const p of group) {
      const mat = ((this.obj.meshes.get(p.id)!.material as THREE.Material[])[0]) as THREE.MeshStandardMaterial;
      mat.emissive.set('#3d7bd9');
      mat.emissiveIntensity = 0.35;
    }
    // gesture direction = screen motion of the (last) moving panel centroid
    const lead = group[group.length - 1];
    this.holder?.updateMatrixWorld(true);
    this.wb.applyOrbit();
    const a = this.wb.project(this.panelWorld(lead, 0));
    const b = this.wb.project(this.panelWorld(lead, 0.55));
    const v = new THREE.Vector2(b.x - a.x, b.y - a.y);
    if (v.length() < 4) v.set(0, -1);
    this.len = THREE.MathUtils.clamp(v.length() * 1.6, 90 * this.wb.uiScale, 220 * this.wb.uiScale);
    this.dir = v.normalize();
    this.arrow.style.display = 'block';
    this.arrow.style.left = `${a.x}px`;
    this.arrow.style.top = `${a.y}px`;
    this.arrow.style.transform = `rotate(${Math.atan2(this.dir.y, this.dir.x)}rad)`;
    this.progress = 0;
    this.dragAcc.set(0, 0);
  }

  private dragAcc = new THREE.Vector2();

  private onMove(e: PointerEvent): void {
    if (this.animating) return;
    const last = (this as any)._last as { x: number; y: number } | undefined;
    if (last) { this.dragAcc.x += e.clientX - last.x; this.dragAcc.y += e.clientY - last.y; }
    (this as any)._last = { x: e.clientX, y: e.clientY };
    this.progress = THREE.MathUtils.clamp(this.dragAcc.dot(this.dir) / this.len, 0, 1);
    for (const p of this.queue[0]) this.obj.setFold(p.id, this.progress);
    if (Math.random() < 0.15) audio.play('fold', 120);
  }

  private onUp(): void {
    (this as any)._last = undefined;
    if (this.animating || !this.queue[0]) return;
    const group = this.queue[0];
    const from = this.progress;
    const to = from >= 0.7 ? 1 : 0;
    this.animating = true;
    void this.wb.tween(to ? 260 : 200, (t) => {
      const v = from + (to - from) * ease.outCubic(t);
      for (const p of group) this.obj.setFold(p.id, v);
    }).then(() => {
      this.animating = false;
      this.dragAcc.set(0, 0);
      this.progress = to;
      if (to === 1) {
        audio.play('fold');
        audio.haptic(10);
        this.queue.shift();
        this.nextPanel();
      }
    });
  }

  async bot(b: Bot): Promise<void> {
    for (let guard = 0; guard < 30 && this.active; guard++) {
      await b.wait(500);
      if (!this.active || !this.queue.length || this.animating) continue;
      const r = this.ui.stage.getBoundingClientRect();
      const s = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      const L = this.len * 1.05;
      await b.drag([s, { x: s.x + this.dir.x * L * 0.5, y: s.y + this.dir.y * L * 0.5 }, { x: s.x + this.dir.x * L, y: s.y + this.dir.y * L }]);
    }
  }
}
