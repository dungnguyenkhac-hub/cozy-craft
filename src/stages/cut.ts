// CUT + EXTRACT_PARTS (P0): trace each placed contour (coverage-based), batch repeated small parts,
// swipe pieces into the tray (negative cut-outs stay in the sheet), sweep the scraps aside.
import { Stage, type Bot } from './base.ts';
import type { App } from '../app.ts';
import type { StepDef, Vec2 } from '../core/types.ts';
import { Board } from '../ui/board.ts';
import { el, svg } from '../ui/ui.ts';
import { nestShape, pointInPolygon, polygonPath, posePolygon, resample, bbox } from '../core/geom.ts';
import { TraceTracker } from '../core/trace.ts';
import { audio } from '../core/audio.ts';
import { pxTol } from './unbox.ts';
import { shapeThumb } from './nest.ts';

type CutStep = Extract<StepDef, { type: 'cut' }>;
interface Piece { id: string; sheetId: string; poly: Vec2[]; holes: Vec2[][]; tracker: TraceTracker; cut: boolean; lifted: boolean; g?: SVGGElement }

export class CutStage extends Stage {
  private board!: Board;
  private sheetG!: SVGGElement;
  private pieces: Piece[] = [];
  private sheetIdx = 0;
  private phase: 'cut' | 'lift' | 'sweep' = 'cut';
  private cutLayer!: SVGGElement;
  private fx!: SVGGElement;
  private trayEl!: HTMLDivElement;
  private meter = this.app.ui.meter();
  private cursor!: HTMLDivElement;

  constructor(app: App, private step: CutStep) { super(app); }

  private get sheetIds() { return this.step.sheetIds; }
  private get sheet() { return this.order.sheets.find((s) => s.id === this.sheetIds[this.sheetIdx])!; }
  private get current(): Piece | undefined { return this.pieces.find((p) => p.sheetId === this.sheet.id && !p.cut); }

  enter(): void {
    for (const id of this.step.partIds) {
      const part = this.rt.partDefs.get(id)!;
      const pose = this.rt.results.placements[id] ?? this.order.nestSolution.find((n) => n.partId === id)!;
      const { outline, flip } = nestShape(part.contour);
      const poly = posePolygon(outline, pose.x, pose.y, pose.rotationDeg);
      const holes = part.holes.map((h) => posePolygon(flip(h.contour), pose.x, pose.y, pose.rotationDeg, outline));
      const step = Math.max(1, Math.min(2, bbox(poly).w / 40));
      this.pieces.push({ id, sheetId: pose.sheetId, poly, holes, tracker: new TraceTracker(resample(poly, step, true), true, 6), cut: this.rt.results.cut.includes(id), lifted: this.rt.results.cut.includes(id) });
    }
    // stable cutting order: top-to-bottom, left-to-right (board layout drives the sequence)
    this.pieces.sort((a, b) => bbox(a.poly).minY - bbox(b.poly).minY || bbox(a.poly).minX - bbox(b.poly).minX);
    this.board = new Board(this.ui.overlay, { x: 0, y: 0, w: 100, h: 100 });
    this.sheetG = svg('g', {}, this.board.layer);
    this.cursor = el('div', { class: 'cursor-tool' }, '🔪');
    this.ui.overlay.append(this.cursor);
    this.trayEl = el('div', { class: 'tray' });
    this.ui.tools.append(this.ui.row(el('span', { class: 'hint-label' }, 'Cut'), this.meter.root), this.trayEl);
    this.layout();
    this.drag(this.board.root, {
      down: (e) => this.onPointer(e, true),
      move: (e) => this.onPointer(e, false),
      up: () => { this.current?.tracker.release(); this.cursor.style.display = 'none'; this.sweepStart = null; },
    });
    this.next();
  }

  private layout(): void {
    const s = this.sheet;
    const r = this.ui.stage.getBoundingClientRect();
    const rotate = r.height >= r.width && s.width > s.height;
    const W = rotate ? s.height : s.width, H = rotate ? s.width : s.height;
    const m = Math.max(W, H) * 0.05;
    this.board.setViewBox({ x: -m, y: -m, w: W + m * 2, h: H + m * 2 });
    this.sheetG.setAttribute('transform', rotate ? `translate(${W} 0) rotate(90)` : '');
    this.sheetG.replaceChildren();
    this.sheetG.style.transition = '';
    this.sheetG.style.opacity = '1';
    this.sheetG.style.translate = '';
    svg('rect', { x: 2, y: 3, width: s.width, height: s.height, fill: '#0003' }, this.sheetG);
    svg('rect', { x: 0, y: 0, width: s.width, height: s.height, fill: 'url(#kraft)', stroke: '#9d7a4c', 'stroke-width': 1 }, this.sheetG);
    this.cutLayer = svg('g', {}, this.sheetG);
    this.fx = svg('g', {}, this.sheetG);
    this.redraw();
  }

  private redraw(): void {
    this.cutLayer.replaceChildren();
    const cur = this.current;
    for (const p of this.pieces.filter((x) => x.sheetId === this.sheet.id)) {
      if (p.lifted) {
        svg('path', { d: polygonPath(p.poly), fill: '#4a331f', 'fill-opacity': 0.75, stroke: '#2e1f12', 'stroke-width': 0.8 }, this.cutLayer);
        continue;
      }
      const g = svg('g', { 'data-id': p.id }, this.cutLayer);
      p.g = g;
      if (p.cut) {
        svg('path', { d: polygonPath(p.poly), fill: 'url(#kraft)', stroke: '#5b3f27', 'stroke-width': 1, filter: 'url(#shadow)', transform: 'translate(-0.6 -0.8)' }, g);
      } else {
        svg('path', { d: polygonPath(p.poly), fill: 'none', stroke: p === cur ? '#2f6fd0' : '#6b4b2d', 'stroke-width': p === cur ? 1.4 : 0.8, 'stroke-dasharray': '3 2.5', filter: p === cur ? 'url(#glow)' : undefined, class: p === cur ? 'pulse' : undefined }, g);
        const s = p.tracker.samples;
        const d = p.tracker.runs().map(([a, b]) => 'M' + s.slice(a, b + 1).map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join('L')).join('');
        svg('path', { d, fill: 'none', stroke: '#2b1d12', 'stroke-width': 1.3, 'stroke-linecap': 'round' }, g);
        if (p === cur) {
          const [sx, sy] = s[0];
          svg('circle', { cx: sx, cy: sy, r: 2.6, fill: '#2f6fd0', class: 'pulse' }, g);
        }
      }
      for (const h of p.holes) svg('path', { d: polygonPath(h), fill: 'none', stroke: '#6b4b2d', 'stroke-width': 0.5, 'stroke-dasharray': '1.5 1.5' }, g);
    }
  }

  private next(): void {
    const cur = this.current;
    if (cur) {
      const total = this.pieces.length, done = this.pieces.filter((p) => p.cut).length;
      this.meter.set(done / total);
      const label = this.rt.partDefs.get(cur.id)!.label;
      this.ui.instruct(`Trace the blue line to cut: ${label}`);
      this.redraw();
      return;
    }
    this.meter.set(1);
    if (this.pieces.some((p) => p.sheetId === this.sheet.id && !p.lifted)) {
      this.phase = 'lift';
      this.ui.instruct('Swipe across the pieces to lift them into the tray');
    } else {
      this.phase = 'sweep';
      this.ui.instruct('Swipe the leftover scraps aside ⟷');
    }
    this.redraw();
  }

  private sweepStart: number | null = null;

  private onPointer(e: PointerEvent, down: boolean): boolean | void {
    const p = this.board.toLocal(e.clientX, e.clientY, this.sheetG);
    if (this.phase === 'cut') {
      const cur = this.current;
      if (!cur) return;
      cur.tracker.tolerance = pxTol(this.ui.stage.clientWidth) * this.board.unitsPerPx(this.sheetG);
      const r = this.ui.stage.getBoundingClientRect();
      this.cursor.style.display = 'block';
      this.cursor.style.transform = `translate(${e.clientX - r.left - 4}px, ${e.clientY - r.top - 34}px)`;
      const added = cur.tracker.move(p);
      if (added > 0) {
        audio.play('scrape', 60);
        if (Math.random() < 0.5) this.fibre(p);
        this.redraw();
      }
      if (cur.tracker.isComplete()) this.completeCut(cur);
    } else if (this.phase === 'lift') {
      for (const pc of this.pieces) {
        if (pc.sheetId !== this.sheet.id || pc.lifted) continue;
        if (pointInPolygon(p, pc.poly)) this.lift(pc);
      }
    } else if (this.phase === 'sweep') {
      if (down) this.sweepStart = e.clientX;
      else if (this.sweepStart !== null && Math.abs(e.clientX - this.sweepStart) > 80) {
        const dir = Math.sign(e.clientX - this.sweepStart);
        this.sweepStart = null;
        this.sweepAway(dir);
      }
    }
  }

  private fibre(p: Vec2): void {
    const l = svg('line', { x1: p[0], y1: p[1], x2: p[0] + (Math.random() - 0.5) * 4, y2: p[1] + (Math.random() - 0.5) * 4, stroke: '#e8d2ab', 'stroke-width': 0.6 }, this.fx);
    l.animate([{ opacity: 1 }, { opacity: 0, transform: `translate(${(Math.random() - 0.5) * 6}px, ${(Math.random() - 0.5) * 6}px)` }], { duration: 500 }).onfinish = () => l.remove();
  }

  private completeCut(piece: Piece): void {
    piece.tracker.fillAll();
    piece.cut = true;
    audio.play('pop');
    audio.haptic(12);
    // batch repeated small parts: identical shapes (≥3 in this step) are cut together
    const part = this.rt.partDefs.get(piece.id)!;
    const same = this.pieces.filter((p) => this.rt.partDefs.get(p.id)!.shapeId === part.shapeId);
    if (same.length >= 3) {
      const rest = same.filter((p) => !p.cut);
      rest.forEach((p, i) => this.timer(() => { p.cut = true; p.tracker.fillAll(); audio.play('scrape'); this.redraw(); }, 120 * (i + 1)));
      if (rest.length) this.ui.toast(`Batch cut: ${rest.length + 1} identical pieces`);
      this.timer(() => this.next(), 120 * (rest.length + 1) + 50);
      for (const p of rest) p.cut = true; // logical state immediately
      return;
    }
    this.next();
  }

  private lift(pc: Piece): void {
    pc.lifted = true;
    const g = pc.g!;
    const clone = g.cloneNode(true) as SVGGElement;
    this.fx.appendChild(clone);
    clone.animate([{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: 'translate(0, 40px) scale(.6)', opacity: 0 }], { duration: 380, easing: 'ease-in' }).onfinish = () => clone.remove();
    audio.play('rustle', 80);
    audio.haptic(5);
    const part = this.rt.partDefs.get(pc.id)!;
    this.trayEl.append(el('div', { class: 'tray-item', title: part.label, 'data-part': part.id }, el('div', { html: shapeThumb(part) }), el('span', { class: 'lbl' }, part.label)));
    this.trayEl.scrollLeft = this.trayEl.scrollWidth;
    if (!this.rt.results.cut.includes(pc.id)) this.rt.results.cut.push(pc.id);
    this.redraw();
    if (this.pieces.filter((p) => p.sheetId === this.sheet.id).every((p) => p.lifted)) this.next();
  }

  private sweepAway(dir: number): void {
    this.phase = 'cut';
    audio.play('whoosh');
    this.sheetG.style.transition = 'opacity .35s, translate .35s';
    this.sheetG.style.translate = (dir * 300) + 'px 0';
    this.sheetG.style.opacity = '0';
    this.timer(() => {
      if (this.sheetIdx < this.sheetIds.length - 1) {
        this.sheetIdx++;
        this.layout();
        this.next();
      } else {
        this.ui.instruct('All parts cut out!');
        audio.play('chime');
        this.finish();
      }
    }, 380);
  }

  async bot(b: Bot): Promise<void> {
    for (let guard = 0; guard < 80; guard++) {
      if (this.phase === 'cut') {
        const cur = this.current;
        if (!cur) { await b.wait(200); continue; }
        const pts = [...cur.tracker.samples, cur.tracker.samples[0]].map(([x, y]) => this.board.toClient(x, y, this.sheetG));
        await b.drag(pts, { step: 5 });
        await b.wait(50);
      } else if (this.phase === 'lift') {
        const left = this.pieces.filter((p) => p.sheetId === this.sheet.id && !p.lifted);
        for (const p of left) {
          const bb = bbox(p.poly);
          // a point inside the polygon
          let pt: Vec2 = [bb.minX + bb.w / 2, bb.minY + bb.h / 2];
          for (let k = 0; k < 50 && !pointInPolygon(pt, p.poly); k++) pt = [bb.minX + Math.random() * bb.w, bb.minY + Math.random() * bb.h];
          const c = this.board.toClient(pt[0], pt[1], this.sheetG);
          await b.drag([c, { x: c.x + 2, y: c.y + 2 }]);
        }
      } else if (this.phase === 'sweep') {
        const r = this.ui.stage.getBoundingClientRect();
        const before = this.sheetIdx;
        await b.drag([{ x: r.left + r.width * 0.2, y: r.top + r.height / 2 }, { x: r.left + r.width * 0.85, y: r.top + r.height / 2 }]);
        await b.wait(500);
        if (!this.active || this.sheetIdx !== before) { if (!this.active) return; }
      }
    }
  }
}
