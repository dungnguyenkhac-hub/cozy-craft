// SVG board helper for top-down 2D stages (unbox, nest, cut, punch): coordinate conversion + defs.
import { svg } from './ui.ts';
import type { Vec2 } from '../core/types.ts';
import { fibreDataUrl } from '../three/textures.ts';

export class Board {
  readonly root: SVGSVGElement;
  readonly defs: SVGDefsElement;
  readonly layer: SVGGElement;

  constructor(parent: HTMLElement, public vb: { x: number; y: number; w: number; h: number }) {
    this.root = svg('svg', { class: 'board', viewBox: `${vb.x} ${vb.y} ${vb.w} ${vb.h}`, preserveAspectRatio: 'xMidYMid meet' });
    parent.appendChild(this.root);
    this.defs = svg('defs', {}, this.root);
    this.layer = svg('g', {}, this.root);
    const kraft = svg('pattern', { id: 'kraft', patternUnits: 'userSpaceOnUse', width: 60, height: 60 }, this.defs);
    svg('image', { href: fibreDataUrl('#C9A36B', 120, 120), width: 60, height: 60 }, kraft);
    const kraftThin = svg('pattern', { id: 'kraftThin', patternUnits: 'userSpaceOnUse', width: 60, height: 60 }, this.defs);
    svg('image', { href: fibreDataUrl('#D8B98A', 120, 120), width: 60, height: 60 }, kraftThin);
    const f = svg('filter', { id: 'shadow', x: '-20%', y: '-20%', width: '140%', height: '140%' }, this.defs);
    svg('feDropShadow', { dx: 0, dy: 1.5, stdDeviation: 1.6, 'flood-opacity': 0.35 }, f);
    const g = svg('filter', { id: 'glow', x: '-30%', y: '-30%', width: '160%', height: '160%' }, this.defs);
    svg('feGaussianBlur', { stdDeviation: 2.2, result: 'b' }, g);
    const m = svg('feMerge', {}, g);
    svg('feMergeNode', { in: 'b' }, m);
    svg('feMergeNode', { in: 'SourceGraphic' }, m);
  }

  setViewBox(vb: { x: number; y: number; w: number; h: number }): void {
    this.vb = vb;
    this.root.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  }

  toLocal(clientX: number, clientY: number, g: SVGGraphicsElement = this.layer): Vec2 {
    const m = g.getScreenCTM();
    if (!m) return [0, 0];
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return [p.x, p.y];
  }

  toClient(x: number, y: number, g: SVGGraphicsElement = this.layer): { x: number; y: number } {
    const m = g.getScreenCTM()!;
    const p = new DOMPoint(x, y).matrixTransform(m);
    return { x: p.x, y: p.y };
  }

  /** Board units per CSS pixel (for converting pixel tolerances). */
  unitsPerPx(g: SVGGraphicsElement = this.layer): number {
    const m = g.getScreenCTM();
    return m ? 1 / Math.hypot(m.a, m.b) : 1;
  }
}
