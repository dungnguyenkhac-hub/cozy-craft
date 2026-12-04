// Pure 2D polygon utilities (no DOM / three dependency) — shared by runtime, tests and tools.
import type { Vec2 } from './types.ts';

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  w: number;
  h: number;
}

export function bbox(p: Vec2[]): BBox {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of p) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

export function signedArea(p: Vec2[]): number {
  let a = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const [x1, y1] = p[i];
    const [x2, y2] = p[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

export function centroid(p: Vec2[]): Vec2 {
  let cx = 0, cy = 0, a = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const [x1, y1] = p[i];
    const [x2, y2] = p[(i + 1) % n];
    const f = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * f;
    cy += (y1 + y2) * f;
    a += f;
  }
  if (Math.abs(a) < 1e-12) {
    const b = bbox(p);
    return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

export function translate(p: Vec2[], dx: number, dy: number): Vec2[] {
  return p.map(([x, y]) => [x + dx, y + dy] as Vec2);
}

export function rotate(p: Vec2[], deg: number, cx = 0, cy = 0): Vec2[] {
  const r = (deg * Math.PI) / 180;
  const c = Math.round(Math.cos(r) * 1e12) / 1e12;
  const s = Math.round(Math.sin(r) * 1e12) / 1e12;
  return p.map(([x, y]) => {
    const dx = x - cx, dy = y - cy;
    return [cx + dx * c - dy * s, cy + dx * s + dy * c] as Vec2;
  });
}

export function circle(r: number, n = 32, cx = 0, cy = 0): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([round3(cx + Math.cos(a) * r), round3(cy + Math.sin(a) * r)]);
  }
  return out;
}

export function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Nest shape: flip Y (screen/sheet space is Y-down) and move bbox min to the origin. */
export function nestShape(contour: Vec2[]): { outline: Vec2[]; flip: (p: Vec2[]) => Vec2[] } {
  const b = bbox(contour);
  const flip = (p: Vec2[]) => p.map(([x, y]) => [x - b.minX, b.maxY - y] as Vec2);
  return { outline: flip(contour), flip };
}

/** Pose a nest-space polygon: rotate about origin, then translate so the rotated bbox min is (x,y). */
export function posePolygon(shape: Vec2[], x: number, y: number, rotationDeg: number, ref?: Vec2[]): Vec2[] {
  const r = rotate(shape, rotationDeg);
  const rb = bbox(ref ? rotate(ref, rotationDeg) : r);
  return translate(r, x - rb.minX, y - rb.minY);
}

export function pointInPolygon(pt: Vec2, poly: Vec2[]): boolean {
  const [px, py] = pt;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-300) + xi) inside = !inside;
  }
  return inside;
}

export function pointSegDist(p: Vec2, a: Vec2, b: Vec2): number {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const wx = p[0] - a[0], wy = p[1] - a[1];
  const l2 = vx * vx + vy * vy;
  let t = l2 > 0 ? (wx * vx + wy * vy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = a[0] + t * vx - p[0], dy = a[1] + t * vy - p[1];
  return Math.hypot(dx, dy);
}

export function distToBoundary(p: Vec2, poly: Vec2[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, pointSegDist(p, poly[i], poly[(i + 1) % poly.length]));
  return d;
}

function orient(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** Strict (proper) crossing: interiors of both segments cross at a single point. */
export function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2, eps = 1e-7): boolean {
  const d1 = orient(c, d, a), d2 = orient(c, d, b), d3 = orient(a, b, c), d4 = orient(a, b, d);
  return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
}

export function segSegDist(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number {
  if (segmentsCross(a, b, c, d, 0)) return 0;
  return Math.min(pointSegDist(a, c, d), pointSegDist(b, c, d), pointSegDist(c, a, b), pointSegDist(d, a, b));
}

/** Ear-clipping triangulation of a simple polygon. Returns index triples. */
export function triangulate(poly: Vec2[]): [number, number, number][] {
  const n = poly.length;
  const idx = [...Array(n).keys()];
  if (signedArea(poly) < 0) idx.reverse();
  const tris: [number, number, number][] = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const i0 = idx[(i + idx.length - 1) % idx.length], i1 = idx[i], i2 = idx[(i + 1) % idx.length];
      const a = poly[i0], b = poly[i1], c = poly[i2];
      if (orient(a, b, c) <= 1e-9) continue; // reflex
      let contains = false;
      for (const k of idx) {
        if (k === i0 || k === i1 || k === i2) continue;
        const p = poly[k];
        if (orient(a, b, p) > 0 && orient(b, c, p) > 0 && orient(c, a, p) > 0) { contains = true; break; }
      }
      if (contains) continue;
      tris.push([i0, i1, i2]);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}

/** A spread of points strictly inside the polygon (triangle centroids + a coarse grid). */
export function interiorSamples(poly: Vec2[], grid = 7): Vec2[] {
  const out: Vec2[] = [];
  for (const [i, j, k] of triangulate(poly)) {
    out.push([(poly[i][0] + poly[j][0] + poly[k][0]) / 3, (poly[i][1] + poly[j][1] + poly[k][1]) / 3]);
  }
  const b = bbox(poly);
  for (let gx = 0; gx < grid; gx++) {
    for (let gy = 0; gy < grid; gy++) {
      const p: Vec2 = [b.minX + ((gx + 0.5) / grid) * b.w, b.minY + ((gy + 0.5) / grid) * b.h];
      if (pointInPolygon(p, poly)) out.push(p);
    }
  }
  return out;
}

function strictlyInside(p: Vec2, poly: Vec2[], eps: number): boolean {
  return pointInPolygon(p, poly) && distToBoundary(p, poly) > eps;
}

/**
 * True when two simple polygons overlap with positive area, or are closer than `gap`.
 * Touching edges are allowed when gap = 0. Works for concave polygons (no bounding-box shortcut
 * beyond a quick reject).
 */
export function polygonsOverlap(A: Vec2[], B: Vec2[], gap = 0, eps = 1e-3): boolean {
  const ba = bbox(A), bb = bbox(B);
  if (ba.maxX + gap <= bb.minX + eps || bb.maxX + gap <= ba.minX + eps || ba.maxY + gap <= bb.minY + eps || bb.maxY + gap <= ba.minY + eps) {
    return false;
  }
  for (let i = 0; i < A.length; i++) {
    const a1 = A[i], a2 = A[(i + 1) % A.length];
    for (let j = 0; j < B.length; j++) {
      if (segmentsCross(a1, a2, B[j], B[(j + 1) % B.length])) return true;
    }
  }
  for (const p of A) if (strictlyInside(p, B, eps)) return true;
  for (const p of B) if (strictlyInside(p, A, eps)) return true;
  for (const p of interiorSamples(A)) if (strictlyInside(p, B, eps)) return true;
  for (const p of interiorSamples(B)) if (strictlyInside(p, A, eps)) return true;
  if (gap > 0) {
    for (let i = 0; i < A.length; i++) {
      for (let j = 0; j < B.length; j++) {
        if (segSegDist(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length]) < gap - eps) return true;
      }
    }
  }
  return false;
}

export function insideRect(poly: Vec2[], w: number, h: number, margin = 0, eps = 1e-6): boolean {
  return poly.every(([x, y]) => x >= margin - eps && y >= margin - eps && x <= w - margin + eps && y <= h - margin + eps);
}

/** Simple polygon check: no two non-adjacent edges intersect, non-zero area. */
export function isSimplePolygon(p: Vec2[]): boolean {
  if (p.length < 3 || Math.abs(signedArea(p)) < 1e-6) return false;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue;
      if (segmentsCross(p[i], p[(i + 1) % n], p[j], p[(j + 1) % n])) return false;
    }
  }
  return true;
}

/** Resample a polyline / closed polygon at a roughly uniform step. */
export function resample(p: Vec2[], step: number, closed: boolean, maxSamples = 600): Vec2[] {
  const segs: [Vec2, Vec2][] = [];
  const m = closed ? p.length : p.length - 1;
  let total = 0;
  for (let i = 0; i < m; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    segs.push([a, b]);
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const n = Math.max(8, Math.min(maxSamples, Math.round(total / step)));
  const ds = total / (closed ? n : n - 1);
  const out: Vec2[] = [];
  let si = 0, acc = 0;
  for (let k = 0; k < n; k++) {
    let target = k * ds;
    while (si < segs.length) {
      const [a, b] = segs[si];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (target - acc <= L || si === segs.length - 1) {
        const t = L > 0 ? Math.min(1, (target - acc) / L) : 0;
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        break;
      }
      acc += L;
      si++;
    }
  }
  return out;
}

export function polygonPath(p: Vec2[], closed = true): string {
  if (!p.length) return '';
  return 'M' + p.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join('L') + (closed ? 'Z' : '');
}
