// Particles, floating text, rings, confetti and screen shake. Board-space effects use cell units so they
// follow pan/zoom; confetti lives in screen space.

export interface Particle {
  x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number; spin: number;
}
export interface FloatText { x: number; y: number; text: string; color: string; t0: number; }
export interface Ring { x: number; y: number; color: string; t0: number; dur: number; size: number; }
export interface Emote { id: number; text: string; t0: number; }

export const fx = {
  parts: [] as Particle[],
  texts: [] as FloatText[],
  rings: [] as Ring[],
  confetti: [] as Particle[],
  emotes: [] as Emote[],
  shake: 0,
};

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export function explode(x: number, y: number): void {
  const colors = ['#ffd34d', '#ff8f3c', '#ff5d3c', '#fff3c4', '#5a5a5a'];
  for (let i = 0; i < 46; i++) {
    const a = Math.random() * Math.PI * 2, s = rand(2, 11);
    fx.parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 2, life: 0, max: rand(0.4, 1.1), color: colors[i % colors.length], size: rand(0.06, 0.18), spin: 0 });
  }
  fx.rings.push({ x, y, color: '#ffb347', t0: performance.now(), dur: 500, size: 3 });
  fx.shake = Math.min(14, fx.shake + 10);
}

export function sparkle(x: number, y: number, color: string, n = 8): void {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, s = rand(0.8, 3);
    fx.parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0, max: rand(0.25, 0.5), color, size: rand(0.04, 0.08), spin: 0 });
  }
}

export function floatText(x: number, y: number, text: string, color: string): void {
  fx.texts.push({ x, y, text, color, t0: performance.now() });
}

export function ring(x: number, y: number, color: string, size = 1.6, dur = 900): void {
  fx.rings.push({ x, y, color, t0: performance.now(), dur, size });
}

export function confettiBurst(w: number, h: number, colors: string[]): void {
  for (let i = 0; i < 180; i++) {
    fx.confetti.push({
      x: rand(0, w), y: rand(-h * 0.5, -10), vx: rand(-60, 60), vy: rand(80, 260), life: 0, max: rand(2.5, 4.5),
      color: colors[i % colors.length], size: rand(6, 11), spin: rand(-8, 8),
    });
  }
}

export function stepFx(dt: number): void {
  for (const p of fx.parts) {
    p.life += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.9;
    p.vy = p.vy * 0.9 + 12 * dt;
  }
  fx.parts = fx.parts.filter((p) => p.life < p.max);
  for (const p of fx.confetti) {
    p.life += dt;
    p.x += (p.vx + Math.sin(p.life * 3 + p.spin) * 40) * dt;
    p.y += p.vy * dt;
  }
  fx.confetti = fx.confetti.filter((p) => p.life < p.max);
  const now = performance.now();
  fx.texts = fx.texts.filter((t) => now - t.t0 < 1100);
  fx.rings = fx.rings.filter((r) => now - r.t0 < r.dur);
  fx.emotes = fx.emotes.filter((e) => now - e.t0 < 2200);
  fx.shake = Math.max(0, fx.shake - dt * 40);
}
