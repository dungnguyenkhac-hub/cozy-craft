// AudioFeedback: fully procedural WebAudio sounds (no external assets) + haptics.
type Sfx = 'rustle' | 'scrape' | 'pop' | 'squeeze' | 'snap' | 'brush' | 'chime' | 'whoosh' | 'tear' | 'fold' | 'error' | 'tap' | 'coins';

class AudioFeedback {
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;
  private last = new Map<string, number>();
  muted = localStorage.getItem('cw_muted') === '1';

  unlock(): void {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
        const len = this.ctx.sampleRate;
        this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noise.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      } catch {
        this.ctx = null;
      }
    }
    if (this.ctx?.state === 'suspended') void this.ctx.resume();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    localStorage.setItem('cw_muted', m ? '1' : '0');
  }

  haptic(ms = 8): void {
    try { navigator.vibrate?.(ms); } catch { /* unsupported */ }
  }

  private noiseBurst(dur: number, freq: number, q: number, gain: number, type: BiquadFilterType = 'bandpass', sweepTo?: number): void {
    const c = this.ctx!;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, c.currentTime + dur);
    f.Q.value = q;
    const g = c.createGain();
    const t = c.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.02, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(c.destination);
    src.start(t, Math.random() * 0.5, dur + 0.05);
  }

  private tone(freq: number, dur: number, gain: number, type: OscillatorType = 'sine', delay = 0, slideTo?: number): void {
    const c = this.ctx!;
    const o = c.createOscillator();
    o.type = type;
    const t = c.currentTime + delay;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  play(s: Sfx, throttleMs = 0): void {
    if (this.muted || !this.ctx || !this.noise) return;
    const now = performance.now();
    if (throttleMs && now - (this.last.get(s) ?? 0) < throttleMs) return;
    this.last.set(s, now);
    switch (s) {
      case 'rustle': this.noiseBurst(0.25, 2500, 0.8, 0.12, 'bandpass', 1200); break;
      case 'scrape': this.noiseBurst(0.09, 3800, 2.5, 0.08); break;
      case 'tear': this.noiseBurst(0.18, 1800, 1.5, 0.12, 'bandpass', 4000); break;
      case 'pop': this.tone(520, 0.09, 0.25, 'sine', 0, 180); this.noiseBurst(0.05, 1500, 1, 0.08); break;
      case 'squeeze': this.noiseBurst(0.12, 600, 4, 0.08, 'lowpass', 300); break;
      case 'snap': this.tone(1100, 0.05, 0.18, 'triangle'); this.noiseBurst(0.04, 3000, 1, 0.08); break;
      case 'brush': this.noiseBurst(0.12, 1200, 0.7, 0.05, 'bandpass', 2200); break;
      case 'fold': this.noiseBurst(0.2, 900, 1.2, 0.1, 'bandpass', 500); break;
      case 'whoosh': this.noiseBurst(0.3, 400, 0.6, 0.1, 'bandpass', 2400); break;
      case 'tap': this.tone(760, 0.05, 0.1, 'sine'); break;
      case 'error': this.tone(300, 0.12, 0.08, 'triangle', 0, 220); break;
      case 'chime': [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, 0.5, 0.12, 'sine', i * 0.09)); break;
      case 'coins': [1320, 1760, 1320, 1980].forEach((f, i) => this.tone(f, 0.12, 0.08, 'square', i * 0.06)); break;
    }
  }
}

export const audio = new AudioFeedback();
export type { Sfx };
