// OrderRuntime: per-order 3D state (part objects, group containers, product root) + deterministic
// re-application of completed results (used on resume and to build finished-product previews).
import * as THREE from 'three';
import type { OrderDef, PartDef, Transform } from '../core/types.ts';
import { emptyResults, type Results } from '../core/save.ts';
import { PartObject } from './partObject.ts';

export function applyTransform(o: THREE.Object3D, t: Transform): void {
  o.position.fromArray(t.position);
  o.quaternion.fromArray(t.quaternion);
  o.scale.fromArray(t.scale);
}

export function transformMatrix(t: Transform): THREE.Matrix4 {
  return new THREE.Matrix4().compose(new THREE.Vector3().fromArray(t.position), new THREE.Quaternion().fromArray(t.quaternion), new THREE.Vector3().fromArray(t.scale));
}

export class OrderRuntime {
  readonly parts = new Map<string, PartObject>();
  readonly containers = new Map<string, THREE.Group>();
  readonly product = new THREE.Group();
  readonly partDefs: Map<string, PartDef>;

  constructor(readonly order: OrderDef, readonly results: Results) {
    this.partDefs = new Map(order.parts.map((p) => [p.id, p]));
    this.product.name = `product:${order.productId}`;
    for (const g of order.groups) {
      const c = new THREE.Group();
      c.name = `group:${g.id}`;
      c.userData.groupId = g.id;
      this.containers.set(g.id, c);
      if (g.inline) {
        applyTransform(c, g.transform);
        this.product.add(c);
      }
    }
  }

  part(id: string): PartObject {
    let p = this.parts.get(id);
    if (!p) {
      const def = this.partDefs.get(id);
      if (!def) throw new Error(`Unknown part ${id}`);
      p = new PartObject(def);
      for (const h of def.holes) if (this.results.holes.includes(`${id}/${h.id}`)) p.openHole(h.id);
      if (def.fold && this.results.folded.includes(id)) p.setAllFold(1);
      this.parts.set(id, p);
    }
    return p;
  }

  group(id: string) {
    return this.order.groups.find((g) => g.id === id)!;
  }

  refObject(ref: string): THREE.Object3D {
    return ref.startsWith('g:') ? this.containers.get(ref.slice(2))! : this.part(ref.slice(2)).root;
  }

  /** Parent container a ref attaches to. */
  refParent(ref: string): THREE.Object3D {
    if (ref.startsWith('g:')) return this.product;
    return this.containers.get(this.partDefs.get(ref.slice(2))!.group)!;
  }

  refTransform(ref: string): Transform {
    return ref.startsWith('g:') ? this.group(ref.slice(2)).transform : this.partDefs.get(ref.slice(2))!.target;
  }

  isPlaced(ref: string): boolean {
    return this.results.placed.includes(ref);
  }

  /** Attach at the authoritative target transform. */
  placeRef(ref: string, record = true): THREE.Object3D {
    const obj = this.refObject(ref);
    this.refParent(ref).add(obj);
    applyTransform(obj, this.refTransform(ref));
    obj.visible = true;
    if (record && !this.results.placed.includes(ref)) this.results.placed.push(ref);
    return obj;
  }

  /** Make sure anchor parts of a group are attached (anchors are pre-placed when the group is first shown). */
  ensureAnchors(groupId: string): void {
    for (const p of this.order.parts) if (p.group === groupId && p.anchor && !this.isPlaced(`p:${p.id}`)) this.placeRef(`p:${p.id}`);
  }

  /** Re-apply every completed result (resume / preview). */
  applyAll(): void {
    for (const ref of this.results.placed) this.placeRef(ref, false);
    for (const z of this.order.decorationZones) if (this.results.painted.includes(z.id)) for (const pid of z.partIds) this.part(pid).paintFill(z.color);
    for (const s of this.order.skins) if (this.results.skins.includes(s.id) && !this.part(s.partId).skinMeshes.has(s.id)) this.part(s.partId).addSkin(s, false);
    for (const d of this.order.decals) if (this.results.decals.includes(d.id) && !this.part(d.partId).decalMeshes.has(d.id)) this.part(d.partId).addDecal(d);
  }

  dispose(): void {
    for (const p of this.parts.values()) p.dispose();
  }
}

/** Results of a fully completed order (every step done). */
export function fullResults(order: OrderDef): Results {
  const r = emptyResults();
  for (const n of order.nestSolution) r.placements[n.partId] = { sheetId: n.sheetId, x: n.x, y: n.y, rotationDeg: n.rotationDeg };
  for (const p of order.parts) {
    if (p.nested) r.cut.push(p.id);
    for (const h of p.holes) r.holes.push(`${p.id}/${h.id}`);
    if (p.fold) r.folded.push(p.id);
  }
  // anchors first, then items in step order; groups after their parts
  for (const p of order.parts) if (p.anchor) r.placed.push(`p:${p.id}`);
  for (const s of order.steps) {
    if (s.type !== 'assemble') continue;
    for (const a of s.anchors) if (!r.placed.includes(a)) r.placed.push(a);
    for (const it of s.items) r.placed.push(it.ref);
  }
  r.painted = order.decorationZones.map((z) => z.id);
  r.skins = order.skins.map((s) => s.id);
  r.decals = order.decals.map((d) => d.id);
  return r;
}

export function buildFinished(order: OrderDef): OrderRuntime {
  const rt = new OrderRuntime(order, fullResults(order));
  rt.applyAll();
  return rt;
}

/** Exploded copy of the finished product for the booklet. */
export function explodedProduct(order: OrderDef): THREE.Object3D {
  const rt = buildFinished(order);
  rt.product.updateMatrixWorld(true);
  const center = new THREE.Box3().setFromObject(rt.product).getCenter(new THREE.Vector3());
  const root = new THREE.Group();
  for (const p of rt.parts.values()) {
    const m = p.root.matrixWorld.clone();
    const obj = p.root.clone(true);
    m.decompose(obj.position, obj.quaternion, obj.scale);
    const c = new THREE.Box3().setFromObject(p.root).getCenter(new THREE.Vector3());
    obj.position.add(c.sub(center).multiplyScalar(0.7));
    root.add(obj);
  }
  return root;
}
