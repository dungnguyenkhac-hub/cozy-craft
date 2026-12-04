// Original procedural textures (canvas): kraft fibres, corrugated edges, wood, paper patterns, icons.
import * as THREE from 'three';

let seed = 12345;
export const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

export function shade(hex: string, f: number): string {
  const c = new THREE.Color(hex);
  if (f > 0) c.lerp(new THREE.Color('#ffffff'), f);
  else c.lerp(new THREE.Color('#000000'), -f);
  return '#' + c.getHexString();
}

/** Paint subtle cardboard fibres onto an existing context region. */
export function drawFibres(ctx: CanvasRenderingContext2D, w: number, h: number, base: string, density = 1): void {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  const n = Math.round((w * h) / 90 * density);
  for (let i = 0; i < n; i++) {
    const x = rand() * w, y = rand() * h;
    const len = 2 + rand() * 7;
    const a = rand() * Math.PI;
    ctx.strokeStyle = rand() > 0.5 ? shade(base, 0.12) : shade(base, -0.1);
    ctx.globalAlpha = 0.25 + rand() * 0.3;
    ctx.lineWidth = 0.6 + rand() * 0.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

const cache = new Map<string, THREE.Texture>();

export function edgeTexture(base: string): THREE.Texture {
  const key = 'edge' + base;
  if (cache.has(key)) return cache.get(key)!;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = shade(base, -0.05);
  g.fillRect(0, 0, 64, 32);
  // flutes
  for (let i = 0; i < 4; i++) {
    const x = i * 16;
    const grd = g.createLinearGradient(x, 0, x + 16, 0);
    grd.addColorStop(0, shade(base, -0.35));
    grd.addColorStop(0.5, shade(base, 0.15));
    grd.addColorStop(1, shade(base, -0.35));
    g.fillStyle = grd;
    g.beginPath();
    g.ellipse(x + 8, 16, 7, 10, 0, 0, Math.PI * 2);
    g.fill();
  }
  // liners
  g.fillStyle = shade(base, 0.05);
  g.fillRect(0, 0, 64, 5);
  g.fillRect(0, 27, 64, 5);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, t);
  return t;
}

export function woodTexture(): THREE.Texture {
  if (cache.has('wood')) return cache.get('wood')!;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#C08A55';
  g.fillRect(0, 0, 128, 64);
  for (let i = 0; i < 40; i++) {
    g.strokeStyle = rand() > 0.5 ? '#A9733F' : '#D6A271';
    g.globalAlpha = 0.5;
    g.lineWidth = 1 + rand() * 2;
    const y = rand() * 64;
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(40, y + rand() * 6 - 3, 80, y + rand() * 6 - 3, 128, y);
    g.stroke();
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  cache.set('wood', t);
  return t;
}

export function tableTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d')!;
  const planks = 5;
  for (let p = 0; p < planks; p++) {
    const y0 = (p * 512) / planks;
    const base = ['#C79A6B', '#BF9162', '#CCA274', '#C4956548', '#C29466'][p].slice(0, 7);
    g.fillStyle = base;
    g.fillRect(0, y0, 512, 512 / planks);
    for (let i = 0; i < 60; i++) {
      g.strokeStyle = rand() > 0.5 ? shade(base, -0.12) : shade(base, 0.1);
      g.globalAlpha = 0.35;
      g.lineWidth = 1 + rand() * 1.5;
      const y = y0 + rand() * (512 / planks);
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(170, y + rand() * 8 - 4, 340, y + rand() * 8 - 4, 512, y + rand() * 4 - 2);
      g.stroke();
    }
    g.globalAlpha = 0.5;
    g.fillStyle = shade(base, -0.3);
    g.fillRect(0, y0, 512, 2);
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 2);
  return t;
}

export function drawPattern(g: CanvasRenderingContext2D, w: number, h: number, color: string, pattern: string, pc: string): void {
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  g.fillStyle = pc;
  const s = Math.max(6, Math.round(h / 4));
  if (pattern === 'stripes') {
    g.fillRect(0, h * 0.18, w, h * 0.1);
    g.fillRect(0, h * 0.72, w, h * 0.1);
  } else if (pattern === 'dots') {
    for (let x = s / 2; x < w; x += s) for (let y = s / 2; y < h; y += s) { g.beginPath(); g.arc(x, y, s / 5, 0, 7); g.fill(); }
  } else if (pattern === 'checks') {
    const cs = h / 2;
    for (let x = 0, i = 0; x < w; x += cs, i++) for (let y = 0, j = 0; y < h; y += cs, j++) if ((i + j) % 2 === 0) g.fillRect(x, y, cs, cs);
  }
  // paper fibre
  for (let i = 0; i < (w * h) / 60; i++) {
    g.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)';
    g.fillRect(rand() * w, rand() * h, 1.5, 1.5);
  }
}

export function drawIcon(g: CanvasRenderingContext2D, icon: string, size: number, color: string): void {
  const c = size / 2;
  g.save();
  g.translate(c, c);
  g.lineJoin = 'round';
  if (icon === 'star') {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? c * 0.42 : c * 0.92;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    g.fillStyle = color;
    g.fill();
    g.lineWidth = size * 0.04;
    g.strokeStyle = shade(color, -0.25);
    g.stroke();
  } else if (icon === 'lifebuoy') {
    g.fillStyle = '#FFFFFF';
    g.beginPath();
    g.arc(0, 0, c * 0.95, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = c * 0.42;
    for (let i = 0; i < 4; i++) {
      g.strokeStyle = i % 2 ? '#FFFFFF' : '#D9483B';
      g.beginPath();
      g.arc(0, 0, c * 0.6, (i * Math.PI) / 2 + Math.PI / 4, ((i + 1) * Math.PI) / 2 + Math.PI / 4);
      g.stroke();
    }
    g.lineWidth = c * 0.06;
    g.strokeStyle = '#3A3F4A';
    g.beginPath(); g.arc(0, 0, c * 0.82, 0, 7); g.stroke();
    g.beginPath(); g.arc(0, 0, c * 0.38, 0, 7); g.stroke();
  } else {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, c * 0.8);
    g.bezierCurveTo(-c * 1.2, -c * 0.1, -c * 0.5, -c * 0.95, 0, -c * 0.35);
    g.bezierCurveTo(c * 0.5, -c * 0.95, c * 1.2, -c * 0.1, 0, c * 0.8);
    g.fill();
  }
  g.restore();
}

export function iconDataUrl(icon: string, color: string, size = 96): string {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  drawIcon(c.getContext('2d')!, icon, size, color);
  return c.toDataURL();
}

export function fibreDataUrl(base: string, w = 160, h = 160): string {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  drawFibres(c.getContext('2d')!, w, h, base, 1.2);
  return c.toDataURL();
}
