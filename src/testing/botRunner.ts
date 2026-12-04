// End-to-end playthrough driver (loaded only with ?bot). It does NOT call stage completion directly:
// every stage is driven with synthetic PointerEvents / button clicks through the real input handlers.
import type { App } from '../app.ts';
import { Bot } from '../stages/base.ts';
import { DeliverStage } from '../stages/reveal.ts';

export async function runBot(app: App): Promise<void> {
  const w = window as any;
  const log: string[] = (w.__botLog = []);
  const errors: string[] = (w.__botErrors = []);
  w.__botDone = false;
  const origErr = console.error;
  console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ')); origErr(...a); };
  window.addEventListener('error', (e) => errors.push(String(e.message)));
  const params = new URLSearchParams(location.search);
  const only = params.get('order');
  if (params.get('bot') !== 'resume') { app.save.resetAll(); app.home(); }
  const b = new Bot(Number(params.get('speed') ?? 6));
  const t0 = performance.now();
  await b.wait(300);
  let lastOrder = '';
  for (let i = 0; i < 600; i++) {
    const s = app.stage;
    if (!s) break;
    const name = `${s.constructor.name}${app.currentStep ? ':' + app.currentStep.id : ''}`;
    if (app.order && app.order.orderId !== lastOrder) { lastOrder = app.order.orderId; log.push(`=== ${lastOrder} @${Math.round((performance.now() - t0) / 1000)}s`); }
    log.push(name);
    try {
      await s.bot(b);
    } catch (e) {
      log.push(`ERROR in ${name}: ${(e as Error).message}`);
      break;
    }
    for (let k = 0; k < 120 && app.stage === s; k++) await b.wait(100);
    if (app.stage === s) {
      if (s instanceof DeliverStage) {
        const next = document.querySelector('[aria-label="next order"]') as HTMLElement | null;
        if (next && !only) { next.click(); await b.wait(300); continue; }
        log.push(`DONE coins=${app.save.data.coins} completed=${app.save.data.completed.join(',')}`);
        break;
      }
      log.push(`STUCK at ${name}`);
      break;
    }
  }
  log.push(`elapsed ${Math.round((performance.now() - t0) / 1000)}s, console errors: ${errors.length}`);
  w.__botDone = true;
}
