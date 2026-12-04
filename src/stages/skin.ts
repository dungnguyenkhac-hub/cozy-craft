// PAPER SKIN (P0): brush glue over the outlined area -> drag the paper onto its ghost -> scrape bubbles.
// DECAL (P0): peel a sticker from the tray and drop it on its ghost; it snaps and is applied.
import * as THREE from 'three';
import { Stage3D } from './stage3d.ts';
import type { Bot } from './base.ts';
import type { App } from '../app.ts';
import type { DecalDef, SkinDef, StepDef, Vec2 } from '../core/types.ts';
import { el } from '../ui/ui.ts';
import { audio } from '../core/audio.ts';
import { makeGhost, type PartObject } from '../three/partObject.ts';
import { drawPattern, iconDataUrl } from '../three/textures.ts';
import { pointInPolygon } from '../core/geom.ts';

type SkinStep = Extract<StepDef, { type: 'skin' }>;
type DecalStep = Extract<StepDef, { type: 'decal' }>;

function worldNormal(m: THREE.Object3D): THREE.Vector3 {
  return new THREE.Vector3(0, 0, 1).applyQuaternion(m.getWorldQuaternion(new THREE.Quaternion())).normalize();
}

abstract class StickerStage extends Stage3D {
  protected tray!: HTMLDivElement;
  protected meter = this.app.ui.meter();
  protected ghost: THREE.Object3D | null = null;
  protected target: THREE.Mesh | null = null;
  protected trayItem: HTMLDivElement | null = null;
  protected dragging = false;

  protected faceTarget(mesh: THREE.Mesh): void {
    this.holder?.updateMatrixWorld(true);
    const n = worldNormal(mesh);
    const c = mesh.getWorldPosition(new THREE.Vector3());
    this.faceTowards(c, n, 0.3);
  }

  protected offerTray(img: string, label: string, onSnap: () => void): void {
    this.tray.replaceChildren();
    const item = el('div', { class: 'tray-item' }, el('img', { src: img }), el('span', { class: 'lbl' }, label));
    this.tray.append(item);
    this.trayItem = item;
    let ctl: { move: (e: PointerEvent) => void; up: (e: PointerEvent) => void } | null = null;
    this.drag(item, {
      down: (e) => {
        if (this.dragging || !this.target || !this.ghost) return false;
        this.dragging = true;
        audio.play('tear');
        const mesh = this.target;
        const ghost = this.ghost;
        ctl = this.dragPreview(e, {
          make: () => { const c = mesh.clone(); c.visible = true; return c; },
          candidates: () => [{ id: 'target', ghost, world: () => { mesh.updateMatrixWorld(true); return mesh.matrixWorld.clone(); } }],
          others: () => [],
          onSnap: () => { ghost.parent?.remove(ghost); this.ghost = null; mesh.visible = true; item.remove(); onSnap(); },
          onEnd: () => { this.dragging = false; },
        });
      },
      move: (e) => ctl?.move(e),
      up: (e) => { ctl?.up(e); ctl = null; },
    });
  }

  protected ghostFor(mesh: THREE.Mesh): void {
    const g = makeGhost(mesh);
    g.visible = true;
    mesh.parent!.add(g);
    this.ghost = g;
  }

  protected async botPlace(b: Bot): Promise<void> {
    await b.wait(700);
    if (!this.ghost || !this.trayItem) return;
    const c = this.clientOf(this.ghost);
    const lift = 34 * this.wb.uiScale;
    await b.drag([b.center(this.trayItem), { x: c.x, y: c.y + lift + 30 }, { x: c.x, y: c.y + lift }]);
    await b.wait(500);
  }
}

export class SkinStage extends StickerStage {
  private idx = 0;
  private phase: 'glue' | 'place' | 'scrape' = 'glue';
  private obj!: PartObject;
  private glueSamples: Vec2[] = [];
  private glued: Uint8Array = new Uint8Array();
  private cursor!: (e: PointerEvent | null) => void;
  private lastUv: { u: number; v: number } | null = null;

  constructor(app: App, private step: SkinStep) { super(app); }
  private get skin(): SkinDef | undefined { return this.order.skins.find((s) => s.id === this.step.skinIds[this.idx]); }

  enter(): void {
    this.show(this.viewObject(this.step.view), [], { el: 0.35, fill: 1.15 });
    this.tray = el('div', { class: 'tray' });
    this.cursor = this.toolCursor('🧴');
    this.ui.tools.append(this.ui.row(el('span', { class: 'hint-label' }, 'Skin'), this.meter.root), this.tray, this.orbitRow());
    this.route({
      down: (e) => this.press(e, true),
      move: (e) => { this.press(e, false); },
      up: () => { this.cursor(null); this.lastUv = null; },
    });
    this.next();
  }

  private next(): void {
    const s = this.skin;
    if (!s) { audio.play('chime'); this.finish(); return; }
    if (this.rt.results.skins.includes(s.id)) { this.idx++; this.next(); return; }
    this.obj = this.rt.part(s.partId);
    this.target = this.obj.addSkin(s, true);
    this.target.visible = false;
    this.phase = 'glue';
    const [x, y, w, h] = s.rect;
    this.glueSamples = [];
    for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) this.glueSamples.push([x + ((i + 0.5) / 16) * w, y + ((j + 0.5) / 4) * h]);
    this.glued = new Uint8Array(this.glueSamples.length);
    // glue outline on the part canvas
    const g = this.obj.ctx;
    const [u0, v0] = this.obj.mmToUv(x, y + h);
    const [cx, cy] = this.obj.uvToCanvas(u0, v0);
    const cw = (w / this.obj.bb.w) * this.obj.canvas.width, ch = (h / this.obj.bb.h) * this.obj.canvas.height;
    g.save();
    g.setLineDash([6, 5]);
    g.strokeStyle = '#2f6fd0';
    g.lineWidth = 2.5;
    g.strokeRect(cx, cy, cw, ch);
    g.restore();
    this.obj.tex.needsUpdate = true;
    this.faceTarget(this.target);
    this.ui.instruct(`Brush glue inside the dashed area (${s.label})`);
    this.tray.replaceChildren(el('div', { class: 'hint-label' }, '🧴 Glue brush ready — paint the outlined strip'));
    this.meter.set(0);
  }

  private press(e: PointerEvent, down: boolean): boolean {
    const s = this.skin;
    if (!s || this.dragging) return false;
    if (this.phase === 'glue') {
      const hits = this.wb.pick(e.clientX, e.clientY, [...this.obj.meshes.values()]);
      const h = hits.find((x) => x.uv && (!x.face || x.face.materialIndex === 0));
      if (!h) { if (!down) this.lastUv = null; return false; }
      this.cursor(e);
      const uv = { u: h.uv!.x, v: h.uv!.y };
      const pts = [uv];
      if (this.lastUv) for (let k = 1; k < 8; k++) pts.push({ u: this.lastUv.u + ((uv.u - this.lastUv.u) * k) / 8, v: this.lastUv.v + ((uv.v - this.lastUv.v) * k) / 8 });
      this.lastUv = uv;
      const [x, y, w, hh] = s.rect;
      const rect: Vec2[] = [[x, y], [x + w, y], [x + w, y + hh], [x, y + hh]];
      const g = this.obj.ctx;
      const [cu, cv] = this.obj.mmToUv(x, y + hh);
      const [rx, ry] = this.obj.uvToCanvas(cu, cv);
      g.save();
      g.beginPath();
      g.rect(rx, ry, (w / this.obj.bb.w) * this.obj.canvas.width, (hh / this.obj.bb.h) * this.obj.canvas.height);
      g.clip();
      for (const p of pts) {
        const mx = this.obj.bb.minX + p.u * this.obj.bb.w, my = this.obj.bb.minY + p.v * this.obj.bb.h;
        if (!pointInPolygon([mx, my], rect.map(([a, b2]) => [a + (a === x ? -6 : 6), b2 + (b2 === y ? -6 : 6)] as Vec2))) continue;
        this.obj.paintDab(p.u, p.v, 6, '#ffffff', 0.35);
        this.glueSamples.forEach((q, i) => { if (Math.hypot(q[0] - mx, q[1] - my) < 6.5) this.glued[i] = 1; });
      }
      g.restore();
      audio.play('squeeze', 120);
      const cov = this.glued.reduce((a, b) => a + b, 0) / this.glued.length;
      this.meter.set(cov / 0.85);
      if (cov >= 0.85) {
        this.phase = 'place';
        this.cursor(null);
        audio.play('snap');
        this.ghostFor(this.target!);
        this.ui.instruct('Now drag the paper onto the glowing outline');
        const c = document.createElement('canvas');
        c.width = 128; c.height = 64;
        drawPattern(c.getContext('2d')!, 128, 64, s.color, s.pattern, s.patternColor);
        this.offerTray(c.toDataURL(), 'Paper', () => {
          this.phase = 'scrape';
          this.ui.instruct('Scrape across the paper to push out the bubbles');
          this.tray.replaceChildren(el('div', { class: 'hint-label' }, '🪪 Scraper — swipe over the bubbles'));
          this.meter.set(0);
        });
      }
      return true;
    }
    if (this.phase === 'scrape') {
      const mesh = this.target!;
      const hits = this.wb.pick(e.clientX, e.clientY, [mesh]);
      if (!hits.length || !hits[0].uv) return down ? false : true;
      this.cursor(e);
      const { u, v } = { u: hits[0].uv.x, v: hits[0].uv.y };
      const [, , w, h] = s.rect;
      const bubbles = mesh.userData.bubbles as { x: number; y: number; alive: boolean }[];
      let popped = 0;
      for (const bb of bubbles) {
        if (bb.alive && Math.hypot((bb.x - u) * w, (bb.y - (1 - v)) * h) < 8) { bb.alive = false; popped++; }
      }
      if (popped) { this.obj.redrawSkin(mesh); audio.play('scrape', 60); }
      const gone = bubbles.filter((b) => !b.alive).length / bubbles.length;
      this.meter.set(gone / 0.85);
      if (gone >= 0.85) {
        for (const b of bubbles) b.alive = false;
        this.obj.redrawSkin(mesh);
        this.rt.results.skins.push(s.id);
        audio.play('chime');
        audio.haptic(12);
        this.cursor(null);
        this.idx++;
        this.phase = 'glue';
        this.timer(() => this.next(), 500);
      }
      return true;
    }
    return false;
  }

  async bot(b: Bot): Promise<void> {
    for (let guard = 0; guard < 12 && this.active && this.skin; guard++) {
      await b.wait(800);
      const s = this.skin!;
      const r = this.wb.renderer.domElement.getBoundingClientRect();
      const toClient = (x: number, y: number, z: number) => {
        const sp = this.wb.project(this.target!.parent!.localToWorld(new THREE.Vector3(x / 1000, y / 1000, z)));
        return { x: sp.x + r.left, y: sp.y + r.top };
      };
      const [x, y, w, h] = s.rect;
      const z = s.face === 'front' ? this.obj.part.thickness / 1000 : 0;
      if (this.phase === 'glue') {
        for (const fy of [0.15, 0.5, 0.85]) await b.drag([toClient(x + 1, y + fy * h, z), toClient(x + w - 1, y + fy * h, z)], { step: 3 });
      } else if (this.phase === 'place') {
        await this.botPlace(b);
      } else if (this.phase === 'scrape') {
        for (const fy of [0.3, 0.5, 0.7]) await b.drag([toClient(x + 1, y + fy * h, z), toClient(x + w - 1, y + fy * h, z)], { step: 3 });
      }
    }
  }
}

export class DecalStage extends StickerStage {
  private idx = 0;
  constructor(app: App, private step: DecalStep) { super(app); }
  private get decal(): DecalDef | undefined { return this.order.decals.find((d) => d.id === this.step.decalIds[this.idx]); }

  enter(): void {
    this.show(this.viewObject(this.step.view), [], { el: 0.4, fill: 1.15 });
    this.tray = el('div', { class: 'tray' });
    this.ui.tools.append(this.ui.row(el('span', { class: 'hint-label' }, 'Stickers'), this.meter.root), this.tray, this.orbitRow());
    this.route({ down: () => false });
    this.next();
  }

  private next(): void {
    const d = this.decal;
    this.meter.set(this.idx / this.step.decalIds.length);
    if (!d) { audio.play('chime'); this.finish(); return; }
    if (this.rt.results.decals.includes(d.id)) { this.idx++; this.next(); return; }
    const obj = this.rt.part(d.partId);
    this.target = obj.addDecal(d);
    this.target.visible = false;
    this.ghostFor(this.target);
    this.faceTarget(this.target);
    this.ui.instruct(`Peel the ${d.label.toLowerCase()} and stick it on the outline`);
    this.offerTray(iconDataUrl(d.icon, d.color), d.label, () => {
      this.rt.results.decals.push(d.id);
      this.idx++;
      this.timer(() => this.next(), 450);
    });
  }

  async bot(b: Bot): Promise<void> {
    for (let guard = 0; guard < 8 && this.active && this.decal; guard++) await this.botPlace(b);
  }
}
