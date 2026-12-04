// PAINT (P0 brush): pick a colour, drag across the highlighted parts. Paint is drawn into each part's
// canvas texture at the hit UV (only zone parts can receive paint: no bleed). Coverage = polygon sample
// grid per part; completes at 85% with the requested colour and auto-fills the rest.
import * as THREE from 'three';
import { Stage3D } from './stage3d.ts';
import type { Bot } from './base.ts';
import type { App } from '../app.ts';
import type { StepDef, Vec2, ZoneDef } from '../core/types.ts';
import { el } from '../ui/ui.ts';
import { bbox, pointInPolygon } from '../core/geom.ts';
import { audio } from '../core/audio.ts';
import type { PartObject } from '../three/partObject.ts';

type PaintStep = Extract<StepDef, { type: 'paint' }>;

interface Samples { obj: PartObject; pts: Vec2[]; color: (string | null)[] }

export const BRUSH_MM = 9;

/** Grid of sample points (mm) inside a part's contour, excluding opened holes. */
export function partSamples(obj: PartObject, spacing: number): Vec2[] {
  const b = bbox(obj.part.contour);
  const out: Vec2[] = [];
  const holes = obj.part.holes.filter((h) => obj.openHoles.has(h.id)).map((h) => h.contour);
  for (let x = b.minX + spacing / 2; x < b.maxX; x += spacing) {
    for (let y = b.minY + spacing / 2; y < b.maxY; y += spacing) {
      const p: Vec2 = [x, y];
      if (pointInPolygon(p, obj.part.contour) && !holes.some((h) => pointInPolygon(p, h))) out.push(p);
    }
  }
  return out;
}

export class PaintStage extends Stage3D {
  private zoneIdx = 0;
  private samples: Samples[] = [];
  private color: string | null = null;
  private meter = this.app.ui.meter();
  private palette!: HTMLDivElement;
  private lastHit: { obj: PartObject; u: number; v: number } | null = null;
  private warned = false;
  private cursor!: (e: PointerEvent | null) => void;

  constructor(app: App, private step: PaintStep) { super(app); }
  private get zone(): ZoneDef | undefined { return this.order.decorationZones.find((z) => z.id === this.step.zoneIds[this.zoneIdx]); }

  enter(): void {
    this.show(this.viewObject(this.step.view), [], { el: 0.5, fill: 1.2 });
    this.palette = el('div', { class: 'palette' });
    for (const c of this.order.palette) {
      const sw = el('button', { class: 'swatch', style: { background: c }, 'aria-label': `colour ${c}`, 'data-color': c });
      sw.addEventListener('click', () => { this.color = c; audio.play('tap'); [...this.palette.children].forEach((x) => x.classList.toggle('sel', x === sw)); });
      this.palette.append(sw);
    }
    this.cursor = this.toolCursor('🖌️');
    this.ui.tools.append(this.palette, this.ui.row(el('span', { class: 'hint-label' }, 'Paint'), this.meter.root), this.orbitRow());
    this.route({
      down: (e) => {
        const hit = this.hit(e);
        if (!hit) return false;
        if (!this.color) { this.ui.toast('Pick a colour from the palette first'); this.palette.classList.add('shake'); setTimeout(() => this.palette.classList.remove('shake'), 400); return true; }
        this.lastHit = null;
        this.paintAt(hit);
        this.cursor(e);
        return true;
      },
      move: (e) => {
        if (!this.color) return;
        this.cursor(e);
        const hit = this.hit(e);
        if (hit) this.paintAt(hit);
        else this.lastHit = null;
      },
      up: () => { this.lastHit = null; this.cursor(null); },
    });
    this.startZone();
  }

  private startZone(): void {
    const z = this.zone;
    if (!z) { audio.play('chime'); this.finish(); return; }
    if (this.rt.results.painted.includes(z.id)) { this.zoneIdx++; this.startZone(); return; }
    this.samples = z.partIds.map((pid) => {
      const obj = this.rt.part(pid);
      const b = bbox(obj.part.contour);
      const spacing = Math.max(3, Math.sqrt((b.w * b.h) / 140));
      const pts = partSamples(obj, spacing);
      return { obj, pts, color: pts.map(() => null) };
    });
    for (const s of this.samples) s.obj.setTint('#3d7bd9', 0.12);
    this.ui.instruct(`Paint the ${z.label.toLowerCase()} — see the booklet colour`);
    this.updateMeter();
  }

  private hit(e: PointerEvent): { obj: PartObject; u: number; v: number } | null {
    const meshes = this.samples.flatMap((s) => [...s.obj.meshes.values()]);
    const hits = this.wb.pick(e.clientX, e.clientY, meshes);
    for (const h of hits) {
      if (!h.uv || (h.face && h.face.materialIndex !== 0)) continue;
      const obj = this.samples.find((s) => s.obj.meshes.get((h.object as THREE.Mesh).userData.panelId ?? 'main') === h.object)?.obj;
      if (obj) return { obj, u: h.uv.x, v: h.uv.y };
    }
    return null;
  }

  private paintAt(h: { obj: PartObject; u: number; v: number }): void {
    const color = this.color!;
    const dabs: { u: number; v: number }[] = [h];
    if (this.lastHit && this.lastHit.obj === h.obj) {
      const du = (h.u - this.lastHit.u) * h.obj.bb.w, dv = (h.v - this.lastHit.v) * h.obj.bb.h;
      const n = Math.min(20, Math.floor(Math.hypot(du, dv) / (BRUSH_MM * 0.5)));
      for (let k = 1; k < n; k++) dabs.push({ u: this.lastHit.u + ((h.u - this.lastHit.u) * k) / n, v: this.lastHit.v + ((h.v - this.lastHit.v) * k) / n });
    }
    this.lastHit = h;
    const s = this.samples.find((x) => x.obj === h.obj)!;
    for (const d of dabs) {
      h.obj.paintDab(d.u, d.v, BRUSH_MM, color, 0.92);
      const x = h.obj.bb.minX + d.u * h.obj.bb.w, y = h.obj.bb.minY + d.v * h.obj.bb.h;
      s.pts.forEach((p, i) => { if (Math.hypot(p[0] - x, p[1] - y) <= BRUSH_MM) s.color[i] = color; });
    }
    audio.play('brush', 110);
    const z = this.zone!;
    if (color.toLowerCase() !== z.color.toLowerCase() && !this.warned) {
      this.warned = true;
      this.ui.toast('Hmm, the order asks for a different colour — you can paint over it');
      const want = this.palette.querySelector(`[data-color="${z.color}"]`);
      want?.classList.add('pulse');
    }
    this.updateMeter();
  }

  private coverage(): number {
    const z = this.zone!;
    let ok = 0, tot = 0;
    for (const s of this.samples) { tot += s.pts.length; ok += s.color.filter((c) => c?.toLowerCase() === z.color.toLowerCase()).length; }
    return tot ? ok / tot : 1;
  }

  private updateMeter(): void {
    const c = this.coverage();
    this.meter.set(c / 0.85);
    if (c >= 0.85) this.completeZone();
  }

  private completeZone(): void {
    const z = this.zone!;
    for (const s of this.samples) { s.obj.paintFill(z.color); s.obj.setTint(null); }
    this.rt.results.painted.push(z.id);
    audio.play('chime');
    audio.haptic(12);
    this.ui.toast(`${z.label} painted!`);
    this.palette.querySelectorAll('.pulse').forEach((n) => n.classList.remove('pulse'));
    this.samples = [];
    this.zoneIdx++;
    this.timer(() => this.startZone(), 300);
  }

  async bot(b: Bot): Promise<void> {
    const z = this.zone!;
    await b.click(this.palette.querySelector(`[data-color="${z.color}"]`));
    for (let pass = 0; pass < 10 && this.active && this.zone === z && this.samples.length; pass++) {
      this.wb.setOrbit({ az: (pass * Math.PI) / 2 + 0.5, el: pass % 3 === 2 ? 1.1 : 0.45 });
      await b.wait(700);
      const r = this.wb.renderer.domElement.getBoundingClientRect();
      // scribble over the screen-space footprint of every unpainted sample
      const z2 = this.zone;
      if (z2 !== z) break;
      for (const s of this.samples) {
        const pts: { x: number; y: number }[] = [];
        s.pts.forEach((p, i) => {
          if (s.color[i] === z.color) return;
          const panel = s.obj.part.fold ? s.obj.part.fold.panels.find((pn) => pointInPolygon(p, pn.polygon))?.id ?? 'main' : 'main';
          const mesh = s.obj.meshes.get(panel)!;
          const w = mesh.localToWorld(new THREE.Vector3(p[0] / 1000, p[1] / 1000, s.obj.part.thickness / 2000));
          const sp = this.wb.project(w);
          pts.push({ x: sp.x + r.left, y: sp.y + r.top });
        });
        for (let i = 0; i < pts.length; i += 12) {
          const chunk = pts.slice(i, i + 12);
          if (chunk.length) await b.drag(chunk, { step: 6 });
          if (!this.samples.length) break;
        }
        if (!this.samples.length) break;
      }
    }
  }
}
