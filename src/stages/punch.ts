// PUNCH / INNER CUT (P0): tap small marked holes with the punch, trace larger window outlines.
// Holes are matched by partId + hole id; wrong taps only give gentle guidance.
import { Stage, type Bot } from './base.ts';
import type { App } from '../app.ts';
import type { StepDef, Vec2 } from '../core/types.ts';
import { Board } from '../ui/board.ts';
import { el, svg } from '../ui/ui.ts';
import { bbox, centroid, nestShape, polygonPath, resample, translate } from '../core/geom.ts';
import { TraceTracker } from '../core/trace.ts';
import { audio } from '../core/audio.ts';
import { pxTol } from './unbox.ts';

type PunchStep = Extract<StepDef, { type: 'punch' }>;
interface Hole { partId: string; holeId: string; kind: 'punch' | 'window'; poly: Vec2[]; c: Vec2; done: boolean; tracker?: TraceTracker }

export class PunchStage extends Stage {
  private board!: Board;
  private holes: Hole[] = [];
  private layer!: SVGGElement;
  private meter = this.app.ui.meter();
  private cursor!: HTMLDivElement;
  private activeWindow: Hole | null = null;

  constructor(app: App, private step: PunchStep) { super(app); }

  enter(): void {
    this.board = new Board(this.ui.overlay, { x: 0, y: 0, w: 100, h: 100 });
    this.layer = svg('g', {}, this.board.layer);
    // grid layout of parts
    const parts = this.step.partIds.map((id) => this.rt.partDefs.get(id)!);
    const cols = parts.length > 4 ? 3 : parts.length > 1 ? 2 : 1;
    const cell = Math.max(...parts.map((p) => Math.max(bbox(p.contour).w, bbox(p.contour).h))) + 14;
    const rows = Math.ceil(parts.length / cols);
    this.board.setViewBox({ x: -6, y: -6, w: cols * cell + 12, h: rows * cell + 12 });
    parts.forEach((p, i) => {
      const { outline, flip } = nestShape(p.contour);
      const b = bbox(outline);
      const ox = (i % cols) * cell + (cell - b.w) / 2, oy = Math.floor(i / cols) * cell + (cell - b.h) / 2;
      svg('path', { d: polygonPath(translate(outline, ox, oy)), fill: p.material === 'thin' ? 'url(#kraftThin)' : 'url(#kraft)', stroke: '#6b4b2d', 'stroke-width': 0.8, filter: 'url(#shadow)' }, this.layer);
      for (const h of p.holes) {
        const poly = translate(flip(h.contour), ox, oy);
        const done = this.rt.results.holes.includes(`${p.id}/${h.id}`);
        const hole: Hole = { partId: p.id, holeId: h.id, kind: h.kind, poly, c: centroid(poly), done };
        if (h.kind === 'window') hole.tracker = new TraceTracker(resample(poly, 1.2, true), true, 6);
        this.holes.push(hole);
      }
    });
    this.cursor = el('div', { class: 'cursor-tool' }, '🔪');
    this.ui.overlay.append(this.cursor);
    this.ui.tools.append(this.ui.row(el('span', { class: 'hint-label' }, 'Holes'), this.meter.root), el('div', { class: 'hint-label' }, 'Tap ● dots with the punch · trace ▭ windows with the knife'));
    this.redraw();
    this.drag(this.board.root, {
      down: (e) => {
        const p = this.board.toLocal(e.clientX, e.clientY, this.layer);
        const tol = pxTol(this.ui.stage.clientWidth) * this.board.unitsPerPx(this.layer);
        const punch = this.holes.find((h) => !h.done && h.kind === 'punch' && Math.hypot(h.c[0] - p[0], h.c[1] - p[1]) < Math.max(tol, 4));
        if (punch) { this.punch(punch); return false; }
        this.activeWindow = null;
        for (const h of this.holes) {
          if (h.done || h.kind !== 'window') continue;
          h.tracker!.tolerance = tol;
          if (h.tracker!.move(p) >= 0 && h.tracker!.samples.some((s) => Math.hypot(s[0] - p[0], s[1] - p[1]) <= tol)) { this.activeWindow = h; break; }
        }
        if (!this.activeWindow) {
          this.guide();
          return false;
        }
      },
      move: (e) => {
        const h = this.activeWindow;
        if (!h) return;
        const p = this.board.toLocal(e.clientX, e.clientY, this.layer);
        const r = this.ui.stage.getBoundingClientRect();
        this.cursor.style.display = 'block';
        this.cursor.style.transform = `translate(${e.clientX - r.left - 4}px, ${e.clientY - r.top - 34}px)`;
        if (h.tracker!.move(p) > 0) { audio.play('scrape', 60); this.redraw(); }
        if (h.tracker!.isComplete()) this.openHole(h);
      },
      up: () => { this.activeWindow?.tracker?.release(); this.activeWindow = null; this.cursor.style.display = 'none'; },
    });
  }

  private guide(): void {
    const next = this.holes.find((h) => !h.done);
    if (!next) return;
    this.ui.toast(next.kind === 'punch' ? 'Tap right on a blue dot' : 'Trace along the dashed window line');
    audio.play('tap');
  }

  private redraw(): void {
    this.layer.querySelectorAll('.hole').forEach((n) => n.remove());
    for (const h of this.holes) {
      const g = svg('g', { class: 'hole' }, this.layer);
      if (h.done) {
        svg('path', { d: polygonPath(h.poly), fill: '#3a2618', stroke: '#2a1a10', 'stroke-width': 0.4 }, g);
        continue;
      }
      if (h.kind === 'punch') {
        svg('path', { d: polygonPath(h.poly), fill: '#2f6fd0', 'fill-opacity': 0.25, stroke: '#2f6fd0', 'stroke-width': 0.5 }, g);
        svg('circle', { cx: h.c[0], cy: h.c[1], r: 1.4, fill: '#2f6fd0', class: 'pulse' }, g);
      } else {
        svg('path', { d: polygonPath(h.poly), fill: 'none', stroke: '#2f6fd0', 'stroke-width': 0.9, 'stroke-dasharray': '2.5 2', class: 'pulse' }, g);
        const s = h.tracker!.samples;
        const d = h.tracker!.runs().map(([a, b]) => 'M' + s.slice(a, b + 1).map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join('L')).join('');
        svg('path', { d, fill: 'none', stroke: '#2b1d12', 'stroke-width': 1.1, 'stroke-linecap': 'round' }, g);
      }
    }
    const done = this.holes.filter((h) => h.done).length;
    this.meter.set(done / this.holes.length);
    this.ui.instruct(done === this.holes.length ? 'All openings done!' : `Make the openings (${done}/${this.holes.length})`);
  }

  private punch(h: Hole): void {
    audio.play('pop');
    audio.haptic(14);
    this.openHole(h);
    const part = this.rt.partDefs.get(h.partId)!;
    const same = this.holes.filter((x) => !x.done && x.kind === 'punch' && this.rt.partDefs.get(x.partId)!.shapeId === part.shapeId);
    const count = this.step.partIds.filter((id) => this.rt.partDefs.get(id)!.shapeId === part.shapeId).length;
    if (count >= 3 && same.length) {
      this.ui.toast(`Batch punch: ${same.length + 1} identical discs`);
      same.forEach((x, i) => { x.done = true; this.timer(() => { audio.play('pop'); this.openHole(x); }, 110 * (i + 1)); });
    }
  }

  private openHole(h: Hole): void {
    h.done = true;
    h.tracker?.fillAll();
    const key = `${h.partId}/${h.holeId}`;
    if (!this.rt.results.holes.includes(key)) this.rt.results.holes.push(key);
    this.rt.part(h.partId).openHole(h.holeId);
    if (h.kind === 'window') audio.play('pop');
    // waste piece pops out
    const w = svg('path', { d: polygonPath(h.poly), fill: 'url(#kraft)', stroke: '#6b4b2d', 'stroke-width': 0.4 }, this.layer);
    w.animate([{ transform: 'translate(0,0)', opacity: 1 }, { transform: 'translate(3px,-14px) rotate(25deg)', opacity: 0 }], { duration: 450, easing: 'ease-out' }).onfinish = () => w.remove();
    this.redraw();
    if (this.holes.every((x) => x.done)) {
      audio.play('chime');
      this.timer(() => this.finish(), 350);
    }
  }

  async bot(b: Bot): Promise<void> {
    // a wrong tap first (must do nothing)
    const r = this.ui.stage.getBoundingClientRect();
    await b.tap(r.left + 4, r.top + 4);
    for (let guard = 0; guard < 40 && this.holes.some((h) => !h.done); guard++) {
      const h = this.holes.find((x) => !x.done)!;
      if (h.kind === 'punch') {
        const c = this.board.toClient(h.c[0], h.c[1], this.layer);
        await b.tap(c.x, c.y);
      } else {
        const pts = [...h.tracker!.samples, h.tracker!.samples[0]].map(([x, y]) => this.board.toClient(x, y, this.layer));
        await b.drag(pts, { step: 4 });
      }
      await b.wait(150);
    }
  }
}
