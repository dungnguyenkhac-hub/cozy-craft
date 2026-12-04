// UNBOX + EXTRACT: slice the tape, open the flaps, drag each item to its marked spot on the table.
import { Stage, type Bot } from './base.ts';
import { Board } from '../ui/board.ts';
import { svg } from '../ui/ui.ts';
import { TraceTracker } from '../core/trace.ts';
import { resample } from '../core/geom.ts';
import { audio } from '../core/audio.ts';
import type { Vec2 } from '../core/types.ts';

interface Item { id: string; kind: 'booklet' | 'sheet' | 'paper' | 'wood'; label: string; color: string; g: SVGGElement; x: number; y: number; w: number; h: number; placed: boolean }
interface Slot { kind: Item['kind']; x: number; y: number; w: number; h: number; used: boolean; el: SVGRectElement }

export const pxTol = (stageWidth: number) => 24 * Math.max(0.75, stageWidth / 450);

export class UnboxStage extends Stage {
  private board!: Board;
  private phase: 'tape' | 'flaps' | 'extract' = 'tape';
  private tracker!: TraceTracker;
  private cutLine!: SVGPathElement;
  private flapL!: SVGGElement;
  private flapR!: SVGGElement;
  private flapOpen = [0, 0];
  private items: Item[] = [];
  private slots: Slot[] = [];
  private readonly BX = 85; private readonly BY = 40; private readonly BW = 280; private readonly BH = 300;

  enter(): void {
    this.board = new Board(this.ui.overlay, { x: 0, y: 0, w: 450, h: 700 });
    const L = this.board.layer;
    const { BX, BY, BW, BH } = this;
    // table slots area
    svg('rect', { x: 10, y: 370, width: 430, height: 320, rx: 18, fill: '#0000000d', stroke: '#8d6a43', 'stroke-dasharray': '6 6', 'stroke-width': 1.5 }, L);
    // box interior (revealed later)
    svg('rect', { x: BX, y: BY, width: BW, height: BH, rx: 6, fill: '#6b4b2d' }, L);
    svg('rect', { x: BX + 8, y: BY + 8, width: BW - 16, height: BH - 16, rx: 4, fill: '#8a6440' }, L);
    this.buildContents();
    // flaps
    const mkFlap = (x: number, hingeX: number) => {
      const g = svg('g', { style: `transform-origin: ${hingeX}px ${BY + BH / 2}px` }, L);
      svg('rect', { x, y: BY, width: BW / 2, height: BH, fill: 'url(#kraft)', stroke: '#9d7a4c', 'stroke-width': 2 }, g);
      svg('rect', { x, y: BY, width: BW / 2, height: BH, fill: '#00000008' }, g);
      return g;
    };
    this.flapL = mkFlap(BX, BX);
    this.flapR = mkFlap(BX + BW / 2, BX + BW);
    // tape
    const tape = svg('g', {}, L);
    svg('rect', { x: BX + BW / 2 - 18, y: BY - 8, width: 36, height: BH + 16, fill: '#E9DCC0', opacity: 0.92 }, tape);
    svg('path', { d: `M${BX + BW / 2} ${BY - 6} V${BY + BH + 6}`, stroke: '#8d6a43', 'stroke-width': 2, 'stroke-dasharray': '7 6', fill: 'none', class: 'pulse' }, tape);
    this.cutLine = svg('path', { d: '', stroke: '#3a2a20', 'stroke-width': 3, fill: 'none', 'stroke-linecap': 'round' }, tape);
    const line: Vec2[] = [[BX + BW / 2, BY - 6], [BX + BW / 2, BY + BH + 6]];
    this.tracker = new TraceTracker(resample(line, 4, false), false, 30);
    this.ui.instruct('Swipe the cutter along the tape ✂');
    const cursor = document.createElement('div');
    cursor.className = 'cursor-tool';
    cursor.textContent = '✂';
    this.ui.overlay.append(cursor);
    this.own(() => cursor.remove());

    let grabbed: Item | null = null;
    let flapIdx = -1;
    let off: Vec2 = [0, 0];
    this.drag(this.board.root, {
      down: (e) => {
        const p = this.board.toLocal(e.clientX, e.clientY);
        if (this.phase === 'tape') {
          this.tracker.tolerance = pxTol(this.ui.stage.clientWidth) * this.board.unitsPerPx();
          this.traceAt(p, e, cursor);
        } else if (this.phase === 'flaps') {
          flapIdx = p[0] < BX + BW / 2 ? 0 : 1;
          if (this.flapOpen[flapIdx] >= 1) flapIdx = 1 - flapIdx;
        } else {
          grabbed = [...this.items].reverse().find((it) => !it.placed && p[0] >= it.x && p[0] <= it.x + it.w && p[1] >= it.y && p[1] <= it.y + it.h) ?? null;
          if (!grabbed) return false;
          off = [p[0] - grabbed.x, p[1] - grabbed.y];
          grabbed.g.parentNode!.appendChild(grabbed.g);
          audio.play('rustle', 150);
        }
      },
      move: (e, dx) => {
        const p = this.board.toLocal(e.clientX, e.clientY);
        if (this.phase === 'tape') this.traceAt(p, e, cursor);
        else if (this.phase === 'flaps' && flapIdx >= 0) {
          const u = this.board.unitsPerPx();
          const f = this.flapOpen[flapIdx] + ((flapIdx === 0 ? -dx : dx) * u) / (BW * 0.45);
          this.setFlap(flapIdx, Math.max(0, Math.min(0.99, f)));
        } else if (grabbed) {
          grabbed.x = p[0] - off[0];
          grabbed.y = p[1] - off[1];
          this.placeItem(grabbed);
        }
      },
      up: () => {
        cursor.style.display = 'none';
        this.tracker.release();
        if (this.phase === 'flaps' && flapIdx >= 0) {
          const i = flapIdx;
          if (this.flapOpen[i] > 0.45) { this.setFlap(i, 1); audio.play('fold'); }
          else this.setFlap(i, 0);
          flapIdx = -1;
          if (this.flapOpen[0] >= 1 && this.flapOpen[1] >= 1) this.startExtract();
        } else if (grabbed) {
          this.dropItem(grabbed);
          grabbed = null;
        }
      },
    });
  }

  private traceAt(p: Vec2, e: PointerEvent, cursor: HTMLDivElement): void {
    const r = this.ui.stage.getBoundingClientRect();
    cursor.style.display = 'block';
    cursor.style.transform = `translate(${e.clientX - r.left - 6}px, ${e.clientY - r.top - 34}px)`;
    if (this.tracker.move(p) > 0) audio.play('tear', 70);
    const s = this.tracker.samples;
    this.cutLine.setAttribute('d', this.tracker.runs().map(([a, b]) => `M${s[a][0]} ${s[a][1]}L${s[b][0]} ${s[b][1]}`).join(''));
    if (this.tracker.isComplete(0.85, 0.15)) {
      this.tracker.fillAll();
      this.cutLine.setAttribute('d', `M${s[0][0]} ${s[0][1]}L${s[s.length - 1][0]} ${s[s.length - 1][1]}`);
      audio.play('pop');
      audio.haptic(15);
      this.phase = 'flaps';
      cursor.style.display = 'none';
      this.ui.instruct('Drag the flaps open ← →');
      (this.cutLine.parentNode as SVGGElement).animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' });
    }
  }

  private setFlap(i: number, f: number): void {
    this.flapOpen[i] = f;
    const g = i === 0 ? this.flapL : this.flapR;
    g.style.transform = `scaleX(${1 - f * 1.35})`;
    g.style.filter = f > 0.74 ? 'brightness(0.85)' : '';
  }

  private buildContents(): void {
    const o = this.order;
    const defs: Omit<Item, 'g' | 'x' | 'y' | 'placed'>[] = [{ id: 'booklet', kind: 'booklet', label: 'Booklet', color: '#7FA7D9', w: 80, h: 100 }];
    for (const s of o.sheets) defs.push({ id: s.id, kind: 'sheet', label: s.label, color: '#C9A36B', w: 120, h: 80 });
    for (const x of o.extras) defs.push({ id: x.id, kind: x.kind, label: x.label, color: x.color, w: x.kind === 'wood' ? 110 : 90, h: x.kind === 'wood' ? 22 : 60 });
    const { BX, BY, BW, BH } = this;
    defs.forEach((d, i) => {
      const x = BX + 20 + ((i * 47) % (BW - d.w - 30));
      const y = BY + 20 + ((i * 61) % (BH - d.h - 30));
      const g = svg('g', { filter: 'url(#shadow)', style: 'cursor:grab' }, this.board.layer);
      if (d.kind === 'booklet') {
        svg('rect', { width: d.w, height: d.h, rx: 6, fill: '#7FA7D9', stroke: '#4d77ad', 'stroke-width': 2 }, g);
        svg('rect', { x: 10, y: 14, width: d.w - 20, height: 34, rx: 4, fill: '#fff8' }, g);
        svg('text', { x: d.w / 2, y: 76, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 800, fill: '#fff' }, g).textContent = 'GUIDE';
      } else if (d.kind === 'sheet') {
        svg('rect', { width: d.w, height: d.h, fill: 'url(#kraft)', stroke: '#9d7a4c', 'stroke-width': 1.5 }, g);
        svg('rect', { x: 3, y: 3, width: d.w - 6, height: d.h - 6, fill: 'none', stroke: '#b38d5a', 'stroke-dasharray': '3 3' }, g);
      } else if (d.kind === 'wood') {
        svg('rect', { width: d.w, height: d.h / 2, y: d.h / 4, rx: 5, fill: '#C08A55', stroke: '#8f6235', 'stroke-width': 1.5 }, g);
      } else {
        svg('rect', { width: d.w, height: d.h, rx: 3, fill: d.color, stroke: '#0002', 'stroke-width': 1.5 }, g);
      }
      svg('text', { x: d.w / 2, y: d.h + 13, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, fill: '#fff', stroke: '#5b3f27', 'stroke-width': 3, 'paint-order': 'stroke' }, g).textContent = d.label;
      const it: Item = { ...d, g, x, y, placed: false };
      this.items.push(it);
      this.placeItem(it);
    });
    // slots
    const cols = 3, sw = 130, sh = 92;
    this.items.forEach((it, i) => {
      const cx = 25 + (i % cols) * (sw + 10), cy = 385 + Math.floor(i / cols) * (sh + 12);
      const el = svg('rect', { x: cx, y: cy, width: sw, height: sh, rx: 10, fill: '#fff2', stroke: '#6b4b2d', 'stroke-width': 2, 'stroke-dasharray': '5 5', opacity: 0 }, this.board.layer);
      this.board.layer.insertBefore(el, this.board.layer.children[1]);
      const label = svg('text', { x: cx + sw / 2, y: cy + sh - 8, 'text-anchor': 'middle', 'font-size': 11, fill: '#6b4b2d', opacity: 0 }, this.board.layer);
      label.textContent = it.kind === 'booklet' ? 'booklet' : it.kind === 'sheet' ? 'cardboard' : it.kind;
      this.board.layer.insertBefore(label, this.board.layer.children[2]);
      this.slots.push({ kind: it.kind, x: cx, y: cy, w: sw, h: sh, used: false, el });
      (el as any).label = label;
    });
  }

  private placeItem(it: Item): void {
    it.g.setAttribute('transform', `translate(${it.x} ${it.y})`);
  }

  private startExtract(): void {
    this.phase = 'extract';
    this.flapL.style.display = this.flapR.style.display = 'none';
    audio.play('rustle');
    this.ui.instruct('Move everything to its spot on the table');
    for (const s of this.slots) { s.el.setAttribute('opacity', '1'); (s.el as any).label.setAttribute('opacity', '1'); }
  }

  private dropItem(it: Item): void {
    const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
    let best: Slot | null = null, bd = 1e9;
    for (const s of this.slots) {
      if (s.used || s.kind !== it.kind) continue;
      const d = Math.hypot(s.x + s.w / 2 - cx, s.y + s.h / 2 - cy);
      if (d < bd) { bd = d; best = s; }
    }
    if (best && bd < 110) {
      best.used = true;
      it.placed = true;
      const tx = best.x + (best.w - it.w) / 2, ty = best.y + (best.h - it.h) / 2 - 6;
      it.g.animate([{ transform: `translate(${it.x}px, ${it.y}px)` }, { transform: `translate(${tx}px, ${ty}px)` }], { duration: 180, easing: 'ease-out' });
      it.x = tx; it.y = ty;
      this.placeItem(it);
      best.el.setAttribute('stroke', '#5aa469');
      best.el.setAttribute('stroke-dasharray', '');
      audio.play('snap');
      audio.haptic();
      if (this.items.every((x) => x.placed)) {
        this.ui.instruct('All set! Opening the booklet…');
        audio.play('chime');
        this.timer(() => this.finish(), 400);
      }
    } else if (it.y + it.h > 360) {
      this.ui.toast(`That spot is for something else`);
    }
  }

  async bot(b: Bot): Promise<void> {
    const c = (x: number, y: number) => this.board.toClient(x, y);
    const { BX, BY, BW, BH } = this;
    await b.drag([c(BX + BW / 2, BY - 4), c(BX + BW / 2, BY + BH + 4)]);
    await b.wait(100);
    await b.drag([c(BX + BW * 0.3, BY + BH / 2), c(BX - 120, BY + BH / 2)]);
    await b.drag([c(BX + BW * 0.7, BY + BH / 2), c(BX + BW + 120, BY + BH / 2)]);
    await b.wait(100);
    for (let guard = 0; guard < 20 && this.items.some((x) => !x.placed); guard++) {
      const kids = [...this.board.layer.children];
      const it = this.items.filter((x) => !x.placed).sort((a, z) => kids.indexOf(z.g) - kids.indexOf(a.g))[0];
      const slot = this.slots.find((s) => !s.used && s.kind === it.kind)!;
      await b.drag([c(it.x + it.w / 2, it.y + it.h / 2), c(slot.x + slot.w / 2, slot.y + slot.h / 2)]);
    }
  }
}
