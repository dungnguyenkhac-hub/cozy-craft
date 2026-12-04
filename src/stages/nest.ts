// NESTING (P0): drag part silhouettes from the tray onto the sheet, rotate in 90° steps, real polygon
// overlap / out-of-bounds checks (sheet-local units), undo/reset, hint after inactivity, auto-arrange.
import { Stage, type Bot } from './base.ts';
import type { App } from '../app.ts';
import type { PartDef, StepDef, Vec2 } from '../core/types.ts';
import { Board } from '../ui/board.ts';
import { el, svg } from '../ui/ui.ts';
import { bbox, insideRect, nestShape, polygonPath, polygonsOverlap, posePolygon } from '../core/geom.ts';
import { audio } from '../core/audio.ts';

type NestStep = Extract<StepDef, { type: 'nest' }>;
interface Pose { sheetId: string; x: number; y: number; rotationDeg: number }

export function shapeThumb(p: PartDef, fill = '#C9A36B'): string {
  const s = nestShape(p.contour).outline;
  const b = bbox(s);
  const pad = Math.max(b.w, b.h) * 0.06;
  return `<svg viewBox="${-pad} ${-pad} ${b.w + pad * 2} ${b.h + pad * 2}"><path d="${polygonPath(s)}" fill="${fill}" stroke="#6b4b2d" stroke-width="${Math.max(b.w, b.h) / 40}"/></svg>`;
}

export class NestStage extends Stage {
  private board!: Board;
  private sheetG!: SVGGElement;
  private piecesG!: SVGGElement;
  private hintG!: SVGGElement;
  private sheetId: string;
  private poses = new Map<string, Pose>();
  private undo: string[] = [];
  private selected: string | null = null;
  private invalidDrops = 0;
  private lastAction = performance.now();
  private trayItems = new Map<string, HTMLDivElement>();
  private cutBtn!: HTMLButtonElement;
  private parts: PartDef[];
  private shapes = new Map<string, Vec2[]>();

  constructor(app: App, private step: NestStep) {
    super(app);
    this.sheetId = step.sheetIds[0];
    this.parts = step.partIds.map((id) => this.app.rt!.partDefs.get(id)!);
    for (const p of this.parts) this.shapes.set(p.id, nestShape(p.contour).outline);
  }

  private get sheet() { return this.order.sheets.find((s) => s.id === this.sheetId)!; }

  enter(): void {
    this.ui.instruct('Fit every part onto the cardboard — no overlaps!');
    for (const p of this.parts) {
      const saved = this.rt.results.placements[p.id];
      if (saved && this.step.sheetIds.includes(saved.sheetId)) this.poses.set(p.id, { ...saved });
    }
    this.board = new Board(this.ui.overlay, { x: 0, y: 0, w: 100, h: 100 });
    this.sheetG = svg('g', {}, this.board.layer);

    // tools
    const tabs = this.step.sheetIds.length > 1 ? this.ui.row(...this.step.sheetIds.map((id) => this.ui.btn(this.order.sheets.find((s) => s.id === id)!.label, () => { this.sheetId = id; this.layoutSheet(); }, 'small'))) : null;
    const tray = el('div', { class: 'tray' });
    const byShape = new Map<string, PartDef[]>();
    for (const p of this.parts) byShape.set(p.shapeId, [...(byShape.get(p.shapeId) ?? []), p]);
    for (const [shapeId, list] of byShape) {
      const item = el('div', { class: 'tray-item', 'data-shape': shapeId }, el('div', { html: shapeThumb(list[0]) }), el('span', { class: 'qty' }, String(list.length)), el('span', { class: 'lbl' }, list[0].label.replace(/ \d.*$/, '')));
      tray.append(item);
      this.trayItems.set(shapeId, item);
      this.trayDrag(item, list);
    }
    this.cutBtn = this.ui.btn('✂ Cut', () => this.commit(), 'primary', 'cut');
    this.ui.tools.append(
      ...(tabs ? [tabs] : []),
      tray,
      this.ui.row(
        this.ui.btn('⟳', () => this.rotateSelected(), 'small', 'rotate'),
        this.ui.btn('↶', () => this.doUndo(), 'small', 'undo'),
        this.ui.btn('Reset', () => { this.pushUndo(); this.poses.clear(); this.render(); }, 'small', 'reset'),
        this.ui.btn('💡', () => this.showHint(), 'small', 'hint'),
        this.ui.btn('Auto ✨', () => this.autoArrange(), 'small', 'auto arrange'),
        this.cutBtn,
      ),
    );
    this.layoutSheet();
    this.listen(window, 'resize', () => this.layoutSheet());
    this.timer(() => { if (performance.now() - this.lastAction > 20000 && !this.allValid()) { this.showHint(); this.lastAction = performance.now(); } }, 2000, true);

    // dragging placed pieces
    let dragId: string | null = null;
    let grabOff: Vec2 = [0, 0];
    let moved = false;
    this.drag(this.board.root, {
      down: (e) => {
        const target = (e.target as Element).closest('[data-id]');
        if (!target) { this.select(null); return false; }
        dragId = target.getAttribute('data-id')!;
        const pose = this.poses.get(dragId)!;
        const p = this.board.toLocal(e.clientX, e.clientY, this.sheetG);
        grabOff = [p[0] - pose.x, p[1] - pose.y];
        moved = false;
        this.pushUndo();
        this.select(dragId);
        audio.play('rustle', 200);
      },
      move: (e) => {
        if (!dragId) return;
        const p = this.board.toLocal(e.clientX, e.clientY, this.sheetG);
        const pose = this.poses.get(dragId)!;
        pose.x = p[0] - grabOff[0];
        pose.y = p[1] - grabOff[1];
        moved = true;
        this.render();
      },
      up: (e) => {
        if (!dragId) return;
        if (!moved) this.undo.pop();
        this.drop(dragId, e);
        dragId = null;
      },
    });
    this.render();
  }

  private layoutSheet(): void {
    const s = this.sheet;
    const r = this.ui.stage.getBoundingClientRect();
    const portrait = r.height >= r.width;
    const rotate = portrait && s.width > s.height;
    const W = rotate ? s.height : s.width, H = rotate ? s.width : s.height;
    const m = Math.max(W, H) * 0.05;
    this.board.setViewBox({ x: -m, y: -m, w: W + m * 2, h: H + m * 2 });
    this.sheetG.setAttribute('transform', rotate ? `translate(${W} 0) rotate(90)` : '');
    this.sheetG.replaceChildren();
    svg('rect', { x: 2, y: 3, width: s.width, height: s.height, fill: '#0003', rx: 1 }, this.sheetG);
    svg('rect', { x: 0, y: 0, width: s.width, height: s.height, fill: 'url(#kraft)', stroke: '#9d7a4c', 'stroke-width': 1 }, this.sheetG);
    const grid = svg('g', { stroke: '#7a5a3622', 'stroke-width': 0.4 }, this.sheetG);
    for (let x = 10; x < s.width; x += 10) svg('line', { x1: x, y1: 0, x2: x, y2: s.height }, grid);
    for (let y = 10; y < s.height; y += 10) svg('line', { x1: 0, y1: y, x2: s.width, y2: y }, grid);
    this.piecesG = svg('g', {}, this.sheetG);
    this.hintG = svg('g', {}, this.sheetG);
    this.render();
  }

  private outline(id: string, pose: Pose): Vec2[] {
    return posePolygon(this.shapes.get(id)!, pose.x, pose.y, pose.rotationDeg);
  }

  private holes(id: string, pose: Pose): Vec2[][] {
    const part = this.rt.partDefs.get(id)!;
    const { flip } = nestShape(part.contour);
    const ref = this.shapes.get(id)!;
    return part.holes.map((h) => posePolygon(flip(h.contour), pose.x, pose.y, pose.rotationDeg, ref));
  }

  private validity(): Map<string, boolean> {
    const s = this.sheet;
    const out = new Map<string, boolean>();
    const list = [...this.poses.entries()].filter(([, p]) => p.sheetId === this.sheetId).map(([id, p]) => ({ id, poly: this.outline(id, p) }));
    for (const a of list) {
      let ok = insideRect(a.poly, s.width, s.height);
      if (ok) for (const b of list) if (b.id !== a.id && polygonsOverlap(a.poly, b.poly, this.order.nestGap)) { ok = false; break; }
      out.set(a.id, ok);
    }
    return out;
  }

  allValid(): boolean {
    const v = this.validity();
    return this.parts.every((p) => this.poses.has(p.id) && v.get(p.id) === true);
  }

  private render(): void {
    if (!this.piecesG || !this.cutBtn) return;
    const v = this.validity();
    this.piecesG.replaceChildren();
    for (const [id, pose] of this.poses) {
      if (pose.sheetId !== this.sheetId) continue;
      const ok = v.get(id);
      const g = svg('g', { 'data-id': id, style: 'cursor:grab' }, this.piecesG);
      svg('path', {
        d: polygonPath(this.outline(id, pose)),
        fill: ok ? '#e8cfa5' : '#e7837a', 'fill-opacity': ok ? 0.9 : 0.75,
        stroke: id === this.selected ? '#2f6fd0' : ok ? '#6b4b2d' : '#b3261e',
        'stroke-width': id === this.selected ? 1.6 : 0.9, 'stroke-dasharray': '3 2', filter: 'url(#shadow)',
      }, g);
      for (const h of this.holes(id, pose)) svg('path', { d: polygonPath(h), fill: 'none', stroke: '#6b4b2d', 'stroke-width': 0.6, 'stroke-dasharray': '1.5 1.5' }, g);
    }
    // tray counts
    for (const [shapeId, item] of this.trayItems) {
      const left = this.parts.filter((p) => p.shapeId === shapeId && !this.poses.has(p.id)).length;
      item.querySelector('.qty')!.textContent = String(left);
      item.classList.toggle('empty', left === 0);
    }
    const all = this.allValid();
    this.cutBtn.disabled = !all;
    if (all) this.ui.instruct('Perfect fit! Tap ✂ Cut when ready.');
    else this.ui.instruct(this.poses.size < this.parts.length ? 'Fit every part onto the cardboard — no overlaps!' : 'Red pieces overlap or stick out — move or rotate them');
    for (const [id, p] of this.poses) this.rt.results.placements[id] = { ...p };
    for (const p of this.parts) if (!this.poses.has(p.id)) delete this.rt.results.placements[p.id];
  }

  private select(id: string | null): void {
    this.selected = id;
    this.render();
  }

  private pushUndo(): void {
    this.undo.push(JSON.stringify([...this.poses.entries()]));
    if (this.undo.length > 60) this.undo.shift();
    this.lastAction = performance.now();
  }

  private doUndo(): void {
    const s = this.undo.pop();
    if (!s) return;
    this.poses = new Map(JSON.parse(s));
    audio.play('tap');
    this.render();
  }

  private snap(id: string): void {
    const pose = this.poses.get(id)!;
    const s = this.sheet;
    pose.x = Math.round(pose.x * 2) / 2;
    pose.y = Math.round(pose.y * 2) / 2;
    const b = bbox(this.outline(id, pose));
    const sn = 4;
    if (Math.abs(b.minX) < sn) pose.x -= b.minX;
    if (Math.abs(b.minY) < sn) pose.y -= b.minY;
    if (Math.abs(b.maxX - s.width) < sn) pose.x -= b.maxX - s.width;
    if (Math.abs(b.maxY - s.height) < sn) pose.y -= b.maxY - s.height;
  }

  private drop(id: string, e: PointerEvent): void {
    const tools = this.ui.tools.getBoundingClientRect();
    if (e.clientY > tools.top) {
      this.poses.delete(id);
      audio.play('rustle');
    } else {
      this.snap(id);
      audio.play('snap');
      audio.haptic(6);
      const ok = this.validity().get(id);
      if (!ok) {
        this.invalidDrops++;
        audio.play('error');
        if (this.invalidDrops >= 3) { this.invalidDrops = 0; this.showHint(); }
      }
    }
    this.lastAction = performance.now();
    this.render();
    this.app.save.save();
  }

  private trayDrag(item: HTMLDivElement, list: PartDef[]): void {
    let id: string | null = null;
    this.drag(item, {
      down: (e) => {
        const p = list.find((x) => !this.poses.has(x.id));
        if (!p) return false;
        this.pushUndo();
        id = p.id;
        const b = bbox(this.shapes.get(id)!);
        const at = this.board.toLocal(e.clientX, e.clientY, this.sheetG);
        this.poses.set(id, { sheetId: this.sheetId, x: at[0] - b.w / 2, y: at[1] - b.h / 2, rotationDeg: 0 });
        this.selected = id;
        audio.play('rustle', 150);
        this.render();
      },
      move: (e) => {
        if (!id) return;
        const pose = this.poses.get(id)!;
        const b = bbox(this.outline(id, pose));
        const at = this.board.toLocal(e.clientX, e.clientY, this.sheetG);
        pose.x = at[0] - b.w / 2;
        pose.y = at[1] - b.h / 2 - 12; // lift above finger
        this.render();
      },
      up: (e) => { if (id) this.drop(id, e); id = null; },
    });
  }

  private rotateSelected(): void {
    const id = this.selected;
    if (!id || !this.poses.has(id)) { this.ui.toast('Tap a piece first, then rotate'); return; }
    this.pushUndo();
    const pose = this.poses.get(id)!;
    const b0 = bbox(this.outline(id, pose));
    const cx = b0.minX + b0.w / 2, cy = b0.minY + b0.h / 2;
    pose.rotationDeg = (pose.rotationDeg + 90) % 360;
    pose.x = cx - b0.h / 2;
    pose.y = cy - b0.w / 2;
    this.snap(id);
    audio.play('fold');
    this.render();
  }

  private showHint(): void {
    const v = this.validity();
    const target = this.parts.find((p) => !this.poses.has(p.id)) ?? this.parts.find((p) => v.get(p.id) === false) ?? this.parts[0];
    const sol = this.order.nestSolution.find((n) => n.partId === target.id)!;
    this.hintG.replaceChildren();
    if (sol.sheetId !== this.sheetId) { this.sheetId = sol.sheetId; this.layoutSheet(); }
    svg('path', { d: polygonPath(this.outline(target.id, sol)), fill: '#4a8fe033', stroke: '#2f6fd0', 'stroke-width': 1.4, 'stroke-dasharray': '4 3', class: 'pulse' }, this.hintG);
    this.ui.toast(`Hint: try the ${target.label.toLowerCase()} here`);
    audio.play('chime', 3000);
    this.timer(() => this.hintG.replaceChildren(), 3500);
  }

  private autoArrange(): void {
    this.pushUndo();
    for (const p of this.parts) {
      const sol = this.order.nestSolution.find((n) => n.partId === p.id)!;
      this.poses.set(p.id, { sheetId: sol.sheetId, x: sol.x, y: sol.y, rotationDeg: sol.rotationDeg });
    }
    audio.play('whoosh');
    this.render();
  }

  private commit(): void {
    if (!this.allValid()) return;
    audio.play('chime');
    this.render();
    this.finish();
  }

  async bot(b: Bot): Promise<void> {
    // place every piece by dragging from the tray, rotating where the authored solution does
    for (const p of this.parts) {
      const sol = this.order.nestSolution.find((n) => n.partId === p.id)!;
      const item = this.trayItems.get(p.shapeId)!;
      const solB = bbox(this.outline(p.id, sol));
      const unrot = bbox(this.shapes.get(p.id)!);
      // pointer position so that the unrotated piece's centre lands on the solution centre (tray drag lifts by 12)
      const cx = solB.minX + solB.w / 2, cy = solB.minY + solB.h / 2;
      void unrot;
      const target = this.board.toClient(cx, cy + 12, this.sheetG);
      item.scrollIntoView({ inline: 'center', block: 'nearest' });
      await b.wait(20);
      await b.drag([b.center(item), target]);
      const placedId = [...this.poses.keys()].find((k) => this.rt.partDefs.get(k)!.shapeId === p.shapeId && !this.botDone.has(k))!;
      this.botDone.add(placedId);
      if (sol.rotationDeg) {
        await b.click(document.querySelector('[aria-label="rotate"]'));
      }
      // nudge exactly onto the solution with a drag of the piece
      const pose = this.poses.get(placedId)!;
      const cur = bbox(this.outline(placedId, pose));
      const from = this.board.toClient(cur.minX + cur.w / 2, cur.minY + cur.h / 2, this.sheetG);
      const to = this.board.toClient(cx, cy, this.sheetG);
      if (Math.hypot(from.x - to.x, from.y - to.y) > 0.5) await b.drag([from, { x: (from.x + to.x) / 2 + 0.01, y: (from.y + to.y) / 2 }, to]);
    }
    await b.wait(50);
    if (!this.allValid()) throw new Error('bot: nesting not valid after placing all pieces');
    await b.click(this.cutBtn);
  }
  private botDone = new Set<string>();
}
