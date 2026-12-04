// Procedural 3D representation of one part instance: extruded cardboard (segmented by fold panels,
// with punched holes), paintable canvas texture, skins and decals attached in part-local space.
import * as THREE from 'three';
import type { DecalDef, PartDef, SkinDef, Vec2 } from '../core/types.ts';
import { bbox, pointInPolygon, centroid, type BBox } from '../core/geom.ts';
import { MM, pivotTransform } from '../core/foldMath.ts';
import { drawFibres, drawIcon, drawPattern, edgeTexture, shade, woodTexture, rand } from './textures.ts';

export const ghostMaterial = new THREE.MeshBasicMaterial({ color: '#6FB7FF', transparent: true, opacity: 0.28, depthWrite: false });

function shapeFrom(poly: Vec2[], holes: Vec2[][]): THREE.Shape {
  const s = new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x * MM, y * MM)));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x * MM, y * MM))));
  return s;
}

export class PartObject {
  readonly root = new THREE.Group();
  readonly pivots = new Map<string, THREE.Group>();
  readonly meshes = new Map<string, THREE.Mesh>();
  readonly openHoles = new Set<string>();
  readonly foldT = new Map<string, number>();
  readonly skinMeshes = new Map<string, THREE.Mesh>();
  readonly decalMeshes = new Map<string, THREE.Mesh>();
  readonly bb: BBox;
  canvas!: HTMLCanvasElement;
  ctx!: CanvasRenderingContext2D;
  tex!: THREE.CanvasTexture;
  private edgeMat!: THREE.MeshStandardMaterial;

  constructor(readonly part: PartDef) {
    this.bb = bbox(part.contour);
    this.root.name = `part:${part.id}`;
    this.root.userData.partId = part.id;
    if (part.stick) this.buildStick();
    else {
      this.buildCanvas();
      this.buildPanels();
    }
  }

  get isStick(): boolean { return !!this.part.stick; }

  private buildStick(): void {
    const { radius, length } = this.part.stick!;
    const g = new THREE.CylinderGeometry(radius * MM, radius * MM, length * MM, 16);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, (length * MM) / 2);
    const t = woodTexture();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: t, roughness: 0.75 }));
    m.castShadow = m.receiveShadow = true;
    m.userData.partId = this.part.id;
    this.root.add(m);
    this.meshes.set('main', m);
  }

  private buildCanvas(): void {
    const { w, h } = this.bb;
    const long = Math.max(w, h);
    const px = long > 100 ? 384 : 256;
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.max(32, Math.round((w / long) * px));
    this.canvas.height = Math.max(32, Math.round((h / long) * px));
    this.ctx = this.canvas.getContext('2d')!;
    drawFibres(this.ctx, this.canvas.width, this.canvas.height, this.part.color);
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.edgeMat = new THREE.MeshStandardMaterial({ map: edgeTexture(this.part.color), roughness: 0.95 });
  }

  private panels() {
    return this.part.fold?.panels ?? [{ id: 'main', polygon: this.part.contour, parent: null as string | null }];
  }

  private holesFor(poly: Vec2[]): Vec2[][] {
    return this.part.holes.filter((h) => this.openHoles.has(h.id) && pointInPolygon(centroid(h.contour), poly)).map((h) => h.contour);
  }

  private geometryFor(poly: Vec2[]): THREE.ExtrudeGeometry {
    const depth = this.part.thickness * MM;
    const bb = this.bb;
    const uv: any = {
      generateTopUV(_g: unknown, v: number[], a: number, b: number, c: number) {
        return [a, b, c].map((i) => new THREE.Vector2((v[i * 3] / MM - bb.minX) / bb.w, (v[i * 3 + 1] / MM - bb.minY) / bb.h));
      },
      generateSideWallUV(_g: unknown, v: number[], a: number, b: number, c: number, d: number) {
        const P = (i: number) => new THREE.Vector3(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]);
        const pa = P(a), pb = P(b);
        const len = pa.distanceTo(pb) / 0.004;
        const z0 = pa.z / depth;
        const z1 = P(d).z / depth;
        return [new THREE.Vector2(0, z0), new THREE.Vector2(len, z0), new THREE.Vector2(len, z1), new THREE.Vector2(0, z1)];
      },
    };
    return new THREE.ExtrudeGeometry(shapeFrom(poly, this.holesFor(poly)), { depth, bevelEnabled: false, curveSegments: 1, UVGenerator: uv });
  }

  private buildPanels(): void {
    const panels = this.panels();
    for (const p of panels) {
      const pivot = new THREE.Group();
      pivot.name = `pivot:${p.id}`;
      this.pivots.set(p.id, pivot);
      const face = new THREE.MeshStandardMaterial({ map: this.tex, roughness: 0.9, emissive: new THREE.Color('#000000') });
      const mesh = new THREE.Mesh(this.geometryFor(p.polygon), [face, this.edgeMat]);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.partId = this.part.id;
      mesh.userData.panelId = p.id;
      const o = (p as any).hinge ? (p as any).hinge.a : [0, 0];
      mesh.position.set(-o[0] * MM, -o[1] * MM, 0);
      pivot.add(mesh);
      this.meshes.set(p.id, mesh);
    }
    for (const p of panels) {
      const pivot = this.pivots.get(p.id)!;
      if (p.parent) this.pivots.get(p.parent)!.add(pivot);
      else this.root.add(pivot);
      this.foldT.set(p.id, 0);
    }
    this.applyFold();
  }

  /** Rebuild geometry after punching holes. */
  openHole(holeId: string): void {
    this.openHoles.add(holeId);
    for (const p of this.panels()) {
      const m = this.meshes.get(p.id)!;
      m.geometry.dispose();
      m.geometry = this.geometryFor(p.polygon);
    }
  }

  setFold(panelId: string, t: number): void {
    this.foldT.set(panelId, t);
    this.applyFold();
  }

  setAllFold(t: number): void {
    for (const k of this.foldT.keys()) this.foldT.set(k, t);
    this.applyFold();
  }

  private applyFold(): void {
    const fold = this.part.fold;
    if (!fold) return;
    for (const p of fold.panels) {
      const { position, quaternion } = pivotTransform(fold, p, this.foldT.get(p.id) ?? 0);
      const pivot = this.pivots.get(p.id)!;
      pivot.position.copy(position);
      pivot.quaternion.copy(quaternion);
    }
  }

  highlightPanel(panelId: string | null, color = '#3d7bd9', amount = 0.35): void {
    for (const [id, m] of this.meshes) {
      const mat = (m.material as THREE.Material[])[0] as THREE.MeshStandardMaterial;
      if (!mat?.emissive) continue;
      mat.emissive.set(id === panelId ? color : '#000000');
      mat.emissiveIntensity = amount;
    }
  }

  setTint(color: string | null, amount = 0.3): void {
    for (const m of this.meshes.values()) {
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) if ((mat as THREE.MeshStandardMaterial).emissive) {
        (mat as THREE.MeshStandardMaterial).emissive.set(color ?? '#000000');
        (mat as THREE.MeshStandardMaterial).emissiveIntensity = amount;
      }
    }
  }

  // ---------------------------------------------------------------- paint
  uvToCanvas(u: number, v: number): [number, number] {
    return [u * this.canvas.width, (1 - v) * this.canvas.height];
  }
  mmToUv(x: number, y: number): [number, number] {
    return [(x - this.bb.minX) / this.bb.w, (y - this.bb.minY) / this.bb.h];
  }
  paintDab(u: number, v: number, radiusMm: number, color: string, alpha = 1): void {
    const [cx, cy] = this.uvToCanvas(u, v);
    const r = (radiusMm / this.bb.w) * this.canvas.width;
    const g = this.ctx;
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = alpha * 0.25;
    g.fillStyle = shade(color, -0.08);
    for (let i = 0; i < 4; i++) {
      g.beginPath();
      g.arc(cx + (rand() - 0.5) * r, cy + (rand() - 0.5) * r, r * 0.3, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
    this.tex.needsUpdate = true;
  }
  paintFill(color: string): void {
    drawFibres(this.ctx, this.canvas.width, this.canvas.height, color, 0.6);
    this.tex.needsUpdate = true;
  }

  // ---------------------------------------------------------------- skins & decals
  private faceAnchor(panelId: string | undefined): THREE.Mesh {
    return this.meshes.get(panelId ?? 'main') ?? this.meshes.values().next().value!;
  }

  private facePlane(w: number, h: number, cx: number, cy: number, face: 'front' | 'back', lift: number, rotDeg = 0): { geo: THREE.PlaneGeometry; pos: THREE.Vector3; rot: THREE.Euler } {
    const geo = new THREE.PlaneGeometry(w * MM, h * MM);
    const z = face === 'front' ? this.part.thickness * MM + lift : -lift;
    return {
      geo,
      pos: new THREE.Vector3(cx * MM, cy * MM, z),
      rot: new THREE.Euler(0, face === 'front' ? 0 : Math.PI, THREE.MathUtils.degToRad(rotDeg) * (face === 'front' ? 1 : -1)),
    };
  }

  /** Skin with bubbles drawn; returns the mesh (bubbles stored in userData). */
  addSkin(s: SkinDef, withBubbles: boolean): THREE.Mesh {
    const [x, y, w, h] = s.rect;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = Math.max(16, Math.round((256 * h) / w));
    const g = c.getContext('2d')!;
    drawPattern(g, c.width, c.height, s.color, s.pattern, s.patternColor);
    const base = document.createElement('canvas');
    base.width = c.width;
    base.height = c.height;
    base.getContext('2d')!.drawImage(c, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const { geo, pos, rot } = this.facePlane(w, h, x + w / 2, y + h / 2, s.face, 0.25 * MM);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }));
    mesh.position.copy(pos);
    mesh.rotation.copy(rot);
    mesh.userData = { skinId: s.id, canvas: c, base, tex, bubbles: [] as { x: number; y: number; r: number; alive: boolean }[] };
    if (withBubbles) {
      const n = Math.max(8, Math.round(w / 6));
      for (let i = 0; i < n; i++) mesh.userData.bubbles.push({ x: 0.06 + rand() * 0.88, y: 0.2 + rand() * 0.6, r: 0.25 + rand() * 0.25, alive: true });
      this.redrawSkin(mesh);
    }
    this.faceAnchor(s.panelId).add(mesh);
    this.skinMeshes.set(s.id, mesh);
    return mesh;
  }

  redrawSkin(mesh: THREE.Mesh): void {
    const { canvas, base, tex, bubbles } = mesh.userData as any;
    const g = (canvas as HTMLCanvasElement).getContext('2d')!;
    g.drawImage(base, 0, 0);
    for (const b of bubbles) {
      if (!b.alive) continue;
      const r = b.r * canvas.height * 0.5;
      const grd = g.createRadialGradient(b.x * canvas.width - r * 0.3, b.y * canvas.height - r * 0.3, 1, b.x * canvas.width, b.y * canvas.height, r);
      grd.addColorStop(0, 'rgba(255,255,255,0.85)');
      grd.addColorStop(1, 'rgba(255,255,255,0.15)');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(b.x * canvas.width, b.y * canvas.height, r, 0, 7);
      g.fill();
    }
    tex.needsUpdate = true;
  }

  addDecal(d: DecalDef): THREE.Mesh {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    drawIcon(c.getContext('2d')!, d.icon, 128, d.color);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const { geo, pos, rot } = this.facePlane(d.size, d.size, d.center[0], d.center[1], d.face, 0.4 * MM, d.rotationDeg ?? 0);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -4 }));
    mesh.position.copy(pos);
    mesh.rotation.copy(rot);
    mesh.userData.decalId = d.id;
    this.faceAnchor(d.panelId).add(mesh);
    this.decalMeshes.set(d.id, mesh);
    return mesh;
  }

  /** World-space ghost of a planar sticker/skin target, for snapping UI. */
  dispose(): void {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.tex?.dispose();
  }
}

/** Deep clone an object with every mesh replaced by translucent ghost material. */
export function makeGhost(obj: THREE.Object3D): THREE.Object3D {
  const g = obj.clone(true);
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.material = ghostMaterial;
      m.castShadow = false;
      m.receiveShadow = false;
      m.renderOrder = 2;
    }
  });
  g.userData = { ghost: true };
  return g;
}

/** Deep clone keeping materials (for previews / thumbnails). */
export function cloneVisual(obj: THREE.Object3D): THREE.Object3D {
  return obj.clone(true);
}
