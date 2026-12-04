// REVEAL (functional gesture: spin rotor / roll wheels / pop lid) -> PACK (drop into box, fold flaps)
// -> DELIVER (hand to customer, coins once per unique order) -> REWARD / NEXT ORDER.
import * as THREE from 'three';
import { Stage3D } from './stage3d.ts';
import { Stage, type Bot } from './base.ts';
import { el } from '../ui/ui.ts';
import { audio } from '../core/audio.ts';
import { ease } from '../three/workbench.ts';
import { drawFibres, edgeTexture } from '../three/textures.ts';
import { avatarSvg } from './home.ts';
import { parcelSvg } from './customer.ts';

export class RevealStage extends Stage3D {
  private amount = 0;
  private spinVel = 0;
  private rolled = 0;
  private packBtn!: HTMLButtonElement;
  private goal = 1;

  enter(): void {
    const o = this.order;
    this.rt.applyAll();
    const holder = this.show(this.rt.product, [], { el: 0.32, fill: 1.5 });
    void holder;
    this.ui.confetti(70);
    audio.play('chime');
    const g = o.reveal.gesture;
    this.ui.instruct(g === 'spin' ? 'Ta-da! Swipe sideways to spin the rotors' : g === 'roll' ? 'Ta-da! Drag left/right to roll the car' : 'Ta-da! Tap the box to pop the lid');
    this.packBtn = this.ui.btn('📦 Pack it', () => this.finish(), 'primary', 'pack it');
    this.packBtn.disabled = true;
    this.ui.tools.append(this.orbitRow(this.packBtn), el('div', { class: 'hint-label' }, `${o.customer.name} is waiting for the ${o.title.toLowerCase()}`));
    let autoAz = this.wb.orbit.az;
    this.frame((dt) => {
      autoAz += dt * 0.25;
      if (!this.dragging) this.wb.setOrbit({ az: autoAz });
      if (this.spinVel) {
        for (const gid of o.reveal.spinGroups) {
          const grp = this.rt.group(gid);
          this.rt.containers.get(gid)!.rotateOnAxis(new THREE.Vector3(...grp.spin!.axis), this.spinVel * dt);
        }
        this.spinVel *= Math.pow(0.6, dt);
        if (Math.abs(this.spinVel) < 0.05) this.spinVel = 0;
      }
    });
    let lastX = 0;
    this.route({
      down: (e) => {
        lastX = e.clientX;
        this.dragging = true;
        if (g === 'lid') {
          const lid = this.rt.containers.get('lid');
          if (lid && this.wb.pick(e.clientX, e.clientY, [this.rt.product]).length) {
            const y0 = lid.position.y;
            audio.play('pop');
            void this.wb.tween(600, (t) => (lid.position.y = y0 + Math.sin(t * Math.PI) * 0.03)).then(() => (lid.position.y = y0));
            this.bump(0.34);
          }
        }
        return true;
      },
      move: (e) => {
        const dx = e.clientX - lastX;
        lastX = e.clientX;
        if (g === 'spin') {
          this.spinVel = THREE.MathUtils.clamp(this.spinVel + dx * 0.25, -40, 40);
          this.bump(Math.abs(dx) / 600);
          if (Math.abs(dx) > 3) audio.play('whoosh', 250);
        } else if (g === 'roll') {
          const dist = dx * 0.0004;
          this.rt.product.position.x += dist;
          this.rt.product.position.x = THREE.MathUtils.clamp(this.rt.product.position.x, -0.08, 0.08);
          for (const gid of o.reveal.wheelGroups) this.rt.containers.get(gid)!.rotateZ(-dist / o.reveal.wheelRadius);
          this.rolled += Math.abs(dist);
          this.bump(Math.abs(dist) / 0.15);
        }
      },
      up: () => { this.dragging = false; },
    });
  }
  private dragging = false;

  private bump(f: number): void {
    this.amount += f;
    if (this.amount >= this.goal && this.packBtn.disabled) {
      this.packBtn.disabled = false;
      audio.play('coins');
      this.ui.toast('It works! Time to pack it.');
    }
  }

  exit(): void {
    // restore authoritative transforms (spin/roll were visual only)
    for (const ref of this.rt.results.placed) if (ref.startsWith('g:')) this.rt.placeRef(ref, false);
    this.rt.product.position.set(0, 0, 0);
    super.exit();
  }

  async bot(b: Bot): Promise<void> {
    const r = this.ui.stage.getBoundingClientRect();
    const cy = r.top + r.height / 2;
    for (let i = 0; i < 4 && this.packBtn.disabled; i++) {
      if (this.order.reveal.gesture === 'lid') {
        const c = this.clientOf(this.rt.product);
        await b.tap(c.x, c.y);
        await b.wait(650);
      } else {
        await b.drag([{ x: r.left + r.width * 0.2, y: cy }, { x: r.left + r.width * 0.8, y: cy }, { x: r.left + r.width * 0.2, y: cy }]);
      }
    }
    await b.wait(300);
    await b.click(this.packBtn);
  }
}

function kraftMat(): THREE.MeshStandardMaterial[] {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  drawFibres(c.getContext('2d')!, 128, 128, '#C9A36B');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const face = new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 });
  const edge = new THREE.MeshStandardMaterial({ map: edgeTexture('#C9A36B'), roughness: 0.9 });
  return [edge, edge, face, face, edge, edge];
}

export class PackStage extends Stage3D {
  private box!: THREE.Group;
  private flaps: THREE.Group[] = [];
  private closed = 0;
  private phase: 'drop' | 'flaps' = 'drop';
  private inside = new THREE.Vector3();

  enter(): void {
    this.rt.applyAll();
    const product = this.rt.product;
    product.position.set(0, 0, 0);
    product.quaternion.identity();
    const pb = new THREE.Box3().setFromObject(product);
    const size = pb.getSize(new THREE.Vector3()).addScalar(0.016);
    const t = 0.002;
    const mats = kraftMat();
    const box = new THREE.Group();
    const add = (w: number, h: number, d: number, x: number, y: number, z: number, parent: THREE.Object3D = box) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats);
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true;
      parent.add(m);
      return m;
    };
    add(size.x, t, size.z, 0, t / 2, 0);
    add(size.x, size.y, t, 0, size.y / 2, size.z / 2);
    add(size.x, size.y, t, 0, size.y / 2, -size.z / 2);
    add(t, size.y, size.z, size.x / 2, size.y / 2, 0);
    add(t, size.y, size.z, -size.x / 2, size.y / 2, 0);
    // flaps hinged on the long walls (z) then the short walls (x)
    const mkFlap = (axis: 'x' | 'z', sign: number) => {
      const pivot = new THREE.Group();
      if (axis === 'z') {
        pivot.position.set(0, size.y, (sign * size.z) / 2);
        add(size.x, t, size.z / 2, 0, 0, (-sign * size.z) / 4, pivot);
        pivot.userData = { axis: new THREE.Vector3(1, 0, 0), open: sign * 2.1, closed: 0 };
      } else {
        pivot.position.set((sign * size.x) / 2, size.y + t, 0);
        add(size.x / 2, t, size.z, (-sign * size.x) / 4, 0, 0, pivot);
        pivot.userData = { axis: new THREE.Vector3(0, 0, 1), open: -sign * 2.1, closed: 0 };
      }
      pivot.quaternion.setFromAxisAngle(pivot.userData.axis, pivot.userData.open);
      box.add(pivot);
      return pivot;
    };
    this.flaps = [mkFlap('x', 1), mkFlap('x', -1), mkFlap('z', 1), mkFlap('z', -1)];
    this.box = box;
    const span = Math.max(size.x, size.z) * 0.75 + 0.02;
    box.position.set(span, 0, 0);
    product.position.set(-span, -pb.min.y, 0);
    const root = new THREE.Group();
    root.add(product, box);
    this.wb.stageRoot.add(root);
    this.holder = root;
    this.wb.setVisible(true);
    this.wb.frame(root, { az: 0, el: 0.75, fill: 1.1 });
    this.inside.set(span - (pb.min.x + pb.max.x) / 2, -pb.min.y + t, -(pb.min.z + pb.max.z) / 2);
    this.ui.instruct('Drag the finished piece into the delivery box');
    this.ui.tools.append(el('div', { class: 'hint-label' }, 'Gently does it…'));
    let grabbed = false;
    let start = new THREE.Vector3();
    let anchor = new THREE.Vector3();
    let lastY = 0, swipe = 0;
    this.route({
      down: (e) => {
        if (this.phase === 'drop') {
          if (!this.wb.pick(e.clientX, e.clientY, [product]).length) return false;
          grabbed = true;
          start = product.position.clone();
          anchor = this.wb.pointOnViewPlane(e.clientX, e.clientY, new THREE.Box3().setFromObject(product).getCenter(new THREE.Vector3()));
          audio.play('rustle');
          return true;
        }
        lastY = e.clientY;
        swipe = 0;
        return true;
      },
      move: (e) => {
        if (this.phase === 'drop' && grabbed) {
          const p = this.wb.pointOnViewPlane(e.clientX, e.clientY, anchor);
          product.position.copy(start.clone().add(p.sub(anchor)));
          product.position.y = Math.max(product.position.y, start.y + 0.01);
        } else if (this.phase === 'flaps') {
          swipe += e.clientY - lastY;
          lastY = e.clientY;
        }
      },
      up: () => {
        if (this.phase === 'drop' && grabbed) {
          grabbed = false;
          const d = new THREE.Vector2(product.position.x - this.inside.x, product.position.z - this.inside.z).length();
          const from = product.position.clone();
          if (d < span * 0.8) {
            void this.wb.tween(350, (t) => product.position.lerpVectors(from, this.inside, ease.outCubic(t))).then(() => {
              audio.play('snap');
              this.phase = 'flaps';
              this.ui.instruct('Swipe down to fold the flaps closed');
              this.wb.frame(box, { az: 0, el: 0.9, fill: 1.4 });
            });
          } else {
            void this.wb.tween(250, (t) => product.position.lerpVectors(from, start, ease.outCubic(t)));
          }
        } else if (this.phase === 'flaps' && swipe > 40 * this.wb.uiScale) {
          this.closePair();
        }
      },
    });
  }

  private closePair(): void {
    const pair = this.flaps.slice(this.closed * 2, this.closed * 2 + 2);
    this.closed++;
    audio.play('fold');
    audio.haptic(8);
    for (const f of pair) {
      const { axis, open, closed } = f.userData;
      void this.wb.tween(320, (t) => f.quaternion.setFromAxisAngle(axis, open + (closed - open) * ease.outBack(t)));
    }
    if (this.closed >= 2) {
      this.ui.instruct('Packed and ready!');
      audio.play('chime');
      this.timer(() => this.finish(), 600);
    }
  }

  async bot(b: Bot): Promise<void> {
    await b.wait(800);
    const from = this.clientOf(this.rt.product);
    const to = this.clientOf(this.box);
    await b.drag([from, { x: (from.x + to.x) / 2, y: from.y - 30 }, to]);
    await b.wait(900);
    const r = this.ui.stage.getBoundingClientRect();
    for (let i = 0; i < 2; i++) {
      await b.drag([{ x: r.left + r.width / 2, y: r.top + r.height * 0.3 }, { x: r.left + r.width / 2, y: r.top + r.height * 0.75 }]);
      await b.wait(400);
    }
  }
}

export class DeliverStage extends Stage {
  private parcel!: HTMLDivElement;
  private done = false;

  enter(): void {
    const o = this.order;
    this.ui.instruct(`Hand the parcel to ${o.customer.name}`);
    const face = el('div', { html: avatarSvg(o, 130), class: 'face' });
    this.parcel = el('div', { html: parcelSvg(130), style: { touchAction: 'none', cursor: 'grab', position: 'relative' } });
    const wrap = el('div', { class: 'customer' }, el('div', { class: 'bubble' }, 'Is it ready? 😊'), face, this.parcel);
    this.ui.overlay.append(wrap);
    let sx = 0, sy = 0;
    this.drag(this.parcel, {
      down: (e) => { sx = e.clientX; sy = e.clientY; this.parcel.style.transition = 'none'; },
      move: (e) => { this.parcel.style.transform = `translate(${e.clientX - sx}px, ${e.clientY - sy}px)`; },
      up: (e) => {
        const fr = face.getBoundingClientRect();
        const near = e.clientY < fr.bottom + 40 && e.clientY - sy < -60;
        this.parcel.style.transition = 'transform .3s';
        if (near && !this.done) {
          this.done = true;
          this.parcel.style.transform = `translate(0, ${fr.top + fr.height / 2 - this.parcel.getBoundingClientRect().top - 60}px) scale(.5)`;
          this.parcel.style.opacity = '0';
          face.querySelector('.mouth')?.setAttribute('d', 'M46 70 Q60 88 74 70 Z');
          face.querySelector('.mouth')?.setAttribute('fill', '#7a2e2e');
          (wrap.querySelector('.bubble') as HTMLElement).textContent = `I love it! Thank you! 💛`;
          audio.play('chime');
          this.timer(() => this.reward(), 700);
        } else this.parcel.style.transform = '';
      },
    });
  }

  private reward(): void {
    const o = this.order;
    const granted = this.app.completeOrder();
    if (granted) audio.play('coins');
    this.ui.confetti(80);
    const next = this.app.nextOrder();
    const panel = el('div', { class: 'reward' },
      el('div', { class: 'big' }, granted ? `+${granted} 🪙` : 'Delivered again!'),
      el('div', { class: 'hint-label' }, granted ? `${o.customer.name} paid for the ${o.title.toLowerCase()}.` : 'Replays are for fun — coins are paid once per order.'),
      el('div', { class: 'coins' }, `Total: 🪙 ${this.app.save.data.coins}`),
      next ? this.ui.btn(`Next order: ${next.title} ▶`, () => this.app.play(next.orderId, true), 'primary', 'next order') : el('div', { class: 'hint-label' }, '🎉 All orders complete! Thanks for playing the slice.'),
      this.ui.row(this.ui.btn('Replay', () => this.app.play(o.orderId, true), 'small'), this.ui.btn('Home', () => this.app.home(), 'small', 'home')),
    );
    this.ui.overlay.append(panel);
    this.ui.progress(1);
    this.ui.instruct('Order complete!');
  }

  async bot(b: Bot): Promise<void> {
    const c = b.center(this.parcel);
    const face = this.ui.overlay.querySelector('.face')!;
    const f = b.center(face);
    await b.drag([c, { x: c.x, y: (c.y + f.y) / 2 }, f]);
    await b.wait(1000);
  }
}
