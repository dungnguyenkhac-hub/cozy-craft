// Deterministic hinge math for segmented fold / bend parts. Shared by runtime and the data generator,
// so authored targets computed offline match what the game renders.
import * as THREE from 'three';
import type { FoldDef, FoldPanel, Vec2 } from './types.ts';
import { centroid } from './geom.ts';

export const MM = 0.001;

/** +1 / -1 so that a positive progress rotates the panel toward part-local +Z. */
export function foldSign(panel: FoldPanel): number {
  if (!panel.hinge) return 1;
  const [ax, ay] = panel.hinge.a;
  const [bx, by] = panel.hinge.b;
  const kx = bx - ax, ky = by - ay;
  const [cx, cy] = centroid(panel.polygon);
  const vx = cx - ax, vy = cy - ay;
  const cross = kx * vy - ky * vx; // z of k x v
  return cross >= 0 ? 1 : -1;
}

export function hingeOrigin(panel: FoldPanel | undefined): Vec2 {
  return panel?.hinge ? panel.hinge.a : [0, 0];
}

/** Local transform of a panel's pivot relative to its parent pivot, at fold progress t (0..1). */
export function pivotTransform(fold: FoldDef, panel: FoldPanel, t: number): { position: THREE.Vector3; quaternion: THREE.Quaternion } {
  const parent = fold.panels.find((p) => p.id === panel.parent);
  const o = hingeOrigin(panel);
  const po = hingeOrigin(parent);
  const position = new THREE.Vector3((o[0] - po[0]) * MM, (o[1] - po[1]) * MM, 0);
  const quaternion = new THREE.Quaternion();
  if (panel.hinge && panel.angleDeg) {
    const axis = new THREE.Vector3(panel.hinge.b[0] - panel.hinge.a[0], panel.hinge.b[1] - panel.hinge.a[1], 0).normalize();
    quaternion.setFromAxisAngle(axis, foldSign(panel) * THREE.MathUtils.degToRad(panel.angleDeg) * t);
  }
  return { position, quaternion };
}

/** Matrix mapping absolute (unfolded) part coordinates in metres on `panelId` to folded part-local space. */
export function panelMatrix(fold: FoldDef, panelId: string, t = 1): THREE.Matrix4 {
  const chain: FoldPanel[] = [];
  let cur = fold.panels.find((p) => p.id === panelId);
  while (cur) {
    chain.unshift(cur);
    cur = cur.parent ? fold.panels.find((p) => p.id === cur!.parent) : undefined;
  }
  const m = new THREE.Matrix4();
  for (const p of chain) {
    const { position, quaternion } = pivotTransform(fold, p, t);
    m.multiply(new THREE.Matrix4().compose(position, quaternion, new THREE.Vector3(1, 1, 1)));
  }
  const o = hingeOrigin(chain[chain.length - 1]);
  m.multiply(new THREE.Matrix4().makeTranslation(-o[0] * MM, -o[1] * MM, 0));
  return m;
}

/** Folded position (metres, part-local) of a point given in unfolded part mm on a panel. */
export function foldedPoint(fold: FoldDef, panelId: string, p: Vec2, z = 0, t = 1): THREE.Vector3 {
  return new THREE.Vector3(p[0] * MM, p[1] * MM, z * MM).applyMatrix4(panelMatrix(fold, panelId, t));
}
