import { Stage, type Bot } from './base.ts';
import { el } from '../ui/ui.ts';
import { audio } from '../core/audio.ts';
import { avatarSvg } from './home.ts';

export function parcelSvg(w = 150): string {
  return `<svg viewBox="0 0 150 110" width="${w}" xmlns="http://www.w3.org/2000/svg">
    <path d="M10 30 L75 8 L140 30 L140 92 L75 106 L10 92Z" fill="#C9A36B"/>
    <path d="M10 30 L75 52 L140 30 L75 8Z" fill="#D9B784"/>
    <path d="M75 52 L75 106" stroke="#A8824F" stroke-width="2"/>
    <path d="M42 19 L108 41" stroke="#E9DCC0" stroke-width="10" opacity=".9"/>
    <path d="M10 30 L75 52 L140 30" stroke="#A8824F" stroke-width="2" fill="none"/>
    <text x="38" y="84" font-size="11" font-weight="800" fill="#7a5a36" font-family="sans-serif">FRAGILE ✂</text>
  </svg>`;
}

export class CustomerStage extends Stage {
  private parcel!: HTMLDivElement;
  enter(): void {
    const o = this.order;
    this.ui.instruct('A customer is here! Drag the parcel onto your bench.');
    const parcel = el('div', { class: 'parcel', html: parcelSvg(150), style: { cursor: 'grab', touchAction: 'none', transition: 'transform .3s' } });
    this.parcel = parcel;
    const box = el('div', { class: 'customer' },
      el('div', { html: avatarSvg(o, 110) }),
      el('div', { class: 'bubble' }, `${o.customer.name}: “${o.customer.request}”`),
      el('div', { class: 'wish row' }, el('img', { src: this.app.preview(o), alt: 'wanted item' })),
      parcel,
    );
    this.ui.overlay.append(box);
    let sy = 0, moved = 0;
    this.drag(parcel, {
      down: (e) => { sy = e.clientY; moved = 0; parcel.style.transition = 'none'; },
      move: (e) => { moved = e.clientY - sy; parcel.style.transform = `translateY(${Math.max(-20, moved)}px)`; },
      up: () => {
        parcel.style.transition = 'transform .3s';
        if (moved > 40 || Math.abs(moved) < 6) {
          audio.play('whoosh');
          parcel.style.transform = 'translateY(400px) scale(1.3)';
          this.timer(() => this.finish(), 300);
        } else parcel.style.transform = '';
      },
    });
  }
  async bot(b: Bot): Promise<void> {
    const c = b.center(this.parcel);
    await b.drag([c, { x: c.x, y: c.y + 120 }]);
  }
}
