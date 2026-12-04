// SUBASSEMBLY / STACK / FINAL ASSEMBLY (P0): drag parts or groups from the tray to translucent target
// ghosts. Near-correct drops auto-fit to the authoritative transform; wrong/far drops gently return.
import * as THREE from 'three';
import { Stage3D, type SnapTarget } from './stage3d.ts';
import type { Bot } from './base.ts';
import type { App } from '../app.ts';
import type { AssembleItem, StepDef } from '../core/types.ts';
import { el } from '../ui/ui.ts';
import { makeGhost } from '../three/partObject.ts';
import { transformMatrix } from '../three/orderRuntime.ts';
import { audio } from '../core/audio.ts';

type AssembleStep = Extract<StepDef, { type: 'assemble' }>;

export class AssembleStage extends Stage3D {
  private ghosts = new Map<string, THREE.Object3D>();
  private tray!: HTMLDivElement;
  private trayEls = new Map<string, HTMLDivElement>();
  private keyOf = new Map<string, string>();
  private thumbs = new Map<string, string>();
  private meter = this.app.ui.meter();
  private dragging = false;

  constructor(app: App, private step: AssembleStep) { super(app); }

  private placed(ref: string) { return this.rt.isPlaced(ref); }
  private available(it: AssembleItem) { return !this.placed(it.ref) && it.deps.every((d) => this.placed(d)); }

  private trayKey(ref: string): string {
    if (ref.startsWith('p:')) return 'p:' + this.rt.partDefs.get(ref.slice(2))!.shapeId;
    const gid = ref.slice(2);
    return 'g:' + this.order.parts.filter((p) => p.group === gid).map((p) => p.shapeId).sort().join('+');
  }

  enter(): void {
    const s = this.step;
    // anchors
    for (const a of s.anchors) {
      if (a.startsWith('g:')) this.rt.ensureAnchors(a.slice(2));
      if (!this.placed(a)) this.rt.placeRef(a);
    }
    for (const it of s.items) if (it.ref.startsWith('g:')) this.rt.ensureAnchors(it.ref.slice(2));
    // display
    let display: THREE.Object3D;
    if (s.containers.length === 1) {
      const c = s.containers[0];
      display = c === 'product' ? this.rt.product : this.rt.containers.get(c)!;
      if (c !== 'product') { display.position.set(0, 0, 0); display.quaternion.identity(); }
    } else {
      // stack style: lay several small groups flat in a row
      display = new THREE.Group();
      s.containers.forEach((cid, i) => {
        const c = this.rt.containers.get(cid)!;
        c.position.set((i - (s.containers.length - 1) / 2) * 0.05, 0, 0);
        c.quaternion.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
        display.add(c);
      });
    }
    // ghosts at authoritative targets
    for (const it of s.items) {
      const g = makeGhost(this.rt.refObject(it.ref));
      g.matrixAutoUpdate = true;
      const m = transformMatrix(this.rt.refTransform(it.ref));
      m.decompose(g.position, g.quaternion, g.scale);
      this.rt.refParent(it.ref).add(g);
      this.ghosts.set(it.ref, g);
      this.keyOf.set(it.ref, this.trayKey(it.ref));
      if (this.placed(it.ref)) g.visible = false;
    }
    if (s.containers[0] === 'product' && s.containers.length === 1) {
      // keep the product root in place; the group containers inside move with it
    }
    this.show(display, [], { el: s.style === 'stack' ? 0.95 : 0.5, fill: s.style === 'stack' ? 1.1 : 1.25 });
    // tray
    this.tray = el('div', { class: 'tray' });
    for (const it of s.items) {
      const key = this.keyOf.get(it.ref)!;
      if (this.trayEls.has(key)) continue;
      if (!this.thumbs.has(key)) this.thumbs.set(key, this.wb.thumbnail(this.rt.refObject(it.ref), 128));
      const label = it.ref.startsWith('g:') ? this.rt.group(it.ref.slice(2)).label.replace(/ \d+$/, '') : this.rt.partDefs.get(it.ref.slice(2))!.label.replace(/ \d.*$/, '');
      const item = el('div', { class: 'tray-item', 'data-key': key }, el('img', { src: this.thumbs.get(key) }), el('span', { class: 'qty' }, ''), el('span', { class: 'lbl' }, label));
      this.tray.append(item);
      this.trayEls.set(key, item);
      this.bindTray(item, key);
    }
    this.ui.tools.append(this.ui.row(el('span', { class: 'hint-label' }, s.style === 'stack' ? 'Stack' : 'Build'), this.meter.root), this.tray, this.orbitRow());
    this.route({ down: () => false });
    this.refresh();
  }

  private itemsFor(key: string) { return this.step.items.filter((it) => this.keyOf.get(it.ref) === key); }

  private target(it: AssembleItem): SnapTarget {
    return {
      id: it.ref,
      ghost: this.ghosts.get(it.ref)!,
      world: () => {
        const parent = this.rt.refParent(it.ref);
        parent.updateMatrixWorld(true);
        return parent.matrixWorld.clone().multiply(transformMatrix(this.rt.refTransform(it.ref)));
      },
    };
  }

  private bindTray(item: HTMLDivElement, key: string): void {
    let ctl: { move: (e: PointerEvent) => void; up: (e: PointerEvent) => void } | null = null;
    this.drag(item, {
      down: (e) => {
        if (this.dragging) return false;
        const avail = this.itemsFor(key).filter((it) => this.available(it));
        if (!avail.length) {
          const locked = this.itemsFor(key).some((it) => !this.placed(it.ref));
          if (locked) { this.ui.toast('Attach the parts it sits on first'); audio.play('error'); item.classList.add('shake'); setTimeout(() => item.classList.remove('shake'), 400); }
          return false;
        }
        this.dragging = true;
        item.classList.add('dragging');
        ctl = this.dragPreview(e, {
          make: () => this.rt.refObject(avail[0].ref).clone(true),
          candidates: () => this.itemsFor(key).filter((it) => this.available(it)).map((it) => this.target(it)),
          others: () => this.step.items.filter((it) => this.available(it) && this.keyOf.get(it.ref) !== key).map((it) => this.target(it)),
          onSnap: (t) => this.attach(t.id),
          onEnd: () => { this.dragging = false; item.classList.remove('dragging'); },
        });
      },
      move: (e) => ctl?.move(e),
      up: (e) => { ctl?.up(e); ctl = null; },
    });
  }

  private attach(ref: string): void {
    this.rt.placeRef(ref);
    const g = this.ghosts.get(ref)!;
    g.parent?.remove(g);
    this.refresh();
    this.app.save.save();
  }

  private refresh(): void {
    const items = this.step.items;
    for (const it of items) {
      const g = this.ghosts.get(it.ref);
      if (g) g.visible = this.available(it);
    }
    for (const [key, elx] of this.trayEls) {
      const left = this.itemsFor(key).filter((it) => !this.placed(it.ref));
      elx.querySelector('.qty')!.textContent = left.length > 1 ? String(left.length) : '';
      elx.classList.toggle('empty', left.length === 0);
      elx.classList.toggle('locked', left.length > 0 && !left.some((it) => this.available(it)));
    }
    const done = items.filter((it) => this.placed(it.ref)).length;
    this.meter.set(done / items.length);
    if (done === items.length) {
      this.ui.instruct(this.step.style === 'stack' ? 'Stacked!' : 'Fits perfectly!');
      audio.play('chime');
      this.timer(() => this.finish(), 600);
    } else {
      this.ui.instruct(this.step.style === 'stack' ? 'Drag each disc onto its glowing twin' : 'Drag parts onto the glowing outlines');
    }
  }

  async bot(b: Bot): Promise<void> {
    // one wrong drop first: a far-away drop must not attach anything
    const first = this.step.items.find((it) => this.available(it))!;
    const firstEl = this.trayEls.get(this.keyOf.get(first.ref)!)!;
    const r = this.ui.stage.getBoundingClientRect();
    await b.drag([b.center(firstEl), { x: r.left + 20, y: r.top + 30 }]);
    await b.wait(400);
    if (this.placed(first.ref)) throw new Error('bot: far drop attached a part');
    for (let guard = 0; guard < 40 && this.step.items.some((it) => !this.placed(it.ref)); guard++) {
      await b.wait(150);
      const it = this.step.items.find((x) => this.available(x));
      if (!it) break;
      const itemEl = this.trayEls.get(this.keyOf.get(it.ref)!)!;
      itemEl.scrollIntoView({ inline: 'center', block: 'nearest' });
      await b.wait(30);
      const c = this.clientOf(this.ghosts.get(it.ref)!);
      const lift = 34 * this.wb.uiScale;
      await b.drag([b.center(itemEl), { x: c.x, y: c.y + lift + 30 }, { x: c.x, y: c.y + lift }]);
      await b.wait(520);
    }
  }
}
