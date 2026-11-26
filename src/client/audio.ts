// WebAudio-synthesized sound effects. No audio files.

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let volume = 0.6;

export function setVolume(v: number): void {
  volume = v;
  if (master) master.gain.value = v;
}

/** Must be called from a user gesture at least once (browsers block autoplay). */
export function unlockAudio(): void {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume();
}

function tone(freq: number, dur: number, type: OscillatorType = 'square', vol = 0.15, delay = 0, slide = 0): void {
  if (!ctx || !master || volume <= 0) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur: number, vol = 0.3, cutoff = 1200, delay = 0): void {
  if (!ctx || !master || volume <= 0) return;
  const t = ctx.currentTime + delay;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(cutoff, t);
  f.frequency.exponentialRampToValueAtTime(80, t + dur);
  const g = ctx.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(master);
  src.start(t);
}

export const sfx = {
  click: () => tone(520, 0.04, 'square', 0.06),
  /** Bigger cascades sound brighter. */
  reveal: (n: number) => {
    const steps = Math.min(6, 1 + Math.floor(Math.log2(n + 1)));
    for (let i = 0; i < steps; i++) tone(440 * 2 ** (i / 5), 0.07, 'triangle', 0.08, i * 0.025);
  },
  flag: () => tone(880, 0.06, 'square', 0.07, 0, 300),
  unflag: () => tone(660, 0.06, 'square', 0.06, 0, -250),
  boom: () => {
    noise(0.7, 0.55, 1600);
    tone(110, 0.5, 'sawtooth', 0.18, 0, -70);
  },
  farBoom: () => noise(0.4, 0.2, 700),
  win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 0.16, 'square', 0.09, i * 0.1)),
  lose: () => [392, 330, 262, 196].forEach((f, i) => tone(f, 0.25, 'triangle', 0.12, i * 0.16)),
  finish: () => [659, 880, 1175].forEach((f, i) => tone(f, 0.12, 'square', 0.08, i * 0.08)),
  beep: (hi = false) => tone(hi ? 1046 : 523, hi ? 0.3 : 0.12, 'square', 0.1),
  chat: () => tone(1200, 0.05, 'sine', 0.06),
  pop: () => tone(700, 0.08, 'sine', 0.1, 0, 400),
  ping: () => {
    tone(1318, 0.12, 'sine', 0.1);
    tone(1760, 0.18, 'sine', 0.07, 0.08);
  },
  join: () => [440, 660].forEach((f, i) => tone(f, 0.08, 'triangle', 0.07, i * 0.07)),
  stun: () => tone(220, 0.3, 'sawtooth', 0.06, 0, -100),
};
