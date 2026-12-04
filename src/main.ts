import './styles.css';
import { validateOrder, OrderValidationError } from './core/schema.ts';
import type { OrderDef } from './core/types.ts';
import { App } from './app.ts';

const modules = import.meta.glob('./data/orders/*.json', { eager: true, import: 'default' });

function boot(): void {
  const orders: OrderDef[] = [];
  const errors: string[] = [];
  for (const [path, raw] of Object.entries(modules)) {
    try {
      orders.push(validateOrder(raw));
    } catch (e) {
      errors.push(`${path}\n${e instanceof OrderValidationError ? e.message : String(e)}`);
    }
  }
  if (errors.length) {
    // Never silently skip broken content.
    const d = document.createElement('div');
    d.className = 'err';
    d.textContent = `Content validation failed:\n\n${errors.join('\n\n')}`;
    document.body.append(d);
    console.error(errors.join('\n'));
    return;
  }
  orders.sort((a, b) => a.index - b.index);
  const app = new App(orders);
  app.home();
  if (new URLSearchParams(location.search).has('bot')) {
    void import('./testing/botRunner.ts').then((m) => m.runBot(app));
  }
}

boot();
