import { describe, expect, it } from 'vitest';
import { polygonsOverlap, posePolygon, nestShape, insideRect, isSimplePolygon, resample, circle, bbox } from '../src/core/geom.ts';
import { TraceTracker } from '../src/core/trace.ts';
import { foldedPoint } from '../src/core/foldMath.ts';
import { validateOrder, OrderValidationError, placedOutline } from '../src/core/schema.ts';
import type { Vec2, OrderDef } from '../src/core/types.ts';
import gift from '../src/data/orders/gift_box_01.json';
import car from '../src/data/orders/toy_car_02.json';
import heli from '../src/data/orders/helicopter_rescue_03.json';

const sq = (x: number, y: number, s = 10): Vec2[] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
const L: Vec2[] = [[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]];

describe('polygon overlap', () => {
  it('touching edges are allowed, overlaps rejected', () => {
    expect(polygonsOverlap(sq(0, 0), sq(10, 0))).toBe(false);
    expect(polygonsOverlap(sq(0, 0), sq(9, 0))).toBe(true);
    expect(polygonsOverlap(sq(0, 0), sq(0, 0))).toBe(true); // identical
    expect(polygonsOverlap(sq(0, 0, 30), sq(5, 5))).toBe(true); // containment
    expect(polygonsOverlap(sq(0, 0), sq(0, 5))).toBe(true); // collinear partial
  });
  it('uses real polygon shape, not bounding boxes (concave L)', () => {
    // square sits in the notch of the L: bboxes overlap, polygons do not
    expect(polygonsOverlap(L, sq(15, 15))).toBe(false);
    expect(polygonsOverlap(L, sq(5, 15))).toBe(true);
  });
  it('cutting gap is configurable', () => {
    expect(polygonsOverlap(sq(0, 0), sq(11, 0), 2)).toBe(true);
    expect(polygonsOverlap(sq(0, 0), sq(12.5, 0), 2)).toBe(false);
  });
  it('rotation updates the polygon used for checks', () => {
    const shape = nestShape([[0, 0], [40, 0], [40, 10], [0, 10]]).outline;
    const a = posePolygon(shape, 0, 0, 0);
    const b = posePolygon(shape, 0, 0, 90);
    expect(bbox(a).w).toBeCloseTo(40);
    expect(bbox(b).w).toBeCloseTo(10);
    expect(insideRect(b, 20, 50)).toBe(true);
    expect(insideRect(a, 20, 50)).toBe(false);
    expect(polygonsOverlap(b, posePolygon(shape, 10, 0, 90))).toBe(false);
  });
  it('detects self-intersecting contours', () => {
    expect(isSimplePolygon([[0, 0], [10, 10], [10, 0], [0, 10]])).toBe(false);
    expect(isSimplePolygon(circle(5))).toBe(true);
  });
});

describe('trace tracker', () => {
  const samples = resample(sq(0, 0, 100), 2, true);
  it('tapping unrelated area does nothing; a single tap cannot complete', () => {
    const t = new TraceTracker(samples, true, 6);
    expect(t.move([50, 50])).toBe(0);
    t.move([0, 0]);
    t.release();
    expect(t.isComplete()).toBe(false);
    expect(t.coverage).toBeLessThan(0.05);
  });
  it('continuous trace with reversals and resume completes', () => {
    const t = new TraceTracker(samples, true, 6);
    for (let x = 0; x <= 100; x += 3) t.move([x, 1]);
    for (let x = 100; x >= 60; x -= 3) t.move([x, 1]); // reversal
    t.release();
    for (let y = 0; y <= 100; y += 3) t.move([99, y]); // resume after release
    for (let x = 100; x >= 0; x -= 3) t.move([x, 99]);
    expect(t.isComplete()).toBe(false);
    for (let y = 100; y >= 4; y -= 3) t.move([1, y]);
    expect(t.coverage).toBeGreaterThan(0.9);
    expect(t.isComplete()).toBe(true);
  });
  it('jumping around does not fill the gaps', () => {
    const t = new TraceTracker(samples, true, 6);
    for (const p of [[0, 0], [100, 0], [100, 100], [0, 100]] as Vec2[]) t.move(p);
    expect(t.coverage).toBeLessThan(0.05);
  });
});

describe('fold math', () => {
  it('gift box walls fold upright to +Z', () => {
    const o = gift as unknown as OrderDef;
    const box = o.parts.find((p) => p.id === 'box_net')!;
    const tip = foldedPoint(box.fold!, 'front', [0, -70]);
    expect(tip.z).toBeCloseTo(0.04, 4);
    expect(tip.y).toBeCloseTo(-0.03, 4);
  });
  it('car sloping front ends at the roof line', () => {
    const o = car as unknown as OrderDef;
    const f = o.parts.find((p) => p.id === 'front')!;
    const end = foldedPoint(f.fold!, 'slope', [30, f.contour[2][1]]);
    // part-local: up 44mm (y) and inward 36mm (+z, which maps to -X in the body)
    expect(end.y).toBeCloseTo(0.044, 3);
    expect(end.z).toBeCloseTo(0.036, 3);
  });
});

describe('order data', () => {
  for (const o of [gift, car, heli]) {
    it(`${(o as any).orderId} validates (ids, nests, steps, deps)`, () => {
      expect(() => validateOrder(o)).not.toThrow();
    });
  }
  it('authored nest solutions are valid & every nested instance unique', () => {
    for (const raw of [gift, car, heli]) {
      const o = raw as unknown as OrderDef;
      const ids = o.nestSolution.map((n) => n.partId);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.length).toBe(o.parts.filter((p) => p.nested).length);
    }
  });
  it('helicopter has 24 cardboard parts + 2 sticks, car 14 + 2', () => {
    expect((heli as any).parts.filter((p: any) => p.material !== 'wood').length).toBe(24);
    expect((car as any).parts.filter((p: any) => p.material !== 'wood').length).toBe(14);
  });
  it('validation rejects broken content with actionable messages', () => {
    const bad = JSON.parse(JSON.stringify(car));
    bad.parts.push({ ...bad.parts[0] }); // duplicate id
    bad.nestSolution[1].x = bad.nestSolution[0].x; // overlap
    bad.nestSolution[1].y = bad.nestSolution[0].y;
    bad.steps[6].items[2].deps = ['p:nonexistent'];
    try {
      validateOrder(bad);
      throw new Error('should fail');
    } catch (e) {
      expect(e).toBeInstanceOf(OrderValidationError);
      const msg = (e as Error).message;
      expect(msg).toMatch(/duplicate part id "bottom"/);
      expect(msg).toMatch(/overlaps/);
      expect(msg).toMatch(/impossible dependencies/);
    }
  });
  it('placed outlines stay the same size whatever pose (no resize cheating)', () => {
    const o = heli as unknown as OrderDef;
    const p = o.parts.find((x) => x.id === 'side_l')!;
    const a = bbox(placedOutline(p, 0, 0, 0)), b = bbox(placedOutline(p, 50, 20, 90));
    expect(a.w).toBeCloseTo(b.h);
    expect(a.h).toBeCloseTo(b.w);
  });
});
