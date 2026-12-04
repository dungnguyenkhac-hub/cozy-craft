// Path-tracing coverage tracker used by cutting, window cutting and tape slicing.
// Coverage is measured on arc-length samples (not hold time). Progress only grows along contiguous
// pointer sweeps near the path: a jump to a far sample starts a new run rather than filling the gap.
import type { Vec2 } from './types.ts';

export class TraceTracker {
  readonly n: number;
  readonly covered: Uint8Array;
  private last = -1;
  private readonly maxJump: number;

  constructor(public readonly samples: Vec2[], public readonly closed: boolean, public tolerance: number) {
    this.n = samples.length;
    this.covered = new Uint8Array(this.n);
    this.maxJump = Math.max(3, Math.round(this.n * 0.08));
  }

  private dist(a: number, b: number): number {
    const d = b - a;
    if (!this.closed) return d;
    const n = this.n;
    let m = ((d % n) + n) % n;
    if (m > n / 2) m -= n;
    return m;
  }

  private nearest(p: Vec2, from = 0, to = this.n - 1, wrap = false): number {
    let best = -1, bd = this.tolerance;
    for (let k = from; k <= to; k++) {
      const i = wrap ? ((k % this.n) + this.n) % this.n : k;
      const s = this.samples[i];
      const d = Math.hypot(s[0] - p[0], s[1] - p[1]);
      if (d <= bd) { bd = d; best = i; }
    }
    return best;
  }

  /** Feed a pointer position (same space as samples). Returns number of newly covered samples. */
  move(p: Vec2): number {
    let idx = -1;
    if (this.last >= 0) {
      const lo = this.last - this.maxJump, hi = this.last + this.maxJump;
      idx = this.closed ? this.nearest(p, lo, hi, true) : this.nearest(p, Math.max(0, lo), Math.min(this.n - 1, hi));
    }
    if (idx < 0) idx = this.nearest(p);
    if (idx < 0) { this.last = -1; return 0; }
    let added = 0;
    const mark = (i: number) => { if (!this.covered[i]) { this.covered[i] = 1; added++; } };
    if (this.last < 0) mark(idx);
    else {
      const d = this.dist(this.last, idx);
      if (Math.abs(d) <= this.maxJump) {
        const step = Math.sign(d) || 1;
        for (let k = 0; k <= Math.abs(d); k++) mark(((this.last + k * step) % this.n + this.n) % this.n);
      } else mark(idx);
    }
    this.last = idx;
    return added;
  }

  release(): void { this.last = -1; }

  get coverage(): number {
    let c = 0;
    for (let i = 0; i < this.n; i++) c += this.covered[i];
    return c / this.n;
  }

  /** Longest run of uncovered samples (circular for closed paths). */
  get maxGap(): number {
    let best = 0, run = 0;
    const total = this.closed ? this.n * 2 : this.n;
    for (let k = 0; k < total; k++) {
      if (!this.covered[k % this.n]) { run++; best = Math.max(best, run); } else run = 0;
    }
    return Math.min(best, this.n);
  }

  /** Complete when ≥ threshold covered and the remaining gaps are small enough to auto-finish. */
  isComplete(threshold = 0.9, gapFrac = 0.07): boolean {
    return this.coverage >= threshold && this.maxGap <= Math.max(2, Math.ceil(this.n * gapFrac));
  }

  fillAll(): void { this.covered.fill(1); }

  reset(): void { this.covered.fill(0); this.last = -1; }

  /** Covered runs as index ranges, for rendering solid cut lines. */
  runs(): [number, number][] {
    const out: [number, number][] = [];
    let start = -1;
    for (let i = 0; i < this.n; i++) {
      if (this.covered[i] && start < 0) start = i;
      if (!this.covered[i] && start >= 0) { out.push([start, i - 1]); start = -1; }
    }
    if (start >= 0) out.push([start, this.n - 1]);
    return out;
  }
}
