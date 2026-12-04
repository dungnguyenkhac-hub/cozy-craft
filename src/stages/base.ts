// Common module interface: enter() -> gestures -> finish() (reports real completion) -> exit() cleans up.
import type { App } from '../app.ts';
import { audio } from '../core/audio.ts';

export interface DragHandlers {
  down?: (e: PointerEvent) => boolean | void; // return false to ignore this press
  move?: (e: PointerEvent, dx: number, dy: number) => void;
  up?: (e: PointerEvent) => void;
}

export abstract class Stage {
  private disposers: (() => void)[] = [];
  private finished = false;
  protected active = true;

  constructor(protected app: App) {}
  get ui() { return this.app.ui; }
  get wb() { return this.app.wb; }
  get rt() { return this.app.rt!; }
  get order() { return this.app.order!; }

  abstract enter(): void;

  exit(): void {
    this.active = false;
    for (const d of this.disposers.splice(0)) d();
  }

  protected own(dispose: () => void): void {
    this.disposers.push(dispose);
  }

  protected listen<K extends keyof WindowEventMap>(target: EventTarget, type: K | string, fn: (e: any) => void, opts?: AddEventListenerOptions): void {
    target.addEventListener(type, fn, opts);
    this.disposers.push(() => target.removeEventListener(type, fn, opts));
  }

  protected frame(fn: (dt: number) => void): void {
    this.disposers.push(this.wb.onFrame(fn));
  }

  protected timer(fn: () => void, ms: number, repeat = false): void {
    const id = repeat ? window.setInterval(fn, ms) : window.setTimeout(fn, ms);
    this.disposers.push(() => (repeat ? clearInterval(id) : clearTimeout(id)));
  }

  /** Pointer drag on an element; move/up are tracked on window so touch + mouse + synthetic events all work. */
  protected drag(target: EventTarget, h: DragHandlers): void {
    this.listen(target, 'pointerdown', (e: PointerEvent) => {
      if (!this.active || (e.button !== undefined && e.button > 0)) return;
      audio.unlock();
      if (h.down && h.down(e) === false) return;
      e.preventDefault();
      const id = e.pointerId;
      let lx = e.clientX, ly = e.clientY;
      const mv = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        const dx = ev.clientX - lx, dy = ev.clientY - ly;
        lx = ev.clientX; ly = ev.clientY;
        h.move?.(ev, dx, dy);
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        window.removeEventListener('pointermove', mv);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        if (this.active) h.up?.(ev);
      };
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      this.disposers.push(() => {
        window.removeEventListener('pointermove', mv);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
      });
    });
  }

  protected finish(): void {
    if (this.finished || !this.active) return;
    this.finished = true;
    this.app.advance();
  }

  /** Test driver: performs the stage with real (synthetic) pointer gestures. */
  async bot(_b: Bot): Promise<void> {}
}

/** Dispatches PointerEvents at client coordinates, exercising the real input handlers. */
export class Bot {
  private id = 100;
  constructor(public stepMs = 8) {}
  wait(ms: number) { return new Promise((r) => setTimeout(r, ms)); }
  private fire(type: string, x: number, y: number, id: number, target?: Element | null) {
    const t = target ?? document.elementFromPoint(x, y) ?? document.body;
    t.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: id, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerType: 'touch' }));
  }
  async drag(pts: { x: number; y: number }[], opts: { hold?: number; step?: number } = {}) {
    const id = ++this.id;
    const dense: { x: number; y: number }[] = [];
    const step = opts.step ?? 6;
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) { dense.push(pts[0]); continue; }
      const a = pts[i - 1], b = pts[i];
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
      for (let k = 1; k <= n; k++) dense.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    }
    this.fire('pointerdown', dense[0].x, dense[0].y, id);
    if (opts.hold) await this.wait(opts.hold);
    for (let i = 1; i < dense.length; i++) {
      this.fire('pointermove', dense[i].x, dense[i].y, id);
      if (i % 4 === 0) await this.wait(this.stepMs);
    }
    const l = dense[dense.length - 1];
    this.fire('pointerup', l.x, l.y, id);
    await this.wait(30);
  }
  async tap(x: number, y: number) {
    await this.drag([{ x, y }, { x: x + 1, y }]);
  }
  async click(el: Element | null) {
    if (!el) throw new Error('bot: missing element');
    (el as HTMLElement).click();
    await this.wait(60);
  }
  center(el: Element): { x: number; y: number } {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
}
