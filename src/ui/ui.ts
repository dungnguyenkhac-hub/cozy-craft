// Small DOM helpers for the HUD (top bar, instruction, overlay, bottom tools, toasts, confetti).
export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, ...kids: (Node | string | null | undefined)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, String(v));
  }
  for (const k of kids) if (k !== null && k !== undefined) e.append(k);
  return e;
}

const SVGNS = 'http://www.w3.org/2000/svg';
export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, parent?: Element): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

export class UI {
  readonly stage = $('#stage');
  readonly overlay = $('#overlay');
  readonly tools = $('#tools');
  readonly modal = $('#modal');
  private toastEl = $('#toast');
  private toastTimer = 0;

  title(t: string): void { $('#order-title').textContent = t; }
  progress(f: number): void { $('#progress-fill').style.width = `${Math.round(Math.max(0, Math.min(1, f)) * 100)}%`; }
  instruct(t: string): void { $('#instruction').textContent = t; }

  clear(): void {
    this.overlay.replaceChildren();
    this.tools.replaceChildren();
    this.instruct('');
  }

  toast(msg: string, ms = 1800): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  btn(label: string, onClick: () => void, cls = '', aria?: string): HTMLButtonElement {
    const b = el('button', { class: `btn ${cls}`, 'aria-label': aria ?? (label.replace(/[^\w\s]/g, '').trim() || undefined) }, label);
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return b;
  }

  row(...kids: HTMLElement[]): HTMLDivElement {
    return el('div', { class: 'row' }, ...kids);
  }

  meter(): { root: HTMLDivElement; set: (f: number) => void } {
    const fill = el('div');
    const root = el('div', { class: 'meter' }, fill);
    return { root, set: (f) => (fill.style.width = `${Math.round(Math.min(1, f) * 100)}%`) };
  }

  confetti(n = 60): void {
    const colors = ['#F3B6C8', '#F5C542', '#A8D8C8', '#9DB8E8', '#E2734E', '#fff'];
    const w = this.stage.clientWidth;
    for (let i = 0; i < n; i++) {
      const c = el('div', { class: 'confetti' });
      c.style.left = `${Math.random() * w}px`;
      c.style.background = colors[i % colors.length];
      this.stage.appendChild(c);
      const dur = 1400 + Math.random() * 1200;
      c.animate(
        [
          { transform: `translate(0,0) rotate(0deg)` },
          { transform: `translate(${(Math.random() - 0.5) * 120}px, ${this.stage.clientHeight + 30}px) rotate(${Math.random() * 720}deg)` },
        ],
        { duration: dur, delay: Math.random() * 300, easing: 'cubic-bezier(.2,.6,.4,1)' },
      ).onfinish = () => c.remove();
    }
  }
}
