// Instruction booklet: 4 swipeable pages. Opens as a stage after unboxing and can be reopened any time
// (top 📖 button) without resetting the current stage.
import { Stage, type Bot } from './base.ts';
import type { App } from '../app.ts';
import { el } from '../ui/ui.ts';
import { audio } from '../core/audio.ts';
import { explodedProduct } from '../three/orderRuntime.ts';
import { nestShape, polygonPath, bbox } from '../core/geom.ts';
import { drawPattern, iconDataUrl } from '../three/textures.ts';

export class Booklet {
  private page = 0;
  private onClose: (() => void) | null = null;
  private exploded = new Map<string, string>();
  constructor(private app: App) {}

  close(): void {
    this.app.ui.modal.classList.add('hidden');
    this.app.ui.modal.replaceChildren();
  }

  open(onClose?: () => void, closeLabel = 'Close'): void {
    const o = this.app.order!;
    this.onClose = onClose ?? null;
    this.page = 0;
    const modal = this.app.ui.modal;
    modal.replaceChildren();
    modal.classList.remove('hidden');
    let ex = this.exploded.get(o.orderId);
    if (!ex) {
      ex = this.app.wb.thumbnail(explodedProduct(o), 320, { az: 0.8, el: 0.5 });
      this.exploded.set(o.orderId, ex);
    }
    const sil = (() => {
      const shapes = new Map<string, { d: string; w: number; h: number; n: number; label: string }>();
      for (const p of o.parts.filter((x) => x.nested)) {
        const s = shapes.get(p.shapeId);
        if (s) { s.n++; continue; }
        const ns = nestShape(p.contour).outline;
        const b = bbox(ns);
        shapes.set(p.shapeId, { d: polygonPath(ns), w: b.w, h: b.h, n: 1, label: p.label.replace(/ \d.*$/, '') });
      }
      return [...shapes.values()].map((s) => {
        const pad = 6;
        return el('div', { style: { display: 'inline-flex', flexDirection: 'column', alignItems: 'center', width: '31%', margin: '1%', fontSize: '11px' } },
          el('div', { html: `<svg class="sil" viewBox="${-pad} ${-pad} ${s.w + pad * 2} ${s.h + pad * 2}" style="height:58px"><path d="${s.d}" fill="#C9A36B" stroke="#6b4b2d" stroke-width="1.2" stroke-dasharray="4 3"/></svg>` }),
          `${s.label} ×${s.n}`);
      });
    })();
    const zoneSw = o.decorationZones.map((z) => el('div', {}, el('i', { style: { background: z.color } }), `${z.label}: paint`));
    const skinSw = o.skins.map((s) => {
      const c = document.createElement('canvas');
      c.width = 92; c.height = 92;
      drawPattern(c.getContext('2d')!, 92, 92, s.color, s.pattern, s.patternColor);
      return el('div', {}, el('i', { style: { backgroundImage: `url(${c.toDataURL()})` } }), s.label);
    });
    const decSw = o.decals.map((d) => el('div', {}, el('i', { style: { backgroundImage: `url(${iconDataUrl(d.icon, d.color)})`, backgroundColor: '#e9d9c1' } }), d.label));
    const pages = [
      el('div', { class: 'bpage' }, el('div', { class: 'pg' }, 'PAGE 1 · THE ORDER'), el('h3', {}, o.title), el('img', { class: 'hero', src: this.app.preview(o) }), el('p', {}, `“${o.customer.request}” — ${o.customer.name}`)),
      el('div', { class: 'bpage' }, el('div', { class: 'pg' }, 'PAGE 2 · CUT LIST'), el('h3', {}, 'Parts to cut'),
        el('p', {}, `Materials: ${o.sheets.map((s) => `${s.label} (${s.width}×${s.height})`).join(', ')}${o.extras.length ? ', ' + o.extras.map((x) => x.label).join(', ') : ''}.`),
        el('div', {}, ...sil), el('p', {}, 'Tip: fit every part on the sheet without overlaps. Rotate pieces to save space.')),
      el('div', { class: 'bpage' }, el('div', { class: 'pg' }, 'PAGE 3 · ASSEMBLY'), el('h3', {}, 'How it goes together'), el('img', { class: 'hero', src: ex }),
        el('ol', { class: 'steps-list' }, ...o.steps.map((s) => el('li', {}, s.title)))),
      el('div', { class: 'bpage' }, el('div', { class: 'pg' }, 'PAGE 4 · COLOURS'), el('h3', {}, 'Colours & patterns'), el('div', { class: 'swatches' }, ...zoneSw, ...skinSw, ...decSw),
        el('p', {}, 'Match the colours the customer asked for. You can always repaint.')),
    ];
    const strip = el('div', { class: 'booklet-pages' }, ...pages);
    const view = el('div', { class: 'booklet-view' }, strip);
    const dots = el('div', { class: 'dots' }, ...pages.map(() => el('span')));
    const prev = this.app.ui.btn('‹', () => go(this.page - 1), 'small', 'previous page');
    const next = this.app.ui.btn('›', () => go(this.page + 1), 'small', 'next page');
    const close = this.app.ui.btn(closeLabel, () => { audio.play('tap'); this.close(); this.onClose?.(); }, onClose ? 'primary' : '', 'close booklet');
    const go = (i: number) => {
      this.page = Math.max(0, Math.min(pages.length - 1, i));
      strip.style.transform = `translateX(-${this.page * 100}%)`;
      [...dots.children].forEach((d, k) => d.classList.toggle('on', k === this.page));
      audio.play('rustle', 120);
    };
    let sx = 0, sy = 0;
    view.addEventListener('pointerdown', (e) => { sx = e.clientX; sy = e.clientY; });
    view.addEventListener('pointerup', (e) => {
      const dx = e.clientX - sx;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - sy)) go(this.page + (dx < 0 ? 1 : -1));
    });
    modal.append(el('div', { class: 'booklet' }, view, el('div', { class: 'booklet-foot' }, prev, dots, next, close)));
    go(0);
  }

  get pageIndex(): number { return this.page; }

  asStage(): Stage {
    const booklet = this;
    return new (class extends Stage {
      enter(): void {
        this.ui.instruct('Read the booklet — swipe through the pages');
        booklet.open(() => this.finish(), 'Start crafting ▶');
        this.own(() => booklet.close());
      }
      async bot(b: Bot): Promise<void> {
        const view = document.querySelector('.booklet-view')!;
        const c = b.center(view);
        for (let i = 0; i < 3; i++) await b.drag([{ x: c.x + 100, y: c.y }, { x: c.x - 100, y: c.y }]);
        await b.click(document.querySelector('[aria-label="close booklet"]'));
      }
    })(this.app);
  }
}
