// App: screen flow / state machine.
// HOME -> CUSTOMER -> UNBOX(+EXTRACT) -> BOOKLET -> data-driven steps -> REVEAL -> PACK -> DELIVER(+REWARD) -> NEXT
import * as THREE from 'three';
import type { OrderDef, StepDef } from './core/types.ts';
import { SaveManager, type OrderProgress, type Stage as StageId } from './core/save.ts';
import { audio } from './core/audio.ts';
import { UI, $, el } from './ui/ui.ts';
import { Workbench } from './three/workbench.ts';
import { OrderRuntime, buildFinished } from './three/orderRuntime.ts';
import { ghostMaterial } from './three/partObject.ts';
import type { Stage } from './stages/base.ts';
import { HomeScreen } from './stages/home.ts';
import { CustomerStage } from './stages/customer.ts';
import { UnboxStage } from './stages/unbox.ts';
import { Booklet } from './stages/booklet.ts';
import { NestStage } from './stages/nest.ts';
import { CutStage } from './stages/cut.ts';
import { PunchStage } from './stages/punch.ts';
import { FoldStage } from './stages/fold.ts';
import { GlueStage } from './stages/glue.ts';
import { AssembleStage } from './stages/assemble.ts';
import { PaintStage } from './stages/paint.ts';
import { SkinStage, DecalStage } from './stages/skin.ts';
import { RevealStage, PackStage, DeliverStage } from './stages/reveal.ts';

const FIXED_BEFORE: StageId[] = ['customer', 'unbox', 'booklet'];
const FIXED_AFTER: StageId[] = ['reveal', 'pack', 'deliver'];

export class App {
  readonly ui = new UI();
  readonly wb: Workbench;
  readonly save = new SaveManager();
  order: OrderDef | null = null;
  rt: OrderRuntime | null = null;
  prog: OrderProgress | null = null;
  stage: Stage | null = null;
  readonly booklet: Booklet;
  private previews = new Map<string, string>();

  constructor(readonly orders: OrderDef[]) {
    this.wb = new Workbench(this.ui.stage);
    this.ui.stage.insertBefore(this.wb.renderer.domElement, this.ui.overlay);
    this.booklet = new Booklet(this);
    this.wb.onFrame(() => (ghostMaterial.opacity = 0.32 + 0.16 * Math.sin(performance.now() / 260)));
    $('#btn-home').addEventListener('click', () => { audio.play('tap'); this.home(); });
    $('#btn-booklet').addEventListener('click', () => { audio.unlock(); if (this.order) this.booklet.open(); });
    const mute = $('#btn-mute');
    const sync = () => (mute.textContent = audio.muted ? '🔇' : '🔊');
    sync();
    mute.addEventListener('click', () => { audio.unlock(); audio.setMuted(!audio.muted); sync(); });
    window.addEventListener('pointerdown', () => audio.unlock(), { once: true });
    this.ui.stage.addEventListener('wheel', (e) => { if (this.wb.visible) { e.preventDefault(); this.wb.zoomBy(e.deltaY > 0 ? 1.08 : 0.92); } }, { passive: false });
  }

  preview(order: OrderDef): string {
    let url = this.previews.get(order.orderId);
    if (!url) {
      const rt = buildFinished(order);
      url = this.wb.thumbnail(rt.product, 256, { az: 0.9, el: 0.45 });
      rt.dispose();
      this.previews.set(order.orderId, url);
    }
    return url;
  }

  // ---------------------------------------------------------------- flow
  private setStage(s: Stage): void {
    this.stage?.exit();
    this.ui.clear();
    this.wb.clearStage();
    this.wb.setVisible(false);
    this.stage = s;
    (window as any).__cw = { app: this, stage: s };
    s.enter();
  }

  home(): void {
    this.stage?.exit();
    this.stage = null;
    this.booklet.close();
    this.ui.clear();
    this.ui.title('Cardboard Workshop');
    this.ui.progress(0);
    this.wb.clearStage();
    this.wb.setVisible(false);
    this.order = null;
    $('#btn-booklet').style.visibility = 'hidden';
    this.setStage(new HomeScreen(this));
  }

  play(orderId: string, fresh: boolean): void {
    const order = this.orders.find((o) => o.orderId === orderId)!;
    let prog = this.save.data.current;
    if (fresh || !prog || prog.orderId !== orderId) prog = this.save.startOrder(orderId);
    this.rt?.dispose();
    this.order = order;
    this.prog = prog;
    this.rt = new OrderRuntime(order, prog.results);
    this.rt.applyAll();
    $('#btn-booklet').style.visibility = 'visible';
    this.ui.title(`#${order.index} · ${order.title}`);
    this.run();
  }

  get position(): number {
    const p = this.prog!;
    const n = this.order!.steps.length;
    if (p.stage === 'step') return FIXED_BEFORE.length + p.stepIndex;
    const b = FIXED_BEFORE.indexOf(p.stage);
    if (b >= 0) return b;
    return FIXED_BEFORE.length + n + FIXED_AFTER.indexOf(p.stage);
  }

  get total(): number {
    return FIXED_BEFORE.length + this.order!.steps.length + FIXED_AFTER.length;
  }

  private setPosition(pos: number): void {
    const n = this.order!.steps.length;
    const p = this.prog!;
    if (pos < FIXED_BEFORE.length) { p.stage = FIXED_BEFORE[pos]; p.stepIndex = 0; }
    else if (pos < FIXED_BEFORE.length + n) { p.stage = 'step'; p.stepIndex = pos - FIXED_BEFORE.length; }
    else { p.stage = FIXED_AFTER[Math.min(FIXED_AFTER.length - 1, pos - FIXED_BEFORE.length - n)]; p.stepIndex = n; }
  }

  get currentStep(): StepDef | null {
    return this.prog?.stage === 'step' ? this.order!.steps[this.prog.stepIndex] : null;
  }

  run(): void {
    const p = this.prog!;
    this.ui.progress(this.position / this.total);
    let s: Stage;
    switch (p.stage) {
      case 'customer': s = new CustomerStage(this); break;
      case 'unbox': s = new UnboxStage(this); break;
      case 'booklet': s = this.booklet.asStage(); break;
      case 'reveal': s = new RevealStage(this); break;
      case 'pack': s = new PackStage(this); break;
      case 'deliver': s = new DeliverStage(this); break;
      default: s = this.stepStage(this.currentStep!);
    }
    this.setStage(s);
  }

  private stepStage(step: StepDef): Stage {
    switch (step.type) {
      case 'nest': return new NestStage(this, step);
      case 'cut': return new CutStage(this, step);
      case 'punch': return new PunchStage(this, step);
      case 'fold': return new FoldStage(this, step);
      case 'glue': return new GlueStage(this, step);
      case 'assemble': return new AssembleStage(this, step);
      case 'paint': return new PaintStage(this, step);
      case 'skin': return new SkinStage(this, step);
      case 'decal': return new DecalStage(this, step);
    }
  }

  /** Called by a stage when its gesture work is really complete: checkpoint + next stage. */
  advance(): void {
    if (!this.prog) return;
    this.setPosition(this.position + 1);
    this.save.save();
    // small breather so the completion feedback is visible
    const s = this.stage;
    setTimeout(() => { if (this.stage === s) this.run(); }, 450);
  }

  completeOrder(): number {
    const granted = this.save.grantReward(this.order!.orderId, this.order!.rewardCoins);
    this.save.data.current = null;
    this.save.save();
    return granted;
  }

  nextOrder(): OrderDef | null {
    const i = this.orders.indexOf(this.order!);
    return this.orders[i + 1] ?? null;
  }

  isUnlocked(o: OrderDef): boolean {
    const i = this.orders.indexOf(o);
    return i === 0 || this.save.data.completed.includes(this.orders[i - 1].orderId);
  }

  /** Bench presentation: put an object on the table, centred, sitting on y=0. */
  present(obj: THREE.Object3D, extra?: THREE.Object3D[]): THREE.Group {
    const holder = new THREE.Group();
    holder.add(obj);
    for (const e of extra ?? []) holder.add(e);
    this.wb.stageRoot.add(holder);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(holder);
    holder.position.set(-(box.min.x + box.max.x) / 2, -box.min.y + 0.0005, -(box.min.z + box.max.z) / 2);
    holder.updateMatrixWorld(true);
    return holder;
  }

  fatal(msg: string): void {
    document.body.append(el('div', { class: 'err' }, msg));
  }
}
