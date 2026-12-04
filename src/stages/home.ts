import { Stage, type Bot } from './base.ts';
import { el } from '../ui/ui.ts';
import { audio } from '../core/audio.ts';
import type { OrderDef } from '../core/types.ts';

export function avatarSvg(o: OrderDef, size = 120): string {
  const a = o.customer.avatar;
  const hair =
    a.hairStyle === 'bun'
      ? `<circle cx="60" cy="22" r="14" fill="${a.hair}"/><path d="M28 52 Q30 24 60 24 Q90 24 92 52 Q80 38 60 38 Q40 38 28 52Z" fill="${a.hair}"/>`
      : a.hairStyle === 'cap'
        ? `<path d="M28 48 Q30 20 60 20 Q90 20 92 48Z" fill="#E2734E"/><rect x="58" y="42" width="44" height="7" rx="3" fill="#C45B3A"/>`
        : `<path d="M26 56 Q24 22 60 22 Q96 22 94 56 Q86 34 60 36 Q34 34 26 56Z" fill="${a.hair}"/>`;
  return `<svg viewBox="0 0 120 130" width="${size}" height="${size * 1.08}" xmlns="http://www.w3.org/2000/svg">
    <path d="M18 130 Q20 92 60 90 Q100 92 102 130Z" fill="${a.shirt}"/>
    <rect x="52" y="78" width="16" height="16" rx="6" fill="${a.skin}"/>
    <ellipse cx="60" cy="55" rx="32" ry="34" fill="${a.skin}"/>
    ${hair}
    <circle cx="48" cy="58" r="3.6" fill="#3a2a20"/><circle cx="72" cy="58" r="3.6" fill="#3a2a20"/>
    <circle cx="42" cy="68" r="5" fill="#f19a8f" opacity=".45"/><circle cx="78" cy="68" r="5" fill="#f19a8f" opacity=".45"/>
    <path class="mouth" d="M50 72 Q60 80 70 72" stroke="#3a2a20" stroke-width="3" fill="none" stroke-linecap="round"/>
  </svg>`;
}

export class HomeScreen extends Stage {
  enter(): void {
    const d = this.app.save.data;
    const cur = d.current ? this.app.orders.find((o) => o.orderId === d.current!.orderId) : null;
    const next = this.app.orders.find((o) => !d.completed.includes(o.orderId)) ?? this.app.orders[this.app.orders.length - 1];
    const playTarget = cur ?? next;
    const cards = this.app.orders.map((o) => {
      const unlocked = this.app.isUnlocked(o);
      const done = d.completed.includes(o.orderId);
      const card = el('div', { class: `order-card ${unlocked ? '' : 'locked'}`, 'data-order': o.orderId },
        el('img', { src: this.app.preview(o), alt: o.title }),
        el('div', { class: 'meta' }, el('b', {}, `#${o.index} ${o.title}`), el('small', {}, done ? `✓ Delivered · ${o.rewardCoins} coins` : unlocked ? `${o.customer.name} · ${o.rewardCoins} coins` : '🔒 Finish the previous order')),
      );
      if (unlocked) card.append(this.ui.btn(cur?.orderId === o.orderId ? 'Resume' : done ? 'Replay' : 'Play', () => { audio.play('tap'); this.app.play(o.orderId, cur?.orderId !== o.orderId); }, done && cur?.orderId !== o.orderId ? 'small' : 'small primary'));
      return card;
    });
    const home = el('div', { class: 'home' },
      el('h1', {}, 'Cardboard', el('br'), 'Workshop DIY'),
      el('div', { class: 'sub' }, 'Cut · fold · glue · paint · deliver'),
      el('div', { class: 'coins' }, `🪙 ${d.coins}`),
      this.ui.btn(cur ? `▶ Continue: ${cur.title}` : `▶ Play: ${playTarget.title}`, () => { audio.unlock(); audio.play('tap'); this.app.play(playTarget.orderId, !cur); }, 'primary', 'play'),
      ...cards,
      this.ui.btn('Reset progress', () => { if (confirm('Erase all progress and coins?')) { this.app.save.resetAll(); this.app.home(); } }, 'small'),
    );
    this.ui.overlay.append(home);
  }

  async bot(b: Bot): Promise<void> {
    await b.click(document.querySelector('[aria-label="play"]'));
  }
}
